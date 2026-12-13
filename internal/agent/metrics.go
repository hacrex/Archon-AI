package agent

import (
	"errors"
	"fmt"
	"io"
	"sync"
	"time"
)

var invocationLatencyBuckets = []time.Duration{
	10 * time.Millisecond, 100 * time.Millisecond, 1 * time.Second,
	5 * time.Second, 30 * time.Second,
}

// Metrics records trusted agent invocation outcomes with bounded error labels.
type Metrics struct {
	mu               sync.RWMutex
	total, successes uint64
	byKind           map[string]uint64
	latency          []uint64
}

// DefaultMetrics receives observations when Config.Metrics is nil.
var DefaultMetrics = NewMetrics()

func NewMetrics() *Metrics {
	return &Metrics{byKind: make(map[string]uint64), latency: make([]uint64, len(invocationLatencyBuckets)+1)}
}

func (m *Metrics) observe(duration time.Duration, err error) {
	if m == nil {
		return
	}
	kind := "success"
	if err != nil {
		kind = "error"
		var runtimeErr *Error
		if errors.As(err, &runtimeErr) && runtimeErr.Kind != "" {
			kind = runtimeErr.Kind
		}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.total++
	if err == nil {
		m.successes++
	}
	m.byKind[kind]++
	m.latency[bucketIndex(duration)]++
}

func bucketIndex(duration time.Duration) int {
	for i, limit := range invocationLatencyBuckets {
		if duration <= limit {
			return i
		}
	}
	return len(invocationLatencyBuckets)
}

// Snapshot returns total, successful, and error-kind counts.
func (m *Metrics) Snapshot() (uint64, uint64, map[string]uint64) {
	if m == nil {
		return 0, 0, nil
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	kinds := make(map[string]uint64, len(m.byKind))
	for kind, count := range m.byKind {
		kinds[kind] = count
	}
	return m.total, m.successes, kinds
}

// WritePrometheus writes stable agent invocation metrics.
func (m *Metrics) WritePrometheus(w io.Writer) {
	if m == nil {
		return
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	fmt.Fprintln(w, "# HELP archon_agent_invocations_total Total agent invocations.")
	fmt.Fprintln(w, "# TYPE archon_agent_invocations_total counter")
	fmt.Fprintf(w, "archon_agent_invocations_total %d\n", m.total)
	fmt.Fprintln(w, "# HELP archon_agent_invocation_outcomes_total Agent invocation outcomes by bounded kind.")
	fmt.Fprintln(w, "# TYPE archon_agent_invocation_outcomes_total counter")
	for kind, count := range m.byKind {
		fmt.Fprintf(w, "archon_agent_invocation_outcomes_total{kind=%q} %d\n", kind, count)
	}
	fmt.Fprintln(w, "# HELP archon_agent_invocation_duration_seconds Agent invocation duration distribution.")
	fmt.Fprintln(w, "# TYPE archon_agent_invocation_duration_seconds histogram")
	var cumulative uint64
	for i, limit := range invocationLatencyBuckets {
		cumulative += m.latency[i]
		fmt.Fprintf(w, "archon_agent_invocation_duration_seconds_bucket{le=%q} %d\n", formatSeconds(limit), cumulative)
	}
	cumulative += m.latency[len(invocationLatencyBuckets)]
	fmt.Fprintf(w, "archon_agent_invocation_duration_seconds_bucket{le=\"+Inf\"} %d\n", cumulative)
	fmt.Fprintf(w, "archon_agent_invocation_duration_seconds_count %d\n", cumulative)
}

func formatSeconds(duration time.Duration) string { return fmt.Sprintf("%g", duration.Seconds()) }
