package server

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRateLimitReturnsRetryAfter(t *testing.T) {
	srv := New()
	var response *httptest.ResponseRecorder
	for i := 0; i < requestsPerMinute; i++ {
		response = httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodGet, "/v1/projects", nil)
		r.RemoteAddr = "rate-test"
		srv.Handler().ServeHTTP(response, r)
	}
	response = httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodGet, "/v1/projects", nil)
	r.RemoteAddr = "rate-test"
	srv.Handler().ServeHTTP(response, r)
	if response.Code != http.StatusTooManyRequests || response.Header().Get("Retry-After") != "60" {
		t.Fatalf("status = %d, retry-after = %q", response.Code, response.Header().Get("Retry-After"))
	}
}
