package provision

import (
	"fmt"
	"io"
	"sync"
	"time"
)

var qdrantLatencyBuckets = []time.Duration{
	10 * time.Millisecond, 50 * time.Millisecond, 250 * time.Millisecond,
	1 * time.Second, 5 * time.Second,
}

// Metrics records bounded-cardinality Qdrant adapter observations.
type Metrics struct {
	mu                          sync.RWMutex
	healthTotal, healthFailures uint64
	queryTotal, queryFailures   uint64
	healthLatency, queryLatency []uint64
}

func newMetrics() *Metrics {
	return &Metrics{
		healthLatency: make([]uint64, len(qdrantLatencyBuckets)+1),
		queryLatency:  make([]uint64, len(qdrantLatencyBuckets)+1),
	}
}

func (m *Metrics) observeHealth(duration time.Duration, failed bool) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.healthTotal++
	if failed {
		m.healthFailures++
	}
	m.healthLatency[m.bucketIndex(duration)]++
}

func (m *Metrics) observeQuery(duration time.Duration, failed bool) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.queryTotal++
	if failed {
		m.queryFailures++
	}
	m.queryLatency[m.bucketIndex(duration)]++
}

func (m *Metrics) bucketIndex(duration time.Duration) int {
	for i, limit := range qdrantLatencyBuckets {
		if duration <= limit {
			return i
		}
	}
	return len(qdrantLatencyBuckets)
}

// WritePrometheus writes Qdrant adapter metrics using stable names and labels.
func (m *Metrics) WritePrometheus(w io.Writer) {
	if m == nil {
		return
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	fmt.Fprintln(w, "# HELP archon_qdrant_health_checks_total Total Qdrant health checks.")
	fmt.Fprintln(w, "# TYPE archon_qdrant_health_checks_total counter")
	fmt.Fprintf(w, "archon_qdrant_health_checks_total %d\n", m.healthTotal)
	fmt.Fprintln(w, "# HELP archon_qdrant_health_failures_total Failed Qdrant health checks.")
	fmt.Fprintln(w, "# TYPE archon_qdrant_health_failures_total counter")
	fmt.Fprintf(w, "archon_qdrant_health_failures_total %d\n", m.healthFailures)
	fmt.Fprintln(w, "# HELP archon_qdrant_queries_total Total Qdrant vector queries.")
	fmt.Fprintln(w, "# TYPE archon_qdrant_queries_total counter")
	fmt.Fprintf(w, "archon_qdrant_queries_total %d\n", m.queryTotal)
	fmt.Fprintln(w, "# HELP archon_qdrant_query_failures_total Failed Qdrant vector queries.")
	fmt.Fprintln(w, "# TYPE archon_qdrant_query_failures_total counter")
	fmt.Fprintf(w, "archon_qdrant_query_failures_total %d\n", m.queryFailures)
	writeHistogram(w, "archon_qdrant_health_check_duration_seconds", m.healthLatency)
	writeHistogram(w, "archon_qdrant_query_duration_seconds", m.queryLatency)
}

func writeHistogram(w io.Writer, name string, counts []uint64) {
	var cumulative uint64
	for i, limit := range qdrantLatencyBuckets {
		cumulative += counts[i]
		fmt.Fprintf(w, "%s_bucket{le=%q} %d\n", name, formatSeconds(limit), cumulative)
	}
	cumulative += counts[len(qdrantLatencyBuckets)]
	fmt.Fprintf(w, "%s_bucket{le=\"+Inf\"} %d\n", name, cumulative)
	fmt.Fprintf(w, "%s_count %d\n", name, cumulative)
}

func formatSeconds(duration time.Duration) string {
	return fmt.Sprintf("%g", duration.Seconds())
}
