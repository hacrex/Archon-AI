package provision

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/hacrex/Archon-AI/internal/api"
)

var _ interface {
	Ensure(context.Context, *api.DatabaseInstance) error
	Delete(context.Context, *api.DatabaseInstance) error
	Query(context.Context, *api.DatabaseInstance, []float64, int) ([]VectorHit, error)
	Upsert(context.Context, *api.DatabaseInstance, []VectorPoint) error
	DeletePoints(context.Context, *api.DatabaseInstance, []string) error
} = (*Qdrant)(nil)

func TestQdrantEnsureCreatesDeterministicCollection(t *testing.T) {
	var gotPath string
	putCalls := 0
	var gotPayload map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/readyz":
			w.WriteHeader(http.StatusOK)
		case "/collections/archon_support-bot_docs-index":
			putCalls++
			gotPath = r.URL.Path
			if err := json.NewDecoder(r.Body).Decode(&gotPayload); err != nil {
				t.Fatal(err)
			}
			w.WriteHeader(http.StatusOK)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	qdrant, err := NewQdrant(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	instance := &api.DatabaseInstance{Metadata: api.Metadata{Name: "docs-index", Project: "support-bot"}, Spec: api.DatabaseSpec{Engine: "qdrant"}}
	if err := qdrant.Ensure(context.Background(), instance); err != nil {
		t.Fatal(err)
	}
	if err := qdrant.Ensure(context.Background(), instance); err != nil {
		t.Fatal(err)
	}
	if gotPath == "" || !strings.HasSuffix(gotPath, "archon_support-bot_docs-index") {
		t.Fatalf("unexpected collection path: %s", gotPath)
	}
	if putCalls != 2 {
		t.Fatalf("idempotent ensure calls = %d, want 2", putCalls)
	}
	if gotPayload["vectors"].(map[string]any)["size"] != float64(384) {
		t.Fatalf("unexpected vector configuration: %#v", gotPayload)
	}
}

func TestQdrantDeleteTreatsMissingCollectionAsSuccess(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/collections/archon_support-bot_docs-index" && r.Method == http.MethodDelete {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		http.NotFound(w, r)
	}))
	defer server.Close()
	qdrant, err := NewQdrant(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	instance := &api.DatabaseInstance{Metadata: api.Metadata{Name: "docs-index", Project: "support-bot"}}
	if err := qdrant.Delete(context.Background(), instance); err != nil {
		t.Fatal(err)
	}
}

func TestQdrantRetriesTransientFailuresWithBackoff(t *testing.T) {
	readyzCalls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/readyz" {
			http.NotFound(w, r)
			return
		}
		readyzCalls++
		if readyzCalls < 3 {
			http.Error(w, "warming up", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()

	qdrant, err := NewQdrant(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	qdrant.BaseDelay = time.Millisecond
	qdrant.MaxDelay = 2 * time.Millisecond
	qdrant.MaxAttempts = 3
	if err := qdrant.Health(context.Background()); err != nil {
		t.Fatalf("Health() after transient failures: %v", err)
	}
	if readyzCalls != 3 {
		t.Fatalf("readyz calls = %d, want 3", readyzCalls)
	}
}

func TestQdrantRetryExhaustionIsBounded(t *testing.T) {
	readyzCalls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		readyzCalls++
		http.Error(w, "unavailable", http.StatusBadGateway)
	}))
	defer server.Close()

	qdrant, err := NewQdrant(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	qdrant.BaseDelay = time.Millisecond
	qdrant.MaxDelay = time.Millisecond
	qdrant.MaxAttempts = 3
	if err := qdrant.Health(context.Background()); err == nil {
		t.Fatal("Health() succeeded after retry exhaustion")
	}
	if readyzCalls != 3 {
		t.Fatalf("readyz calls = %d, want 3", readyzCalls)
	}
}

