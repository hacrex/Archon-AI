package server

import (
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var requestLatencyBuckets = []time.Duration{
	5 * time.Millisecond,
	25 * time.Millisecond,
	100 * time.Millisecond,
	500 * time.Millisecond,
	1 * time.Second,
	5 * time.Second,
}

type apiMetrics struct {
	mu sync.Mutex

	requests  map[requestMetricKey]uint64
	latency   map[requestMetricKey][]uint64
	errors    map[errorMetricKey]uint64
	readiness int
}

type requestMetricKey struct {
	method string
	path   string
	status int
}

type errorMetricKey struct {
	method string
	path   string
	status int
}

func newAPIMetrics() *apiMetrics {
	return &apiMetrics{
		requests: make(map[requestMetricKey]uint64),
		latency:  make(map[requestMetricKey][]uint64),
		errors:   make(map[errorMetricKey]uint64),
	}
}

func (m *apiMetrics) observeRequest(method, path string, status int, duration time.Duration) {
	if m == nil {
		return
	}
	key := requestMetricKey{method: method, path: path, status: status}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.requests[key]++
	buckets := m.latency[key]
	if buckets == nil {
		buckets = make([]uint64, len(requestLatencyBuckets)+1)
	}
	bucket := len(requestLatencyBuckets)
	for i, limit := range requestLatencyBuckets {
		if duration <= limit {
			bucket = i
			break
		}
	}
	buckets[bucket]++
	m.latency[key] = buckets
	if status >= http.StatusBadRequest {
		m.errors[errorMetricKey{method: method, path: path, status: status}]++
	}
}

func (m *apiMetrics) setReadiness(ready bool) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if ready {
		m.readiness = 1
	} else {
		m.readiness = 0
	}
}

func (m *apiMetrics) writePrometheus(w http.ResponseWriter) {
	m.mu.Lock()
	defer m.mu.Unlock()

	w.Header().Set("Content-Type", "text/plain; version=0.0.4")
	fmt.Fprintf(w, "# HELP archon_api_requests_total Total HTTP requests handled by the API.\n")
	fmt.Fprintf(w, "# TYPE archon_api_requests_total counter\n")
	keys := make([]requestMetricKey, 0, len(m.requests))
	for key := range m.requests {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool { return metricKeyString(keys[i]) < metricKeyString(keys[j]) })
	for _, key := range keys {
		fmt.Fprintf(w, "archon_api_requests_total{method=%q,path=%q,status=%q} %d\n", key.method, key.path, strconv.Itoa(key.status), m.requests[key])
	}

	fmt.Fprintf(w, "# HELP archon_api_request_duration_seconds HTTP request duration distribution.\n")
	fmt.Fprintf(w, "# TYPE archon_api_request_duration_seconds histogram\n")
	for _, key := range keys {
		counts := m.latency[key]
		var cumulative uint64
		for i, limit := range requestLatencyBuckets {
			cumulative += counts[i]
			fmt.Fprintf(w, "archon_api_request_duration_seconds_bucket{method=%q,path=%q,status=%q,le=%q} %d\n", key.method, key.path, strconv.Itoa(key.status), formatSeconds(limit), cumulative)
		}
		cumulative += counts[len(requestLatencyBuckets)]
		fmt.Fprintf(w, "archon_api_request_duration_seconds_bucket{method=%q,path=%q,status=%q,le=\"+Inf\"} %d\n", key.method, key.path, strconv.Itoa(key.status), cumulative)
		fmt.Fprintf(w, "archon_api_request_duration_seconds_count{method=%q,path=%q,status=%q} %d\n", key.method, key.path, strconv.Itoa(key.status), cumulative)
	}

	fmt.Fprintf(w, "# HELP archon_api_errors_total Total HTTP requests returning an error status.\n")
	fmt.Fprintf(w, "# TYPE archon_api_errors_total counter\n")
	errorKeys := make([]errorMetricKey, 0, len(m.errors))
	for key := range m.errors {
		errorKeys = append(errorKeys, key)
	}
	sort.Slice(errorKeys, func(i, j int) bool { return errorKeyString(errorKeys[i]) < errorKeyString(errorKeys[j]) })
	for _, key := range errorKeys {
		fmt.Fprintf(w, "archon_api_errors_total{method=%q,path=%q,status=%q} %d\n", key.method, key.path, strconv.Itoa(key.status), m.errors[key])
	}
	fmt.Fprintf(w, "# HELP archon_readiness Whether the API dependencies are ready (1) or unavailable (0).\n")
	fmt.Fprintf(w, "# TYPE archon_readiness gauge\narchon_readiness %d\n", m.readiness)
}

func metricKeyString(key requestMetricKey) string {
	return strings.Join([]string{key.method, key.path, strconv.Itoa(key.status)}, "\x00")
}

func errorKeyString(key errorMetricKey) string {
	return strings.Join([]string{key.method, key.path, strconv.Itoa(key.status)}, "\x00")
}

func formatSeconds(duration time.Duration) string {
	return strconv.FormatFloat(duration.Seconds(), 'f', -1, 64)
}
