package outbox

import (
	"strings"
	"testing"
)

func TestMetricsExposeBacklogAndPublishFailures(t *testing.T) {
	metrics := &Metrics{}
	metrics.setBacklog(3)
	metrics.observePublished()
	metrics.observeFailure()
	metrics.observeFailure()

	var output strings.Builder
	metrics.WritePrometheus(&output)
	for _, want := range []string{
		"archon_outbox_backlog 3",
		"archon_outbox_published_total 1",
		"archon_outbox_publish_failures_total 2",
	} {
		if !strings.Contains(output.String(), want) {
			t.Fatalf("metrics missing %q in:\n%s", want, output.String())
		}
	}
}
