// Package server holds the control plane HTTP surface.
package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/hacrex/Archon-AI/internal/api"
	"github.com/hacrex/Archon-AI/internal/auth"
	"github.com/hacrex/Archon-AI/internal/provision"
	"github.com/hacrex/Archon-AI/internal/store"
	"github.com/hacrex/Archon-AI/internal/version"
)

const maxJSONBody = 1 << 20
const requestIDHeader = "X-Request-ID"
const traceIDHeader = "X-Trace-ID"

type ResourceStore interface {
	CreateProject(context.Context, *api.Project) error
	ListProjects(context.Context) ([]api.Project, error)
	GetProject(context.Context, string) (*api.Project, error)
	UpdateProject(context.Context, string, *api.Project, int64) error
	DeleteProject(context.Context, string, int64) error
	CreateDatabaseInstance(context.Context, *api.DatabaseInstance) error
	GetDatabaseInstance(context.Context, string, string) (*api.DatabaseInstance, error)
	UpdateDatabaseInstance(context.Context, string, string, *api.DatabaseInstance, int64) error
	ListDatabaseInstances(context.Context, string) ([]api.DatabaseInstance, error)
	DeleteDatabaseInstance(context.Context, string, string, int64) error
}

type readinessChecker interface {
	Ready(context.Context) error
}

type statusStore interface {
	UpdateDatabaseInstanceStatus(context.Context, string, string, string, int64) error
}

type authenticationStore interface {
	store.AuthRepository
}

type Server struct {
	mux             *http.ServeMux
	store           ResourceStore
	provisioner     *provision.Qdrant
	auth            authenticationStore
	metrics         *apiMetrics
	idempotencyMu   sync.Mutex
	idempotencyData map[string]idempotencyRecord
	rateMu          sync.Mutex
	rateData        map[string]rateWindow
}

type idempotencyRecord struct {
	fingerprint string
	statusCode  int
	header      http.Header
	body        []byte
}

type rateWindow struct {
	started time.Time
	count   int
}

const requestsPerMinute = 120

// New creates an HTTP server. A nil store keeps health and version endpoints
// available while resource routes return 503 until persistence is configured.
func New(repositories ...ResourceStore) *Server {
	var repository ResourceStore
	if len(repositories) > 0 {
		repository = repositories[0]
	}
	s := &Server{mux: http.NewServeMux(), store: repository, metrics: newAPIMetrics(), idempotencyData: make(map[string]idempotencyRecord), rateData: make(map[string]rateWindow)}
	if authStore, ok := repository.(authenticationStore); ok {
		s.auth = authStore
	}
	s.routes()
	return s
}

// NewWithProvisioner creates an API server with the optional Qdrant adapter.
func NewWithProvisioner(repository ResourceStore, qdrant *provision.Qdrant) *Server {
	s := &Server{mux: http.NewServeMux(), store: repository, provisioner: qdrant, metrics: newAPIMetrics(), idempotencyData: make(map[string]idempotencyRecord), rateData: make(map[string]rateWindow)}
	if authStore, ok := repository.(authenticationStore); ok {
		s.auth = authStore
	}
	s.routes()
	return s
}

// Handler returns the server with request ID and structured access-log middleware.
func (s *Server) Handler() http.Handler {
	return requestLogging(s.metrics, withRequestID(cors(s.rateLimit(s.authenticate(s.audit(s.authorize(s.idempotency(s.mux))))))))
}

func (s *Server) audit(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		capture := &loggingWriter{ResponseWriter: w}
		next.ServeHTTP(capture, r)
		if isMutatingMethod(r.Method) && !strings.HasPrefix(r.URL.Path, "/v1/auth/") {
			outcome := "success"
			if capture.status >= http.StatusBadRequest {
				outcome = "failure"
			}
			if err := s.appendAudit(r, store.AuditEvent{EventType: "resource.mutation", ResourceType: routeResourceType(r.URL.Path), ResourceID: routeResourceID(r.URL.Path), Outcome: outcome, Metadata: map[string]any{"method": r.Method, "path": r.URL.Path, "status": capture.status}}); err != nil {
				log.Printf(`{"audit_error":%q}`, err.Error())
			}
		}
	})
}

func (s *Server) appendAudit(r *http.Request, event store.AuditEvent) error {
	store, ok := s.store.(store.AuditStore)
	if !ok {
		return nil
	}
	if principal, present := principalFromContext(r.Context()); present {
		event.OrganizationID, event.ActorUserID = principal.Organization, principal.UserID
	}
	return store.AppendAuditEvent(r.Context(), event)
}

func routeResourceType(path string) string {
	parts := routeParts(path)
	if len(parts) >= 3 && parts[0] == "v1" {
		return parts[1]
	}
	return ""
}

func routeResourceID(path string) string {
	parts := routeParts(path)
	if len(parts) >= 3 && parts[0] == "v1" {
		return parts[2]
	}
	return ""
}