func TestQdrantVectorBindingOperations(t *testing.T) {
	instance := &api.DatabaseInstance{
		Metadata: api.Metadata{Name: "docs-index", Project: "support-bot"},
		Spec:     api.DatabaseSpec{Engine: "qdrant"},
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/collections/archon_support-bot_docs-index/points" && r.URL.Path != "/collections/archon_support-bot_docs-index/points/search" && r.URL.Path != "/collections/archon_support-bot_docs-index/points/delete" {
			http.NotFound(w, r)
			return
		}
		var payload map[string]any
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Fatal(err)
		}
		switch {
		case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/search"):
			if payload["limit"] != float64(2) || payload["with_payload"] != true {
				t.Fatalf("unexpected query payload: %#v", payload)
			}
			_, _ = w.Write([]byte(`{"result":[{"id":"doc-1","score":0.91,"payload":{"text":"hello"}}]}`))
		case r.Method == http.MethodPut:
			if len(payload["points"].([]any)) != 1 {
				t.Fatalf("unexpected upsert payload: %#v", payload)
			}
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/delete"):
			if len(payload["points"].([]any)) != 2 {
				t.Fatalf("unexpected delete payload: %#v", payload)
			}
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer server.Close()
	qdrant, err := NewQdrant(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	qdrant.BaseDelay = 0

	hits, err := qdrant.Query(context.Background(), instance, []float64{0.1, 0.2}, 2)
	if err != nil || len(hits) != 1 || hits[0].ID != "doc-1" || hits[0].Payload["text"] != "hello" {
		t.Fatalf("query = %#v, err = %v", hits, err)
	}
	if err := qdrant.Upsert(context.Background(), instance, []VectorPoint{{ID: "doc-1", Vector: []float64{0.1, 0.2}}}); err != nil {
		t.Fatalf("upsert: %v", err)
	}
	if err := qdrant.DeletePoints(context.Background(), instance, []string{"doc-1", "doc-2"}); err != nil {
		t.Fatalf("delete points: %v", err)
	}
	if _, err := qdrant.Query(context.Background(), instance, nil, 2); err == nil {
		t.Fatal("query accepted an empty vector")
	}
	if err := qdrant.Upsert(context.Background(), instance, nil); err == nil {
		t.Fatal("upsert accepted no points")
	}
}

func TestQdrantConformanceRejectsInvalidInputs(t *testing.T) {
	qdrant, err := NewQdrant("http://127.0.0.1:1")
	if err != nil {
		t.Fatal(err)
	}
	unsupported := &api.DatabaseInstance{Spec: api.DatabaseSpec{Engine: "chroma"}}
	if err := qdrant.Ensure(context.Background(), unsupported); err == nil {
		t.Fatal("Ensure accepted an unsupported engine")
	}
	if _, err := qdrant.Query(context.Background(), unsupported, []float64{1}, 1); err == nil {
		t.Fatal("Query accepted an unsupported engine")
	}
	if _, err := NewQdrant("not-a-url"); err == nil {
		t.Fatal("NewQdrant accepted an invalid URL")
	}
}

func TestQdrantMetricsRecordHealthAndQueries(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/readyz":
			w.WriteHeader(http.StatusOK)
		case "/collections/archon_support-bot_docs-index/points/search":
			_, _ = w.Write([]byte(`{"result":[]}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	qdrant, err := NewQdrant(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	instance := &api.DatabaseInstance{Metadata: api.Metadata{Name: "docs-index", Project: "support-bot"}, Spec: api.DatabaseSpec{Engine: "qdrant"}}
	if err := qdrant.Health(context.Background()); err != nil {
		t.Fatal(err)
	}
	if _, err := qdrant.Query(context.Background(), instance, []float64{0.1}, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := qdrant.Query(context.Background(), instance, nil, 1); err == nil {
		t.Fatal("expected invalid query failure")
	}
	var output strings.Builder
	qdrant.Metrics().WritePrometheus(&output)
	for _, want := range []string{
		"archon_qdrant_health_checks_total 1",
		"archon_qdrant_queries_total 2",
		"archon_qdrant_query_failures_total 1",
	} {
		if !strings.Contains(output.String(), want) {
			t.Fatalf("metrics missing %q in:\n%s", want, output.String())
		}
	}
}

func TestFailureInjectionQdrantUnavailable(t *testing.T) {
	qdrant, err := NewQdrant("http://127.0.0.1:1")
	if err != nil {
		t.Fatal(err)
	}
	qdrant.MaxAttempts = 1
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	if err := qdrant.Health(ctx); err == nil {
		t.Fatal("expected Qdrant health failure")
	}
}
