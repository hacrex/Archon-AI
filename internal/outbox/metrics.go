package outbox

import (
	"fmt"
	"io"
	"sync"
)

// Metrics records delivery health for one outbox publisher.
type Metrics struct {
	mu        sync.RWMutex
	backlog   uint64
	published uint64
	failures  uint64
}

func (m *Metrics) setBacklog(value uint64) {
	if m == nil {
		return
	}
	m.mu.Lock()
	m.backlog = value
	m.mu.Unlock()
}

func (m *Metrics) observePublished() {
	if m == nil {
		return
	}
	m.mu.Lock()
	m.published++
	m.mu.Unlock()
}

func (m *Metrics) observeFailure() {
	if m == nil {
		return
	}
	m.mu.Lock()
	m.failures++
	m.mu.Unlock()
}

// Snapshot returns the current delivery counters and backlog gauge.
func (m *Metrics) Snapshot() (backlog, published, failures uint64) {
	if m == nil {
		return
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.backlog, m.published, m.failures
}

// WritePrometheus writes stable, dependency-free Prometheus text metrics.
func (m *Metrics) WritePrometheus(w io.Writer) {
	backlog, published, failures := m.Snapshot()
	fmt.Fprintln(w, "# HELP archon_outbox_backlog Number of due unpublished outbox events.")
	fmt.Fprintln(w, "# TYPE archon_outbox_backlog gauge")
	fmt.Fprintf(w, "archon_outbox_backlog %d\n", backlog)
	fmt.Fprintln(w, "# HELP archon_outbox_published_total Number of successfully published outbox events.")
	fmt.Fprintln(w, "# TYPE archon_outbox_published_total counter")
	fmt.Fprintf(w, "archon_outbox_published_total %d\n", published)
	fmt.Fprintln(w, "# HELP archon_outbox_publish_failures_total Number of failed outbox publish attempts.")
	fmt.Fprintln(w, "# TYPE archon_outbox_publish_failures_total counter")
	fmt.Fprintf(w, "archon_outbox_publish_failures_total %d\n", failures)
}
