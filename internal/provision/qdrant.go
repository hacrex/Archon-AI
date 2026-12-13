// Package provision contains data-plane provisioning adapters.
package provision

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/hacrex/Archon-AI/internal/api"
)

type Qdrant struct {
	BaseURL       string
	Client        *http.Client
	VectorSize    int
	Distance      string
	CollectionTTL time.Duration
	MaxAttempts   int
	BaseDelay     time.Duration
	MaxDelay      time.Duration
	metrics       *Metrics
}

type VectorPoint struct {
	ID      string         `json:"id"`
	Vector  []float64      `json:"vector"`
	Payload map[string]any `json:"payload,omitempty"`
}

type VectorHit struct {
	ID      string         `json:"id"`
	Score   float64        `json:"score"`
	Payload map[string]any `json:"payload"`
}

func NewQdrant(baseURL string) (*Qdrant, error) {
	baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	parsed, err := url.Parse(baseURL)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return nil, fmt.Errorf("invalid qdrant URL: %q", baseURL)
	}
	return &Qdrant{
		BaseURL:     baseURL,
		Client:      &http.Client{Timeout: 10 * time.Second},
		VectorSize:  384,
		Distance:    "Cosine",
		MaxAttempts: 3,
		BaseDelay:   100 * time.Millisecond,
		MaxDelay:    2 * time.Second,
		metrics:     newMetrics(),
	}, nil
}

// Metrics returns live health and query observations for this adapter.
func (q *Qdrant) Metrics() *Metrics { return q.metrics }

func (q *Qdrant) Ensure(ctx context.Context, instance *api.DatabaseInstance) error {
	if instance == nil {
		return errors.New("database instance is required")
	}
	if instance.Spec.Engine != "qdrant" {
		return fmt.Errorf("unsupported provisioning engine: %s", instance.Spec.Engine)
	}
	if err := q.Health(ctx); err != nil {
		return err
	}
	payload := map[string]any{
		"vectors": map[string]any{"size": q.VectorSize, "distance": q.Distance},
	}
	status, body, err := q.request(ctx, http.MethodPut, "/collections/"+url.PathEscape(collectionName(instance)), payload)
	if err != nil {
		return err
	}
	if status != http.StatusOK && status != http.StatusCreated {
		return fmt.Errorf("qdrant collection create returned %d: %s", status, trimBody(body))
	}
	return nil
}

func (q *Qdrant) Delete(ctx context.Context, instance *api.DatabaseInstance) error {
	if instance == nil {
		return errors.New("database instance is required")
	}
	status, body, err := q.request(ctx, http.MethodDelete, "/collections/"+url.PathEscape(collectionName(instance)), nil)
	if err != nil {
		return err
	}
	if status != http.StatusOK && status != http.StatusNotFound {
		return fmt.Errorf("qdrant collection delete returned %d: %s", status, trimBody(body))
	}
	return nil
}

func (q *Qdrant) Query(ctx context.Context, instance *api.DatabaseInstance, vector []float64, limit int) ([]VectorHit, error) {
	started := time.Now()
	queryFailed := func() { q.metrics.observeQuery(time.Since(started), true) }
	querySucceeded := func() { q.metrics.observeQuery(time.Since(started), false) }
	if err := validateInstance(instance); err != nil {
		queryFailed()
		return nil, err
	}
	if len(vector) == 0 {
		queryFailed()
		return nil, errors.New("query vector is required")
	}
	if limit <= 0 {
		queryFailed()
		return nil, errors.New("query limit must be positive")
	}
	payload := map[string]any{"vector": vector, "limit": limit, "with_payload": true}
	status, body, err := q.request(ctx, http.MethodPost, collectionPath(instance)+"/points/search", payload)
	if err != nil {
		queryFailed()
		return nil, err
	}
	if status != http.StatusOK {
		queryFailed()
		return nil, fmt.Errorf("qdrant query returned %d: %s", status, trimBody(body))
	}
	var response struct {
		Result []VectorHit `json:"result"`
	}
	if err := json.Unmarshal(body, &response); err != nil {
		queryFailed()
		return nil, fmt.Errorf("decode qdrant query response: %w", err)
	}
	querySucceeded()
	return response.Result, nil
}

