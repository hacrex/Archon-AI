package server

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/hacrex/Archon-AI/internal/api"
	"github.com/hacrex/Archon-AI/internal/provision"
	"github.com/hacrex/Archon-AI/internal/store"
)

type fakeStore struct {
	project        *api.Project
	instance       *api.DatabaseInstance
	deleted        string
	projectDB      string
	createProjects int
}

func (f *fakeStore) CreateProject(_ context.Context, p *api.Project) error {
	f.createProjects++
	f.project = p
	p.Metadata.UID = "project-1"
	return nil
}
func (f *fakeStore) ListProjects(_ context.Context) ([]api.Project, error) {
	if f.project == nil {
		return []api.Project{}, nil
	}
	return []api.Project{*f.project}, nil
}
func (f *fakeStore) GetProject(_ context.Context, name string) (*api.Project, error) {
	if f.project == nil || f.project.Metadata.Name != name {
		return nil, errors.New("not found")
	}
	return f.project, nil
}
func (f *fakeStore) UpdateProject(_ context.Context, name string, p *api.Project, expectedGeneration int64) error {
	if expectedGeneration != 1 {
		return store.ErrConflict
	}
	p.Metadata.Name = name
	p.Metadata.Generation = expectedGeneration + 1
	f.project = p
	return nil
}
func (f *fakeStore) DeleteProject(_ context.Context, name string, expectedGeneration int64) error {
	if expectedGeneration != 1 {
		return errors.New("unexpected project generation")
	}
	f.deleted = name
	return nil
}
func (f *fakeStore) CreateDatabaseInstance(_ context.Context, d *api.DatabaseInstance) error {
	f.instance = d
	d.Metadata.UID = "database-1"
	return nil
}
func (f *fakeStore) GetDatabaseInstance(_ context.Context, project, name string) (*api.DatabaseInstance, error) {
	if f.instance == nil || f.instance.Metadata.Project != project || f.instance.Metadata.Name != name {
		return nil, errors.New("not found")
	}
	return f.instance, nil
}
func (f *fakeStore) UpdateDatabaseInstance(_ context.Context, project, name string, d *api.DatabaseInstance, expectedGeneration int64) error {
	if expectedGeneration != 1 {
		return store.ErrConflict
	}
	d.Metadata.Project, d.Metadata.Name = project, name
	d.Metadata.Generation = expectedGeneration + 1
	f.instance = d
	return nil
}
func (f *fakeStore) ListDatabaseInstances(_ context.Context, project string) ([]api.DatabaseInstance, error) {
	if f.instance == nil || f.instance.Metadata.Project != project {
		return []api.DatabaseInstance{}, nil
	}
	return []api.DatabaseInstance{*f.instance}, nil
}
func (f *fakeStore) DeleteDatabaseInstance(_ context.Context, project, name string, expectedGeneration int64) error {
	if expectedGeneration != 2 {
		return store.ErrConflict
	}
	f.projectDB = project + "/" + name
	return nil
}

func TestProjectCRUDRoutes(t *testing.T) {
	store := &fakeStore{}
	srv := New(store)
	body := `{"metadata":{"name":"support-bot"},"spec":{"displayName":"Support Bot"}}`
	request := httptest.NewRequest(http.MethodPost, "/v1/projects", strings.NewReader(body))
	response := httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusCreated {
		t.Fatalf("create status = %d, body = %s", response.Code, response.Body.String())
	}
	if store.project.Metadata.UID != "project-1" {
		t.Fatalf("project was not persisted: %#v", store.project)
	}

	request = httptest.NewRequest(http.MethodGet, "/v1/projects", nil)
	response = httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "support-bot") {
		t.Fatalf("list status = %d, body = %s", response.Code, response.Body.String())
	}

	request = httptest.NewRequest(http.MethodGet, "/v1/projects/support-bot", nil)
	response = httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("get status = %d, body = %s", response.Code, response.Body.String())
	}

	request = httptest.NewRequest(http.MethodDelete, "/v1/projects/support-bot", nil)
	request.Header.Set("If-Match", `"1"`)
	response = httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusAccepted || store.deleted != "support-bot" {
		t.Fatalf("delete status = %d, deleted = %q", response.Code, store.deleted)
	}
}