func (s *Server) rateLimit(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" || r.URL.Path == "/livez" || r.URL.Path == "/readyz" || r.URL.Path == "/v1/version" {
			next.ServeHTTP(w, r)
			return
		}
		key := r.RemoteAddr
		if key == "" {
			key = r.Header.Get("X-Forwarded-For")
		}
		if key == "" {
			key = "unknown"
		}
		now := time.Now()
		s.rateMu.Lock()
		window := s.rateData[key]
		if window.started.IsZero() || now.Sub(window.started) >= time.Minute {
			window = rateWindow{started: now}
		}
		window.count++
		s.rateData[key] = window
		s.rateMu.Unlock()
		if window.count > requestsPerMinute {
			w.Header().Set("Retry-After", "60")
			writeError(w, http.StatusTooManyRequests, "rate_limited", "request rate limit exceeded")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) idempotency(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
		if key == "" || !isMutatingMethod(r.Method) || strings.HasPrefix(r.URL.Path, "/v1/auth/") {
			next.ServeHTTP(w, r)
			return
		}
		if len(key) > 255 {
			writeError(w, http.StatusBadRequest, "invalid_idempotency_key", "Idempotency-Key must be 255 characters or fewer")
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, maxJSONBody+1))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "request body could not be read")
			return
		}
		r.Body = io.NopCloser(bytes.NewReader(body))
		fingerprint := requestFingerprint(r, body)
		scope := "anonymous"
		if principal, ok := principalFromContext(r.Context()); ok {
			scope = principal.Organization + ":" + principal.UserID
		}
		cacheKey := scope + "\x00" + r.Method + "\x00" + r.URL.RequestURI() + "\x00" + key

		s.idempotencyMu.Lock()
		defer s.idempotencyMu.Unlock()
		if record, ok := s.idempotencyData[cacheKey]; ok {
			if record.fingerprint != fingerprint {
				writeError(w, http.StatusConflict, "idempotency_key_reused", "Idempotency-Key was already used with a different request")
				return
			}
			replayIdempotencyResponse(w, record)
			return
		}

		capture := &idempotencyResponseWriter{header: make(http.Header), body: new(bytes.Buffer)}
		next.ServeHTTP(capture, r)
		record := idempotencyRecord{fingerprint: fingerprint, statusCode: capture.statusCode, header: capture.header.Clone(), body: append([]byte(nil), capture.body.Bytes()...)}
		s.idempotencyData[cacheKey] = record
		copyResponse(w, record)
	})
}

type idempotencyResponseWriter struct {
	header     http.Header
	body       *bytes.Buffer
	statusCode int
}

func (w *idempotencyResponseWriter) Header() http.Header { return w.header }

func (w *idempotencyResponseWriter) WriteHeader(statusCode int) {
	if w.statusCode == 0 {
		w.statusCode = statusCode
	}
}

func (w *idempotencyResponseWriter) Write(body []byte) (int, error) {
	if w.statusCode == 0 {
		w.statusCode = http.StatusOK
	}
	return w.body.Write(body)
}

func isMutatingMethod(method string) bool {
	return method == http.MethodPost || method == http.MethodPut || method == http.MethodPatch || method == http.MethodDelete
}

func requestFingerprint(r *http.Request, body []byte) string {
	hash := sha256.Sum256(append([]byte(r.Method+"\x00"+r.URL.RequestURI()+"\x00"), body...))
	return hex.EncodeToString(hash[:])
}

func replayIdempotencyResponse(w http.ResponseWriter, record idempotencyRecord) {
	copyResponse(w, record)
}

func copyResponse(w http.ResponseWriter, record idempotencyRecord) {
	for key, values := range record.header {
		for _, value := range values {
			w.Header().Add(key, value)
		}
	}
	statusCode := record.statusCode
	if statusCode == 0 {
		statusCode = http.StatusOK
	}
	w.WriteHeader(statusCode)
	_, _ = w.Write(record.body)
}

