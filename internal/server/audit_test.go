package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/hacrex/Archon-AI/internal/store"
)

type auditTestStore struct {
	fakeAuthStore
	events []store.AuditEvent
}

func (s *auditTestStore) AppendAuditEvent(_ context.Context, event store.AuditEvent) error {
	s.events = append(s.events, event)
	return nil
}

func TestAuditRecordsMutationWithoutRequestBody(t *testing.T) {
	backend := &auditTestStore{fakeAuthStore: fakeAuthStore{token: "token"}}
	req := httptest.NewRequest(http.MethodPost, "/v1/projects", strings.NewReader(`{"metadata":{"name":"private"},"password":"do-not-log"}`))
	req.Header.Set("Authorization", "Bearer token")
	rec := httptest.NewRecorder()
	New(backend).Handler().ServeHTTP(rec, req)
	if len(backend.events) != 1 {
		t.Fatalf("audit events = %d", len(backend.events))
	}
	event := backend.events[0]
	if event.EventType != "resource.mutation" || event.Outcome != "failure" || event.Metadata["path"] != "/v1/projects" {
		t.Fatalf("unexpected event: %#v", event)
	}
	if _, present := event.Metadata["body"]; present {
		t.Fatal("audit metadata contains request body")
	}
}

func TestAuditRecordsLoginWithoutCredentials(t *testing.T) {
	backend := &auditTestStore{fakeAuthStore: fakeAuthStore{token: "token"}}
	req := httptest.NewRequest(http.MethodPost, "/v1/auth/login", strings.NewReader(`{"email":"user@example.com","password":"correct password"}`))
	rec := httptest.NewRecorder()
	New(backend).Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || len(backend.events) != 1 {
		t.Fatalf("status = %d, events = %#v", rec.Code, backend.events)
	}
	if backend.events[0].EventType != "auth.login" {
		t.Fatalf("event = %#v", backend.events[0])
	}
	if _, present := backend.events[0].Metadata["password"]; present {
		t.Fatal("audit metadata contains password")
	}
}
