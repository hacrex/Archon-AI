package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/hacrex/Archon-AI/internal/api"
)

func TestDatabaseCreateUsesProjectScopedContract(t *testing.T) {
	var got api.DatabaseInstance
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/projects/support-bot/databases" {
			t.Fatalf("request = %s %s", r.Method, r.URL.Path)
		}
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Fatal(err)
		}
		got.Metadata.Generation = 1
		_ = json.NewEncoder(w).Encode(got)
	}))
	defer server.Close()

	if err := databaseCreate([]string{"docs-index", "--project", "support-bot", "--engine", "qdrant", "--plan", "standard-2", "--storage", "20Gi", "--api-url", server.URL}); err != nil {
		t.Fatalf("database create: %v", err)
	}
	if got.Metadata.Name != "docs-index" || got.Metadata.Project != "support-bot" || got.Spec.Engine != "qdrant" || got.Spec.Storage.Size != "20Gi" {
		t.Fatalf("database request = %#v", got)
	}
}

func TestDatabaseGetAndListUseProjectScope(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && r.URL.Path == "/v1/projects/support-bot/databases/docs-index" {
			_ = json.NewEncoder(w).Encode(api.DatabaseInstance{Metadata: api.Metadata{Name: "docs-index", Project: "support-bot", Generation: 2}})
			return
		}
		if r.Method == http.MethodGet && r.URL.Path == "/v1/projects/support-bot/databases" {
			_ = json.NewEncoder(w).Encode(map[string]any{"items": []api.DatabaseInstance{{Metadata: api.Metadata{Name: "docs-index", Project: "support-bot"}}}})
			return
		}
		t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
	}))
	defer server.Close()

	if err := databaseGet([]string{"docs-index", "--project", "support-bot", "--api-url", server.URL}); err != nil {
		t.Fatalf("database get: %v", err)
	}
	if err := databaseList([]string{"--project", "support-bot", "--api-url", server.URL}); err != nil {
		t.Fatalf("database list: %v", err)
	}
}

func TestDatabaseDeleteUsesIfMatchGeneration(t *testing.T) {
	var methods []string
	var ifMatch string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		methods = append(methods, r.Method)
		if r.Method == http.MethodGet {
			_ = json.NewEncoder(w).Encode(api.DatabaseInstance{Metadata: api.Metadata{Name: "docs-index", Project: "support-bot", Generation: 4}})
			return
		}
		ifMatch = r.Header.Get("If-Match")
		w.WriteHeader(http.StatusAccepted)
	}))
	defer server.Close()

	if err := databaseDelete([]string{"docs-index", "--project", "support-bot", "--api-url", server.URL}); err != nil {
		t.Fatalf("database delete: %v", err)
	}
	if strings.Join(methods, ",") != "GET,DELETE" || ifMatch != `"4"` {
		t.Fatalf("methods=%v If-Match=%q", methods, ifMatch)
	}
}

func TestDatabaseCommandsAreRegistered(t *testing.T) {
	set := newCLICommandSet()
	for _, name := range []string{"db create", "db get", "db list", "db delete"} {
		if _, ok := set.commands[name]; !ok {
			t.Fatalf("missing command %q", name)
		}
	}
}