func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin == "http://127.0.0.1:4174" || origin == "http://localhost:4174" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Request-ID")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) routes() {
	s.mux.HandleFunc("/healthz", s.livez)
	s.mux.HandleFunc("/livez", s.livez)
	s.mux.HandleFunc("/readyz", s.readyz)
	s.mux.HandleFunc("/metrics", s.metricsHandler)
	s.mux.HandleFunc("/v1/version", s.version)
	s.mux.HandleFunc("/v1/auth/login", s.login)
	s.mux.HandleFunc("/v1/auth/logout", s.logout)
	s.mux.HandleFunc("/v1/auth/me", s.me)
	s.mux.HandleFunc("/v1/auth/api-keys", s.apiKeys)
	s.mux.HandleFunc("/v1/auth/api-keys/", s.apiKey)
	s.mux.HandleFunc("/v1/organization/members", s.organizationMembers)
	s.mux.HandleFunc("/v1/projects", s.projects)
	s.mux.HandleFunc("/v1/projects/", s.projectRoutes)
}

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type loginResponse struct {
	Token        string    `json:"token"`
	ExpiresAt    time.Time `json:"expiresAt"`
	UserID       string    `json:"userId"`
	Email        string    `json:"email"`
	Organization string    `json:"organizationId"`
	Role         auth.Role `json:"role"`
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		methodNotAllowed(w, http.MethodPost)
		return
	}
	if s.auth == nil {
		serviceUnavailable(w)
		return
	}
	var request loginRequest
	if err := decodeJSON(r, &request); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	principal, session, token, err := s.auth.Login(r.Context(), request.Email, request.Password, 24*time.Hour)
	if err != nil {
		_ = s.appendAudit(r, store.AuditEvent{EventType: "auth.login", Outcome: "failure", Metadata: map[string]any{"method": r.Method, "path": r.URL.Path, "status": http.StatusUnauthorized}})
		if errors.Is(err, auth.ErrInvalidCredentials) {
			writeError(w, http.StatusUnauthorized, "invalid_credentials", "email or password is invalid")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "login failed")
		return
	}
	_ = s.appendAudit(r, store.AuditEvent{EventType: "auth.login", OrganizationID: principal.Organization, ActorUserID: principal.UserID, Outcome: "success", Metadata: map[string]any{"method": r.Method, "path": r.URL.Path, "status": http.StatusOK}})
	writeJSON(w, http.StatusOK, loginResponse{Token: token, ExpiresAt: session.ExpiresAt, UserID: principal.UserID, Email: principal.Email, Organization: principal.Organization, Role: principal.Role})
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		methodNotAllowed(w, http.MethodPost)
		return
	}
	token, ok := bearerToken(r)
	if !ok || s.auth == nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "a bearer token is required")
		return
	}
	if err := s.auth.RevokeSession(r.Context(), token); err != nil && !errors.Is(err, auth.ErrInvalidCredentials) {
		_ = s.appendAudit(r, store.AuditEvent{EventType: "auth.logout", Outcome: "failure", Metadata: map[string]any{"method": r.Method, "path": r.URL.Path, "status": http.StatusInternalServerError}})
		writeError(w, http.StatusInternalServerError, "internal_error", "logout failed")
		return
	}
	_ = s.appendAudit(r, store.AuditEvent{EventType: "auth.logout", Outcome: "success", Metadata: map[string]any{"method": r.Method, "path": r.URL.Path, "status": http.StatusOK}})
	writeJSON(w, http.StatusOK, map[string]string{"status": "signed_out"})
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}
	principal, ok := principalFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized", "a valid bearer token is required")
		return
	}
	writeJSON(w, http.StatusOK, principal)
}

type createAPIKeyRequest struct {
	Name string `json:"name"`
}

func (s *Server) apiKeys(w http.ResponseWriter, r *http.Request) {
	principal, ok := principalFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized", "a valid bearer token is required")
		return
	}
	keys, configured := s.store.(store.APIKeyStore)
	if !configured {
		writeError(w, http.StatusServiceUnavailable, "api_keys_unavailable", "API-key storage is not configured")
		return
	}
	switch r.Method {
	case http.MethodGet:
		items, err := keys.ListAPIKeys(r.Context(), principal.UserID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "API keys could not be listed")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": items})
	case http.MethodPost:
		var request createAPIKeyRequest
		if err := decodeJSON(r, &request); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}
		key, plaintext, err := keys.CreateAPIKey(r.Context(), principal.UserID, request.Name)
		if err != nil {
			if errors.Is(err, store.ErrForbidden) {
				writeForbidden(w, "user is not a member of this organization")
				return
			}
			writeError(w, http.StatusInternalServerError, "internal_error", "API key could not be created")
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"id": key.ID, "name": key.Name, "createdAt": key.CreatedAt, "token": plaintext})
	default:
		methodNotAllowed(w, http.MethodGet, http.MethodPost)
	}
}

func (s *Server) apiKey(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		methodNotAllowed(w, http.MethodDelete)
		return
	}
	principal, ok := principalFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized", "a valid bearer token is required")
		return
	}
	keys, configured := s.store.(store.APIKeyStore)
	if !configured {
		writeError(w, http.StatusServiceUnavailable, "api_keys_unavailable", "API-key storage is not configured")
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/v1/auth/api-keys/")
	if id == "" || strings.Contains(id, "/") {
		http.NotFound(w, r)
		return
	}
	if err := keys.RevokeAPIKey(r.Context(), principal.UserID, id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			http.NotFound(w, r)
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "API key could not be revoked")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) organizationMembers(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}
	principal, ok := principalFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized", "a valid bearer token is required")
		return
	}
	memberships, configured := s.store.(store.OrganizationMembershipStore)
	if !configured {
		writeError(w, http.StatusServiceUnavailable, "organization_membership_unavailable", "organization membership storage is not configured")
		return
	}
	members, err := memberships.ListOrganizationMembers(r.Context(), principal.Organization)
	if err != nil {
		s.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": members})
}

