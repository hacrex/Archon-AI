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
	5 * time.Millisecond, 25 * time.Millisecond, 100 * time.Millisecond,
	500 * time.Millisecond, 1 * time.Second, 5 * time.Second,
}

var reconciliationLatencyBuckets = []time.Duration{
	50 * time.Millisecond, 250 * time.Millisecond, 1 * time.Second,
	5 * time.Second, 30 * time.Second,
}

type apiMetrics struct {
	mu sync.Mutex

	requests         map[requestMetricKey]uint64
	latency          map[requestMetricKey][]uint64
	errors           map[errorMetricKey]uint64
	reconcile        map[reconciliationMetricKey]uint64
	reconcileLatency map[reconciliationMetricKey][]uint64
	readiness        int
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

type reconciliationMetricKey struct {
	resource  string
	operation string
	result    string
}

func newAPIMetrics() *apiMetrics {
	return &apiMetrics{
		requests:         make(map[requestMetricKey]uint64),
		latency:          make(map[requestMetricKey][]uint64),
		errors:           make(map[errorMetricKey]uint64),
		reconcile:        make(map[reconciliationMetricKey]uint64),
		reconcileLatency: make(map[reconciliationMetricKey][]uint64),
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
	buckets[bucketIndex(requestLatencyBuckets, duration)]++
	m.latency[key] = buckets
	if status >= http.StatusBadRequest {
		m.errors[errorMetricKey{method: method, path: path, status: status}]++
	}
}

func (m *apiMetrics) observeReconciliation(resource, operation, result string, duration time.Duration) {
	if m == nil {
		return
	}
	key := reconciliationMetricKey{resource: resource, operation: operation, result: result}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.reconcile[key]++
	buckets := m.reconcileLatency[key]
	if buckets == nil {
		buckets = make([]uint64, len(reconciliationLatencyBuckets)+1)
	}
	buckets[bucketIndex(reconciliationLatencyBuckets, duration)]++
	m.reconcileLatency[key] = buckets
}

func bucketIndex(limits []time.Duration, duration time.Duration) int {
	for i, limit := range limits {
		if duration <= limit {
			return i
		}
	}
	return len(limits)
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
	fmt.Fprintln(w, "# HELP archon_api_requests_total Total HTTP requests handled by the API.")
	fmt.Fprintln(w, "# TYPE archon_api_requests_total counter")
	keys := make([]requestMetricKey, 0, len(m.requests))
	for key := range m.requests {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool { return metricKeyString(keys[i]) < metricKeyString(keys[j]) })
	for _, key := range keys {
		fmt.Fprintf(w, "archon_api_requests_total{method=%q,path=%q,status=%q} %d\n", key.method, key.path, strconv.Itoa(key.status), m.requests[key])
	}

	fmt.Fprintln(w, "# HELP archon_api_request_duration_seconds HTTP request duration distribution.")
	fmt.Fprintln(w, "# TYPE archon_api_request_duration_seconds histogram")
	for _, key := range keys {
		writeHistogram(w, "archon_api_request_duration_seconds", requestLatencyBuckets, m.latency[key], fmt.Sprintf("method=%q,path=%q,status=%q", key.method, key.path, strconv.Itoa(key.status)))
	}

	fmt.Fprintln(w, "# HELP archon_api_errors_total Total HTTP requests returning an error status.")
	fmt.Fprintln(w, "# TYPE archon_api_errors_total counter")
	errorKeys := make([]errorMetricKey, 0, len(m.errors))
	for key := range m.errors {
		errorKeys = append(errorKeys, key)
	}
	sort.Slice(errorKeys, func(i, j int) bool { return errorKeyString(errorKeys[i]) < errorKeyString(errorKeys[j]) })
	for _, key := range errorKeys {
		fmt.Fprintf(w, "archon_api_errors_total{method=%q,path=%q,status=%q} %d\n", key.method, key.path, strconv.Itoa(key.status), m.errors[key])
	}

	fmt.Fprintln(w, "# HELP archon_resource_reconciliation_total Total resource reconciliation attempts.")
	fmt.Fprintln(w, "# TYPE archon_resource_reconciliation_total counter")
	reconcileKeys := make([]reconciliationMetricKey, 0, len(m.reconcile))
	for key := range m.reconcile {
		reconcileKeys = append(reconcileKeys, key)
	}
	sort.Slice(reconcileKeys, func(i, j int) bool {
		return reconciliationKeyString(reconcileKeys[i]) < reconciliationKeyString(reconcileKeys[j])
	})
	for _, key := range reconcileKeys {
		labels := fmt.Sprintf("resource=%q,operation=%q,result=%q", key.resource, key.operation, key.result)
		fmt.Fprintf(w, "archon_resource_reconciliation_total{%s} %d\n", labels, m.reconcile[key])
		writeHistogram(w, "archon_resource_reconciliation_duration_seconds", reconciliationLatencyBuckets, m.reconcileLatency[key], labels)
	}

	fmt.Fprintln(w, "# HELP archon_readiness Whether the API dependencies are ready (1) or unavailable (0).")
	fmt.Fprintf(w, "# TYPE archon_readiness gauge\narchon_readiness %d\n", m.readiness)
}

func writeHistogram(w http.ResponseWriter, name string, limits []time.Duration, counts []uint64, labels string) {
	var cumulative uint64
	for i, limit := range limits {
		cumulative += counts[i]
		fmt.Fprintf(w, "%s_bucket{%s,le=%q} %d\n", name, labels, formatSeconds(limit), cumulative)
	}
	cumulative += counts[len(limits)]
	fmt.Fprintf(w, "%s_bucket{%s,le=\"+Inf\"} %d\n", name, labels, cumulative)
	fmt.Fprintf(w, "%s_count{%s} %d\n", name, labels, cumulative)
}

func metricKeyString(key requestMetricKey) string {
	return strings.Join([]string{key.method, key.path, strconv.Itoa(key.status)}, "\x00")
}

func errorKeyString(key errorMetricKey) string {
	return strings.Join([]string{key.method, key.path, strconv.Itoa(key.status)}, "\x00")
}

func reconciliationKeyString(key reconciliationMetricKey) string {
	return strings.Join([]string{key.resource, key.operation, key.result}, "\x00")
}

func formatSeconds(duration time.Duration) string {
	return strconv.FormatFloat(duration.Seconds(), 'f', -1, 64)
}
