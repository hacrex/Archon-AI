package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestMetricsExposeRequestsLatencyErrorsAndReadiness(t *testing.T) {
	srv := New()
	request := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	response := httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("health status = %d", response.Code)
	}

	metricsResponse := httptest.NewRecorder()
	srv.Handler().ServeHTTP(metricsResponse, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	body := metricsResponse.Body.String()
	for _, want := range []string{
		"archon_api_requests_total{method=\"GET\",path=\"/healthz\",status=\"200\"} 1",
		"archon_api_request_duration_seconds_bucket{method=\"GET\",path=\"/healthz\",status=\"200\",le=\"+Inf\"} 1",
		"archon_readiness 0",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("metrics missing %q in:\n%s", want, body)
		}
	}

	missing := httptest.NewRecorder()
	srv.Handler().ServeHTTP(missing, httptest.NewRequest(http.MethodGet, "/not-found", nil))
	metricsResponse = httptest.NewRecorder()
	srv.Handler().ServeHTTP(metricsResponse, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	body = metricsResponse.Body.String()
	if !strings.Contains(body, "archon_api_errors_total{method=\"GET\",path=\"/not-found\",status=\"404\"} 1") {
		t.Fatalf("metrics missing error counter:\n%s", body)
	}
}

type metricsReadyStore struct{ *fakeStore }

func (*metricsReadyStore) Ready(context.Context) error { return nil }

func TestMetricsReadinessGaugeBecomesReady(t *testing.T) {
	srv := New(&metricsReadyStore{fakeStore: &fakeStore{}})
	response := httptest.NewRecorder()
	srv.Handler().ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("ready status = %d, body = %s", response.Code, response.Body.String())
	}
	metricsResponse := httptest.NewRecorder()
	srv.Handler().ServeHTTP(metricsResponse, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if !strings.Contains(metricsResponse.Body.String(), "archon_readiness 1") {
		t.Fatalf("ready gauge missing:\n%s", metricsResponse.Body.String())
	}
}

func TestMetricsExposeResourceReconciliation(t *testing.T) {
	metrics := newAPIMetrics()
	metrics.observeReconciliation("database_instance", "ensure", "success", 10*time.Millisecond)
	response := httptest.NewRecorder()
	metrics.writePrometheus(response)
	body := response.Body.String()
	for _, want := range []string{
		"archon_resource_reconciliation_total{resource=\"database_instance\",operation=\"ensure\",result=\"success\"} 1",
		"archon_resource_reconciliation_duration_seconds_bucket{resource=\"database_instance\",operation=\"ensure\",result=\"success\",le=\"+Inf\"} 1",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("metrics missing %q in:\n%s", want, body)
		}
	}
}