type principalContextKey struct{}

func principalFromContext(ctx context.Context) (auth.Principal, bool) {
	principal, ok := ctx.Value(principalContextKey{}).(auth.Principal)
	return principal, ok
}

func bearerToken(r *http.Request) (string, bool) {
	parts := strings.Fields(strings.TrimSpace(r.Header.Get("Authorization")))
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") || parts[1] == "" {
		return "", false
	}
	return parts[1], true
}

func (s *Server) authenticate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.auth == nil || r.URL.Path == "/healthz" || r.URL.Path == "/livez" || r.URL.Path == "/readyz" || r.URL.Path == "/v1/version" || r.URL.Path == "/v1/auth/login" {
			next.ServeHTTP(w, r)
			return
		}
		token, ok := bearerToken(r)
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "a bearer token is required")
			return
		}
		principal, _, err := s.auth.LookupSession(r.Context(), token)
		if err != nil {
			if keys, configured := s.store.(store.APIKeyStore); configured {
				if apiPrincipal, _, keyErr := keys.LookupAPIKey(r.Context(), token); keyErr == nil {
					principal, err = apiPrincipal, nil
				}
			}
		}
		if err != nil {
			if errors.Is(err, auth.ErrSessionExpired) || errors.Is(err, auth.ErrSessionRevoked) || errors.Is(err, auth.ErrInvalidCredentials) {
				writeError(w, http.StatusUnauthorized, "unauthorized", "the bearer token is invalid or expired")
				return
			}
			writeError(w, http.StatusInternalServerError, "internal_error", "authentication lookup failed")
			return
		}
		ctx := context.WithValue(r.Context(), principalContextKey{}, principal)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (s *Server) authorize(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		principal, ok := principalFromContext(r.Context())
		if !ok {
			next.ServeHTTP(w, r)
			return
		}
		if r.URL.Path == "/v1/projects" {
			if r.Method == http.MethodPost && auth.Authorize(principal.Role, auth.RoleDeveloper) != nil {
				writeForbidden(w, "creating projects requires developer access or higher")
				return
			}
			next.ServeHTTP(w, r)
			return
		}
		parts := routeParts(r.URL.Path)
		if len(parts) < 3 || parts[0] != "v1" || parts[1] != "projects" || parts[2] == "" {
			next.ServeHTTP(w, r)
			return
		}
		required, ok := requiredProjectRole(r.Method, parts)
		if !ok {
			next.ServeHTTP(w, r)
			return
		}
		authorizer, configured := s.store.(store.ProjectAuthorizer)
		if !configured {
			writeError(w, http.StatusServiceUnavailable, "authorization_unavailable", "project authorization is not configured")
			return
		}
		if err := authorizer.AuthorizeProject(r.Context(), principal.UserID, principal.Organization, parts[2], required); err != nil {
			if errors.Is(err, store.ErrForbidden) {
				writeForbidden(w, "you do not have the required project access")
				return
			}
			writeError(w, http.StatusInternalServerError, "internal_error", "project authorization failed")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func requiredProjectRole(method string, parts []string) (auth.Role, bool) {
	if len(parts) >= 4 && parts[3] == "members" {
		if method == http.MethodGet {
			return auth.RoleViewer, true
		}
		if method == http.MethodPost || method == http.MethodPut || method == http.MethodDelete {
			return auth.RoleAdmin, true
		}
		return "", false
	}
	nested := len(parts) > 3
	switch method {
	case http.MethodGet:
		return auth.RoleViewer, true
	case http.MethodPost:
		if nested {
			return auth.RoleDeveloper, true
		}
	case http.MethodPatch:
		return auth.RoleDeveloper, true
	case http.MethodDelete:
		if nested {
			return auth.RoleOperator, true
		}
		return auth.RoleAdmin, true
	}
	return "", false
}

func writeForbidden(w http.ResponseWriter, message string) {
	writeError(w, http.StatusForbidden, "forbidden", message)
}

func (s *Server) livez(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) readyz(w http.ResponseWriter, r *http.Request) {
	if s.store == nil {
		s.metrics.setReadiness(false)
		writeError(w, http.StatusServiceUnavailable, "store_unavailable", "resource store is not configured")
		return
	}
	if checker, ok := s.store.(readinessChecker); ok {
		if err := checker.Ready(r.Context()); err != nil {
			s.metrics.setReadiness(false)
			writeError(w, http.StatusServiceUnavailable, "dependency_unavailable", "resource store is not ready")
			return
		}
	}
	if s.provisioner != nil {
		if err := s.provisioner.Health(r.Context()); err != nil {
			s.metrics.setReadiness(false)
			writeError(w, http.StatusServiceUnavailable, "dependency_unavailable", "qdrant is not ready")
			return
		}
	}
	s.metrics.setReadiness(true)
	writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
}

func (s *Server) metricsHandler(w http.ResponseWriter, _ *http.Request) {
	s.metrics.writePrometheus(w)
	if s.provisioner != nil {
		s.provisioner.Metrics().WritePrometheus(w)
	}
}

func (s *Server) version(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, version.Get("archon-api"))
}

func (s *Server) projects(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/v1/projects" {
		http.NotFound(w, r)
		return
	}
	if s.store == nil {
		serviceUnavailable(w)
		return
	}
	if r.Method == http.MethodGet {
		var projects []api.Project
		var err error
		if principal, ok := principalFromContext(r.Context()); ok {
			if scoped, configured := s.store.(store.ProjectAuthorizer); configured {
				projects, err = scoped.ListProjectsForPrincipal(r.Context(), principal.UserID, principal.Organization)
			} else {
				writeError(w, http.StatusServiceUnavailable, "authorization_unavailable", "project authorization is not configured")
				return
			}
		} else {
			projects, err = s.store.ListProjects(r.Context())
		}
		if err != nil {
			s.writeStoreError(w, err)
			return
		}
		// Filtering: ?phase= and ?name= (exact) narrow the result set.
		projects = filterProjects(projects, r.URL.Query())
		// Pagination: cursor-based over the name-ordered list. The cursor is
		// the last project name returned on the previous page.
		items, nextCursor, err := paginateProjects(projects, r.URL.Query())
		if err != nil {
			writeValidationError(w, err)
			return
		}
		resp := map[string]any{"items": items}
		if nextCursor != "" {
			resp["next_cursor"] = nextCursor
		}
		writeJSON(w, http.StatusOK, resp)
		return
	}
	if r.Method != http.MethodPost {
		methodNotAllowed(w, http.MethodGet, http.MethodPost)
		return
	}
	var project api.Project
	if err := decodeJSON(r, &project); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	project.Normalize()
	if err := project.Validate(); err != nil {
		writeValidationError(w, err)
		return
	}
	principal, hasPrincipal := principalFromContext(r.Context())
	if hasPrincipal {
		if creator, configured := s.store.(store.ProjectCreationStore); configured {
			if err := creator.CreateProjectWithMembership(r.Context(), &project, principal.UserID, principal.Role); err != nil {
				s.writeStoreError(w, err)
				return
			}
			w.Header().Set("Location", "/v1/projects/"+project.Metadata.Name)
			writeJSON(w, http.StatusCreated, project)
			return
		}
	}
	if err := s.store.CreateProject(r.Context(), &project); err != nil {
		s.writeStoreError(w, err)
		return
	}
	if hasPrincipal {
		if memberships, configured := s.store.(store.ProjectMembershipStore); configured {
			if err := memberships.GrantProjectMembership(r.Context(), principal.UserID, principal.Organization, project.Metadata.Name, principal.Role); err != nil {
				writeError(w, http.StatusInternalServerError, "membership_grant_failed", "project was created but creator access could not be granted")
				return
			}
		}
	}
	w.Header().Set("Location", "/v1/projects/"+project.Metadata.Name)
	writeJSON(w, http.StatusCreated, project)
}

