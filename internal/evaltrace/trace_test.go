package evaltrace

import (
	"errors"
	"testing"
)

func TestRecorderSpanLifecycle(t *testing.T) {
	r := NewRecorder()
	id, err := r.Start("trace-1", "retrieve")
	if err != nil {
		t.Fatal(err)
	}
	if err := r.End(id, map[string]string{"source": "local"}, nil); err != nil {
		t.Fatal(err)
	}
	spans := r.Spans()
	if len(spans) != 1 || spans[0].End.IsZero() || spans[0].Attributes["source"] != "local" {
		t.Fatalf("spans = %+v", spans)
	}
}

func TestRunEvaluation(t *testing.T) {
	cases := []Case{{ID: "one", Input: "a", Expected: "A"}, {ID: "two", Input: "b", Expected: "B"}}
	results, summary, err := Run(cases, func(input string) (string, error) {
		if input == "b" {
			return "wrong", errors.New("provider failure")
		}
		return "A", nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 2 || summary.Passed != 1 || summary.Rate != 0.5 {
		t.Fatalf("results=%+v summary=%+v", results, summary)
	}
}
