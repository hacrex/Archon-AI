// Package evaltrace provides local tracing and evaluation contracts.
package evaltrace

import (
	"errors"
	"fmt"
	"sync"
	"time"
)

type Span struct {
	TraceID, SpanID, Name string
	Start, End            time.Time
	Attributes            map[string]string
	Error                 string
}
type Recorder struct {
	mu    sync.Mutex
	spans []Span
	next  uint64
}

func NewRecorder() *Recorder { return &Recorder{} }
func (r *Recorder) Start(traceID, name string) (string, error) {
	if r == nil || traceID == "" || name == "" {
		return "", errors.New("trace ID and span name are required")
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.next++
	id := fmt.Sprintf("span-%d", r.next)
	r.spans = append(r.spans, Span{TraceID: traceID, SpanID: id, Name: name, Start: time.Now().UTC(), Attributes: map[string]string{}})
	return id, nil
}
func (r *Recorder) End(spanID string, attrs map[string]string, spanErr error) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.spans {
		if r.spans[i].SpanID == spanID {
			r.spans[i].End = time.Now().UTC()
			for k, v := range attrs {
				r.spans[i].Attributes[k] = v
			}
			if spanErr != nil {
				r.spans[i].Error = spanErr.Error()
			}
			return nil
		}
	}
	return errors.New("span not found")
}
func (r *Recorder) Spans() []Span {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]Span, len(r.spans))
	copy(out, r.spans)
	return out
}

type Case struct{ ID, Input, Expected string }
type Result struct {
	CaseID string
	Passed bool
	Actual string
	Error  string
}
type Summary struct {
	Total, Passed int
	Rate          float64
}
type Evaluator func(string) (string, error)

func Run(cases []Case, evaluate Evaluator) ([]Result, Summary, error) {
	if evaluate == nil {
		return nil, Summary{}, errors.New("evaluator is required")
	}
	results := make([]Result, 0, len(cases))
	for _, c := range cases {
		if c.ID == "" {
			return nil, Summary{}, errors.New("evaluation case ID is required")
		}
		actual, err := evaluate(c.Input)
		res := Result{CaseID: c.ID, Actual: actual}
		if err != nil {
			res.Error = err.Error()
		} else {
			res.Passed = actual == c.Expected
		}
		results = append(results, res)
	}
	summary := Summary{Total: len(results)}
	for _, r := range results {
		if r.Passed {
			summary.Passed++
		}
	}
	if summary.Total > 0 {
		summary.Rate = float64(summary.Passed) / float64(summary.Total)
	}
	return results, summary, nil
}