func (s *Server) projectRoutes(w http.ResponseWriter, r *http.Request) {
	parts := routeParts(r.URL.Path)
	if len(parts) < 3 || parts[0] != "v1" || parts[1] != "projects" || parts[2] == "" {
		http.NotFound(w, r)
		return
	}
	if s.store == nil {
		serviceUnavailable(w)
		return
	}
	projectName := parts[2]
	if len(parts) == 3 {
		s.projectResource(w, r, projectName)
		return
	}
	if len(parts) == 4 && parts[3] == "members" {
		s.projectMembers(w, r, projectName, "")
		return
	}
	if len(parts) == 5 && parts[3] == "members" && parts[4] != "" {
		s.projectMembers(w, r, projectName, parts[4])
		return
	}
	if len(parts) == 4 && parts[3] == "databases" {
		s.databaseCollection(w, r, projectName)
		return
	}
	if len(parts) == 5 && parts[3] == "databases" {
		if parts[4] == "" {
			http.NotFound(w, r)
			return
		}
		s.databaseResource(w, r, projectName, parts[4])
		return
	}
	http.NotFound(w, r)
}

func (s *Server) projectResource(w http.ResponseWriter, r *http.Request, name string) {
	switch r.Method {
	case http.MethodGet:
		project, err := s.store.GetProject(r.Context(), name)
		if err != nil {
			s.writeStoreError(w, err)
			return
		}
		setResourceETag(w, project.Metadata.Generation)
		writeJSON(w, http.StatusOK, project)
	case http.MethodPatch:
		expectedGeneration, err := parseIfMatch(r)
		if err != nil {
			writeError(w, http.StatusPreconditionRequired, "precondition_required", err.Error())
			return
		}
		var project api.Project
		if err := decodeJSON(r, &project); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}
		project.Metadata.Name = name
		project.Normalize()
		if err := project.Validate(); err != nil {
			writeValidationError(w, err)
			return
		}
		if err := s.store.UpdateProject(r.Context(), name, &project, expectedGeneration); err != nil {
			s.writeStoreError(w, err)
			return
		}
		setResourceETag(w, project.Metadata.Generation)
		writeJSON(w, http.StatusOK, project)
	case http.MethodDelete:
		expectedGeneration, err := parseIfMatch(r)
		if err != nil {
			writeError(w, http.StatusPreconditionRequired, "precondition_required", err.Error())
			return
		}
		if err := s.store.DeleteProject(r.Context(), name, expectedGeneration); err != nil {
			s.writeStoreError(w, err)
			return
		}
		w.WriteHeader(http.StatusAccepted)
	default:
		methodNotAllowed(w, http.MethodGet, http.MethodPatch, http.MethodDelete)
	}
}