func (q *Qdrant) Upsert(ctx context.Context, instance *api.DatabaseInstance, points []VectorPoint) error {
	if err := validateInstance(instance); err != nil {
		return err
	}
	if len(points) == 0 {
		return errors.New("at least one vector point is required")
	}
	status, body, err := q.request(ctx, http.MethodPut, collectionPath(instance)+"/points", map[string]any{"points": points})
	if err != nil {
		return err
	}
	if status != http.StatusOK {
		return fmt.Errorf("qdrant upsert returned %d: %s", status, trimBody(body))
	}
	return nil
}

func (q *Qdrant) DeletePoints(ctx context.Context, instance *api.DatabaseInstance, ids []string) error {
	if err := validateInstance(instance); err != nil {
		return err
	}
	if len(ids) == 0 {
		return errors.New("at least one vector point ID is required")
	}
	status, body, err := q.request(ctx, http.MethodPost, collectionPath(instance)+"/points/delete", map[string]any{"points": ids})
	if err != nil {
		return err
	}
	if status != http.StatusOK {
		return fmt.Errorf("qdrant point delete returned %d: %s", status, trimBody(body))
	}
	return nil
}

func (q *Qdrant) Health(ctx context.Context) error {
	started := time.Now()
	status, body, err := q.request(ctx, http.MethodGet, "/readyz", nil)
	if err != nil {
		q.metrics.observeHealth(time.Since(started), true)
		return fmt.Errorf("qdrant health check: %w", err)
	}
	if status != http.StatusOK {
		q.metrics.observeHealth(time.Since(started), true)
		return fmt.Errorf("qdrant is not ready: %s", trimBody(body))
	}
	q.metrics.observeHealth(time.Since(started), false)
	return nil
}

func collectionName(instance *api.DatabaseInstance) string {
	return "archon_" + instance.Metadata.Project + "_" + instance.Metadata.Name
}

func collectionPath(instance *api.DatabaseInstance) string {
	return "/collections/" + url.PathEscape(collectionName(instance))
}

func validateInstance(instance *api.DatabaseInstance) error {
	if instance == nil {
		return errors.New("database instance is required")
	}
	if instance.Spec.Engine != "qdrant" {
		return fmt.Errorf("unsupported provisioning engine: %s", instance.Spec.Engine)
	}
	return nil
}

func (q *Qdrant) request(ctx context.Context, method, path string, payload any) (int, []byte, error) {
	var encoded []byte
	if payload != nil {
		var err error
		encoded, err = json.Marshal(payload)
		if err != nil {
			return 0, nil, err
		}
	}
	attempts := q.MaxAttempts
	if attempts <= 0 {
		attempts = 1
	}
	for attempt := 1; attempt <= attempts; attempt++ {
		status, body, err := q.requestOnce(ctx, method, path, encoded, payload != nil)
		if err == nil && !retryableStatus(status) {
			return status, body, nil
		}
		if attempt == attempts {
			return status, body, err
		}
		if err != nil && ctx.Err() != nil {
			return 0, nil, ctx.Err()
		}
		if err := sleep(ctx, q.retryDelay(attempt)); err != nil {
			return 0, nil, err
		}
	}
	return 0, nil, errors.New("qdrant request attempts exhausted")
}

func (q *Qdrant) requestOnce(ctx context.Context, method, path string, encoded []byte, hasPayload bool) (int, []byte, error) {
	var body io.Reader
	if hasPayload {
		body = strings.NewReader(string(encoded))
	}
	req, err := http.NewRequestWithContext(ctx, method, q.BaseURL+path, body)
	if err != nil {
		return 0, nil, err
	}
	if hasPayload {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := q.Client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	return resp.StatusCode, data, err
}

func (q *Qdrant) retryDelay(attempt int) time.Duration {
	delay := q.BaseDelay
	if delay <= 0 {
		return 0
	}
	for i := 1; i < attempt; i++ {
		if q.MaxDelay > 0 && delay >= q.MaxDelay {
			return q.MaxDelay
		}
		delay *= 2
	}
	if q.MaxDelay > 0 && delay > q.MaxDelay {
		return q.MaxDelay
	}
	return delay
}

func retryableStatus(status int) bool {
	return status == http.StatusTooManyRequests || status >= http.StatusInternalServerError
}

func sleep(ctx context.Context, delay time.Duration) error {
	if delay <= 0 {
		return nil
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func trimBody(body []byte) string {
	value := strings.TrimSpace(string(body))
	if len(value) > 512 {
		return value[:512]
	}
	return value
}