func TestDatabaseRoutes(t *testing.T) {
	store := &fakeStore{}
	srv := New(store)
	body := `{"metadata":{"name":"docs-index"},"spec":{"engine":"qdrant","plan":"standard-2","storage":{"size":"20Gi"}}}`
	request := httptest.NewRequest(http.MethodPost, "/v1/projects/support-bot/databases", strings.NewReader(body))
	response := httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusAccepted {
		t.Fatalf("create status = %d, body = %s", response.Code, response.Body.String())
	}
	if store.instance.Metadata.Project != "support-bot" {
		t.Fatalf("project path was not applied: %#v", store.instance)
	}

	request = httptest.NewRequest(http.MethodGet, "/v1/projects/support-bot/databases", nil)
	response = httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "docs-index") {
		t.Fatalf("list status = %d, body = %s", response.Code, response.Body.String())
	}

	request = httptest.NewRequest(http.MethodPatch, "/v1/projects/support-bot/databases/docs-index", strings.NewReader(body))
	request.Header.Set("If-Match", `"1"`)
	response = httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("patch status = %d, body = %s", response.Code, response.Body.String())
	}

	request = httptest.NewRequest(http.MethodDelete, "/v1/projects/support-bot/databases/docs-index", nil)
	request.Header.Set("If-Match", `"2"`)
	response = httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusAccepted || store.projectDB != "support-bot/docs-index" {
		t.Fatalf("delete status = %d, deleted = %q", response.Code, store.projectDB)
	}
}

func TestHandlersRejectUnknownFields(t *testing.T) {
	srv := New(&fakeStore{})
	request := httptest.NewRequest(http.MethodPost, "/v1/projects", strings.NewReader(`{"metadata":{"name":"demo"},"spec":{"displayName":"Demo","unexpected":true}}`))
	response := httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
}

func TestRoutesWithoutStoreReturnUnavailable(t *testing.T) {
	response := httptest.NewRecorder()
	srv := New()
	srv.Handler().ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/v1/projects/demo", nil))
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
}

func TestHealthReadinessAndRequestID(t *testing.T) {
	srv := New(&fakeStore{})
	for _, path := range []string{"/healthz", "/livez", "/readyz"} {
		response := httptest.NewRecorder()
		srv.Handler().ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		if response.Code != http.StatusOK {
			t.Fatalf("%s status = %d, body = %s", path, response.Code, response.Body.String())
		}
		if response.Header().Get("X-Request-ID") == "" {
			t.Fatalf("%s did not return a request ID", path)
		}
		if response.Header().Get("X-Trace-ID") == "" {
			t.Fatalf("%s did not return a trace ID", path)
		}
	}
	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/livez", nil)
	request.Header.Set("X-Request-ID", "client-request-123")
	srv.Handler().ServeHTTP(response, request)
	if response.Header().Get("X-Request-ID") != "client-request-123" {
		t.Fatalf("request ID was not preserved: %q", response.Header().Get("X-Request-ID"))
	}
	request = httptest.NewRequest(http.MethodGet, "/livez", nil)
	request.Header.Set("X-Trace-ID", "trace-456")
	response = httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Header().Get("X-Trace-ID") != "trace-456" {
		t.Fatalf("trace ID was not preserved: %q", response.Header().Get("X-Trace-ID"))
	}
}