func (s *Server) projectMembers(w http.ResponseWriter, r *http.Request, projectName, userID string) {
	memberships, configured := s.store.(store.ProjectMembershipStore)
	if !configured {
		writeError(w, http.StatusServiceUnavailable, "authorization_unavailable", "project membership management is not configured")
		return
	}
	principal, ok := principalFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized", "a valid bearer token is required")
		return
	}
	switch r.Method {
	case http.MethodGet:
		if userID != "" {
			methodNotAllowed(w, http.MethodDelete)
			return
		}
		members, err := memberships.ListProjectMemberships(r.Context(), principal.Organization, projectName)
		if err != nil {
			s.writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": members})
	case http.MethodPost, http.MethodPut:
		if userID != "" {
			methodNotAllowed(w, http.MethodDelete)
			return
		}
		var member api.ProjectMembership
		if err := decodeJSON(r, &member); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}
		if err := member.Validate(); err != nil {
			writeValidationError(w, err)
			return
		}
		role, err := auth.ParseRole(member.Role)
		if err != nil {
			writeValidationError(w, err)
			return
		}
		if role == auth.RoleOwner && principal.Role != auth.RoleOwner {
			writeForbidden(w, "only an organization owner can grant project ownership")
			return
		}
		if err := memberships.UpsertProjectMembership(r.Context(), principal.Organization, projectName, principal.UserID, member.UserID, role); err != nil {
			s.writeStoreError(w, err)
			return
		}
		member.Project, member.Role = projectName, string(role)
		writeJSON(w, http.StatusOK, member)
	case http.MethodDelete:
		if userID == "" {
			methodNotAllowed(w, http.MethodDelete)
			return
		}
		if err := memberships.RevokeProjectMembership(r.Context(), principal.Organization, projectName, principal.UserID, userID); err != nil {
			s.writeStoreError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		methodNotAllowed(w, http.MethodGet, http.MethodPost, http.MethodPut, http.MethodDelete)
	}
}

func (s *Server) databaseCollection(w http.ResponseWriter, r *http.Request, projectName string) {
	switch r.Method {
	case http.MethodGet:
		instances, err := s.store.ListDatabaseInstances(r.Context(), projectName)
		if err != nil {
			s.writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": instances})
	case http.MethodPost:
		var instance api.DatabaseInstance
		if err := decodeJSON(r, &instance); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}
		if instance.Metadata.Project != "" && instance.Metadata.Project != projectName {
			writeError(w, http.StatusBadRequest, "project_mismatch", "metadata.project must match the URL project")
			return
		}
		instance.Metadata.Project = projectName
		instance.Normalize()
		if err := instance.Validate(); err != nil {
			writeValidationError(w, err)
			return
		}
		if err := s.store.CreateDatabaseInstance(r.Context(), &instance); err != nil {
			s.writeStoreError(w, err)
			return
		}
		if s.provisioner != nil {
			reconcileStarted := time.Now()
			phase, message := "Ready", "Qdrant collection is ready"
			reconcileErr := s.provisioner.Ensure(r.Context(), &instance)
			if reconcileErr != nil {
				phase, message = "Degraded", reconcileErr.Error()
			}
			result := "success"
			if reconcileErr != nil {
				result = "failure"
			}
			s.metrics.observeReconciliation("database_instance", "ensure", result, time.Since(reconcileStarted))
			if statuses, ok := s.store.(statusStore); ok {
				if err := statuses.UpdateDatabaseInstanceStatus(r.Context(), instance.Metadata.UID, phase, message, instance.Metadata.Generation); err != nil {
					writeError(w, http.StatusInternalServerError, "status_update_failed", "database instance was created but its status could not be updated")
					return
				}
			}
			instance.Status.Phase, instance.Status.Message = phase, message
			instance.Status.ObservedGeneration = instance.Metadata.Generation
		}
		setResourceETag(w, instance.Metadata.Generation)
		w.Header().Set("Location", fmt.Sprintf("/v1/projects/%s/databases/%s", projectName, instance.Metadata.Name))
		writeJSON(w, http.StatusAccepted, instance)
	default:
		methodNotAllowed(w, http.MethodGet, http.MethodPost)
	}
}

