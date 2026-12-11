package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/hacrex/Archon-AI/internal/api"
)

func TestProjectCreateUsesAPIContract(t *testing.T) {
	var got api.Project
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/projects" {
			t.Fatalf("request = %s %s", r.Method, r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer test-token" {
			t.Fatalf("authorization = %q", r.Header.Get("Authorization"))
		}
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Fatal(err)
		}
		got.Metadata.Generation = 1
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(got)
	}))
	defer server.Close()

	if err := projectCreate([]string{"support-bot", "--display-name", "Support Bot", "--api-url", server.URL, "--token", "test-token"}); err != nil {
		t.Fatalf("project create: %v", err)
	}
	if got.Metadata.Name != "support-bot" || got.Spec.DisplayName != "Support Bot" || got.Spec.Environment != "dev" {
		t.Fatalf("project request = %#v", got)
	}
}

func TestProjectGetUsesConfiguredEndpoint(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/v1/projects/support-bot" {
			t.Fatalf("request = %s %s", r.Method, r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer test-token" {
			t.Fatalf("authorization = %q", r.Header.Get("Authorization"))
		}
		_ = json.NewEncoder(w).Encode(api.Project{APIVersion: api.APIVersion, Kind: "Project", Metadata: api.Metadata{Name: "support-bot", Generation: 3}, Spec: api.ProjectSpec{DisplayName: "Support Bot", Environment: "dev", Region: "local"}})
	}))
	defer server.Close()

	if err := projectGet([]string{"support-bot", "--api-url", server.URL, "--token", "test-token"}); err != nil {
		t.Fatalf("project get: %v", err)
	}
}

func TestProjectDeleteReadsGenerationAndUsesIfMatch(t *testing.T) {
	var methods []string
	var ifMatch string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		methods = append(methods, r.Method)
		if r.Method == http.MethodGet {
			_ = json.NewEncoder(w).Encode(api.Project{Metadata: api.Metadata{Name: "support-bot", Generation: 7}})
			return
		}
		ifMatch = r.Header.Get("If-Match")
		w.WriteHeader(http.StatusAccepted)
	}))
	defer server.Close()

	if err := projectDelete([]string{"support-bot", "--api-url", server.URL}); err != nil {
		t.Fatalf("project delete: %v", err)
	}
	if strings.Join(methods, ",") != "GET,DELETE" {
		t.Fatalf("methods = %v", methods)
	}
	if ifMatch != `"7"` {
		t.Fatalf("If-Match = %q", ifMatch)
	}
}

func TestProjectCommandDispatchesSubcommands(t *testing.T) {
	set := newCLICommandSet()
	for _, name := range []string{"project create", "project get", "project delete"} {
		if _, ok := set.commands[name]; !ok {
			t.Fatalf("missing command %q", name)
		}
	}
}

func TestProjectAPIErrorIncludesServerMessage(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotFound)
		_, _ = io.WriteString(w, `{"code":"not_found","error":"project was not found","requestId":"req-123"}`)
	}))
	defer server.Close()

	err := projectGet([]string{"missing", "--api-url", server.URL})
	if err == nil || !strings.Contains(err.Error(), "project was not found") || !strings.Contains(err.Error(), "req-123") {
		t.Fatalf("error = %v", err)
	}
}