func TestReadinessChecksConfiguredQdrant(t *testing.T) {
	qdrantServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/readyz" {
			http.NotFound(w, r)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	qdrant, err := provision.NewQdrant(qdrantServer.URL)
	if err != nil {
		qdrantServer.Close()
		t.Fatal(err)
	}

	srv := NewWithProvisioner(&fakeStore{}, qdrant)
	response := httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("healthy Qdrant readiness status = %d, body = %s", response.Code, response.Body.String())
	}

	qdrantServer.Close()
	response = httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("unavailable Qdrant readiness status = %d, body = %s", response.Code, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"code":"dependency_unavailable"`) {
		t.Fatalf("unavailable Qdrant response = %s", response.Body.String())
	}
}

func TestValidationErrorHasStableFields(t *testing.T) {
	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/v1/projects", strings.NewReader(`{"metadata":{"name":"INVALID"},"spec":{}}`))
	New(&fakeStore{}).Handler().ServeHTTP(response, request)
	if response.Code != http.StatusUnprocessableEntity {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	body := response.Body.String()
	for _, field := range []string{`"code":"validation_failed"`, `"requestId"`, `"fields"`, `"field":"metadata.name"`} {
		if !strings.Contains(body, field) {
			t.Fatalf("validation response missing %s: %s", field, body)
		}
	}
}

func TestIdempotencyKeyReplaysMutation(t *testing.T) {
	store := &fakeStore{}
	srv := New(store)
	body := `{"metadata":{"name":"support-bot"},"spec":{"displayName":"Support Bot"}}`

	request := httptest.NewRequest(http.MethodPost, "/v1/projects", strings.NewReader(body))
	request.Header.Set("Idempotency-Key", "create-support-bot-1")
	first := httptest.NewRecorder()
	srv.Handler().ServeHTTP(first, request)
	if first.Code != http.StatusCreated {
		t.Fatalf("first create status = %d, body = %s", first.Code, first.Body.String())
	}

	request = httptest.NewRequest(http.MethodPost, "/v1/projects", strings.NewReader(body))
	request.Header.Set("Idempotency-Key", "create-support-bot-1")
	second := httptest.NewRecorder()
	srv.Handler().ServeHTTP(second, request)
	if second.Code != first.Code || second.Body.String() != first.Body.String() {
		t.Fatalf("replayed response = %d %s, want %d %s", second.Code, second.Body.String(), first.Code, first.Body.String())
	}
	if store.createProjects != 1 {
		t.Fatalf("mutation ran %d times, want 1", store.createProjects)
	}
}

func TestIdempotencyKeyRejectsDifferentRequest(t *testing.T) {
	srv := New(&fakeStore{})
	key := "create-support-bot-2"

	request := httptest.NewRequest(http.MethodPost, "/v1/projects", strings.NewReader(`{"metadata":{"name":"support-bot"},"spec":{"displayName":"Support Bot"}}`))
	request.Header.Set("Idempotency-Key", key)
	response := httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusCreated {
		t.Fatalf("first create status = %d, body = %s", response.Code, response.Body.String())
	}

	request = httptest.NewRequest(http.MethodPost, "/v1/projects", strings.NewReader(`{"metadata":{"name":"other-bot"},"spec":{"displayName":"Other Bot"}}`))
	request.Header.Set("Idempotency-Key", key)
	response = httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), `"code":"idempotency_key_reused"`) {
		t.Fatalf("conflicting request status = %d, body = %s", response.Code, response.Body.String())
	}
}

func TestResourceMutationsRequireAndCheckIfMatch(t *testing.T) {
	fake := &fakeStore{project: &api.Project{Metadata: api.Metadata{Name: "support-bot", Generation: 1}, Spec: api.ProjectSpec{DisplayName: "Support Bot", Environment: "dev", Region: "local"}}}
	srv := New(fake)
	body := `{"spec":{"displayName":"Updated Support Bot"}}`

	request := httptest.NewRequest(http.MethodPatch, "/v1/projects/support-bot", strings.NewReader(body))
	response := httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusPreconditionRequired {
		t.Fatalf("missing If-Match status = %d, body = %s", response.Code, response.Body.String())
	}

	request = httptest.NewRequest(http.MethodPatch, "/v1/projects/support-bot", strings.NewReader(body))
	request.Header.Set("If-Match", `"2"`)
	response = httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), `"code":"resource_version_conflict"`) {
		t.Fatalf("stale If-Match status = %d, body = %s", response.Code, response.Body.String())
	}
}