func (s *Server) databaseResource(w http.ResponseWriter, r *http.Request, projectName, name string) {
	switch r.Method {
	case http.MethodGet:
		instance, err := s.store.GetDatabaseInstance(r.Context(), projectName, name)
		if err != nil {
			s.writeStoreError(w, err)
			return
		}
		setResourceETag(w, instance.Metadata.Generation)
		writeJSON(w, http.StatusOK, instance)
	case http.MethodPatch:
		expectedGeneration, err := parseIfMatch(r)
		if err != nil {
			writeError(w, http.StatusPreconditionRequired, "precondition_required", err.Error())
			return
		}
		var instance api.DatabaseInstance
		if err := decodeJSON(r, &instance); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}
		instance.Metadata.Project = projectName
		instance.Metadata.Name = name
		instance.Normalize()
		if err := instance.Validate(); err != nil {
			writeValidationError(w, err)
			return
		}
		if err := s.store.UpdateDatabaseInstance(r.Context(), projectName, name, &instance, expectedGeneration); err != nil {
			s.writeStoreError(w, err)
			return
		}
		setResourceETag(w, instance.Metadata.Generation)
		writeJSON(w, http.StatusOK, instance)
	case http.MethodDelete:
		expectedGeneration, err := parseIfMatch(r)
		if err != nil {
			writeError(w, http.StatusPreconditionRequired, "precondition_required", err.Error())
			return
		}
		if err := s.store.DeleteDatabaseInstance(r.Context(), projectName, name, expectedGeneration); err != nil {
			s.writeStoreError(w, err)
			return
		}
		if s.provisioner != nil {
			instance := &api.DatabaseInstance{Metadata: api.Metadata{Project: projectName, Name: name}, Spec: api.DatabaseSpec{Engine: "qdrant"}}
			if err := s.provisioner.Delete(r.Context(), instance); err != nil {
				writeError(w, http.StatusInternalServerError, "deprovision_failed", "database instance was deleted but its backing collection could not be removed")
				return
			}
		}
		w.WriteHeader(http.StatusAccepted)
	default:
		methodNotAllowed(w, http.MethodGet, http.MethodPatch, http.MethodDelete)
	}
}

func (s *Server) writeStoreError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrConflict):
		writeError(w, http.StatusConflict, "resource_version_conflict", err.Error())
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", err.Error())
	case errors.Is(err, store.ErrForbidden):
		writeForbidden(w, err.Error())
	case errors.Is(err, store.ErrProjectNotEmpty):
		writeError(w, http.StatusConflict, "project_not_empty", err.Error())
	default:
		writeError(w, http.StatusInternalServerError, "internal_error", "resource operation failed")
	}
}

func parseIfMatch(r *http.Request) (int64, error) {
	value := strings.TrimSpace(r.Header.Get("If-Match"))
	if value == "" {
		return 0, errors.New("If-Match must contain the resource generation")
	}
	value = strings.Trim(value, `"`)
	generation, err := strconv.ParseInt(value, 10, 64)
	if err != nil || generation < 1 {
		return 0, errors.New("If-Match must contain a positive resource generation")
	}
	return generation, nil
}

func setResourceETag(w http.ResponseWriter, generation int64) {
	if generation > 0 {
		w.Header().Set("ETag", fmt.Sprintf(`"%d"`, generation))
	}
}

func routeParts(path string) []string { return strings.Split(strings.Trim(path, "/"), "/") }

func decodeJSON(r *http.Request, destination any) error {
	body := io.LimitReader(r.Body, maxJSONBody+1)
	data, err := io.ReadAll(body)
	if err != nil {
		return err
	}
	if len(data) > maxJSONBody {
		return errors.New("request body exceeds 1 MiB limit")
	}
	if len(strings.TrimSpace(string(data))) == 0 {
		return errors.New("request body is required")
	}
	return api.DecodeStrict(data, destination)
}

func writeValidationError(w http.ResponseWriter, err error) {
	var fields api.ValidationErrors
	if errors.As(err, &fields) {
		writeErrorFields(w, http.StatusUnprocessableEntity, "validation_failed", "request validation failed", fields)
		return
	}
	writeError(w, http.StatusUnprocessableEntity, "validation_failed", err.Error())
}

// filterProjects applies the supported list filters to a project slice.
// Recognized query parameters:
//   - phase: exact match on status.phase (case-insensitive)
//   - name:  exact match on metadata.name
func filterProjects(projects []api.Project, q url.Values) []api.Project {
	phase := strings.ToLower(q.Get("phase"))
	name := q.Get("name")
	if phase == "" && name == "" {
		return projects
	}
	filtered := make([]api.Project, 0, len(projects))
	for _, p := range projects {
		if phase != "" && strings.ToLower(p.Status.Phase) != phase {
			continue
		}
		if name != "" && p.Metadata.Name != name {
			continue
		}
		filtered = append(filtered, p)
	}
	return filtered
}

// paginateProjects applies cursor-based pagination over a name-ordered
// project slice. Supported parameters:
//   - limit:  page size, default 50, max 200
//   - cursor: opaque cursor; the last project name of the previous page
//
// It returns the page items and the next cursor ("" when no more pages).
func paginateProjects(projects []api.Project, q url.Values) ([]api.Project, string, error) {
	limit := 50
	if raw := q.Get("limit"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > 200 {
			return nil, "", fmt.Errorf("limit must be an integer between 1 and 200")
		}
		limit = parsed
	}
	cursor := q.Get("cursor")

	start := 0
	if cursor != "" {
		// The cursor is the last name returned previously; start after it.
		found := false
		for i, p := range projects {
			if p.Metadata.Name == cursor {
				start = i + 1
				found = true
				break
			}
		}
		if !found {
			return nil, "", fmt.Errorf("cursor does not reference a known project")
		}
	}
	if start >= len(projects) {
		return []api.Project{}, "", nil
	}
	end := start + limit
	nextCursor := ""
	if end < len(projects) {
		nextCursor = projects[end-1].Metadata.Name
	} else {
		end = len(projects)
	}
	page := projects[start:end]
	if page == nil {
		page = []api.Project{}
	}
	return page, nextCursor, nil
}

type errorResponse struct {
	Code      string           `json:"code"`
	Error     string           `json:"error"`
	RequestID string           `json:"requestId,omitempty"`
	Fields    []api.FieldError `json:"fields,omitempty"`
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeErrorFields(w, status, code, message, nil)
}

func writeErrorFields(w http.ResponseWriter, status int, code, message string, fields []api.FieldError) {
	writeJSON(w, status, errorResponse{Code: code, Error: message, RequestID: requestIDFrom(w), Fields: fields})
}

func serviceUnavailable(w http.ResponseWriter) {
	writeError(w, http.StatusServiceUnavailable, "store_unavailable", "resource store is not configured")
}

func methodNotAllowed(w http.ResponseWriter, methods ...string) {
	w.Header().Set("Allow", strings.Join(methods, ", "))
	writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "method is not supported")
}

func writeJSON(w http.ResponseWriter, code int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(value)
}

type requestIDKey struct{}
type traceIDKey struct{}

func withRequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := strings.TrimSpace(r.Header.Get(requestIDHeader))
		if id == "" || len(id) > 128 {
			id = newRequestID()
		}
		traceID := strings.TrimSpace(r.Header.Get(traceIDHeader))
		if traceID == "" || len(traceID) > 128 {
			traceID = id
		}
		w.Header().Set(requestIDHeader, id)
		w.Header().Set(traceIDHeader, traceID)
		ctx := context.WithValue(r.Context(), requestIDKey{}, id)
		ctx = context.WithValue(ctx, traceIDKey{}, traceID)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func requestIDFrom(w http.ResponseWriter) string { return w.Header().Get(requestIDHeader) }

func traceIDFrom(r *http.Request) string {
	if value, ok := r.Context().Value(traceIDKey{}).(string); ok {
		return value
	}
	return r.Header.Get(traceIDHeader)
}

func newRequestID() string {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return fmt.Sprintf("req-%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(raw[:])
}

type loggingWriter struct {
	http.ResponseWriter
	status int
	bytes  int
}

func (w *loggingWriter) WriteHeader(status int) {
	if w.status != 0 {
		return
	}
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

func (w *loggingWriter) Write(body []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	n, err := w.ResponseWriter.Write(body)
	w.bytes += n
	return n, err
}

func requestLogging(metrics *apiMetrics, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		lw := &loggingWriter{ResponseWriter: w}
		next.ServeHTTP(lw, r)
		status := lw.status
		if status == 0 {
			status = http.StatusOK
		}
		metrics.observeRequest(r.Method, r.URL.Path, status, time.Since(started))
		log.Printf(`{"request_id":%q,"trace_id":%q,"method":%q,"path":%q,"status":%d,"bytes":%d,"duration_ms":%d}`,
			r.Header.Get(requestIDHeader), traceIDFrom(r), r.Method, r.URL.Path, status, lw.bytes, time.Since(started).Milliseconds())
	})
}
