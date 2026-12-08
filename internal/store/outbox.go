package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

var ErrNoOutboxEvents = errors.New("no unpublished outbox events")

type OutboxEvent struct {
	ID            int64
	AggregateType string
	AggregateID   string
	EventType     string
	Payload       json.RawMessage
	CreatedAt     time.Time
	Attempts      int
}

type OutboxEventStore interface {
	ClaimOutboxEvent(context.Context) (*OutboxEvent, error)
	MarkOutboxPublished(context.Context, int64) error
	MarkOutboxFailed(context.Context, int64, error) error
}

type EventPublisher interface {
	Publish(context.Context, OutboxEvent) error
}

type OutboxPublisher struct {
	Store       OutboxEventStore
	Publisher   EventPublisher
	MaxAttempts int
	BaseDelay   time.Duration
	MaxDelay    time.Duration
	Sleep       func(context.Context, time.Duration) error
}

func (p *OutboxPublisher) PublishOne(ctx context.Context) (bool, error) {
	if p == nil || p.Store == nil || p.Publisher == nil {
		return false, errors.New("outbox store and publisher are required")
	}
	maxAttempts := p.MaxAttempts
	if maxAttempts < 1 {
		maxAttempts = 3
	}
	baseDelay := p.BaseDelay
	if baseDelay <= 0 {
		baseDelay = 100 * time.Millisecond
	}
	maxDelay := p.MaxDelay
	if maxDelay <= 0 {
		maxDelay = 5 * time.Second
	}
	sleep := p.Sleep
	if sleep == nil {
		sleep = sleepWithContext
	}

	event, err := p.Store.ClaimOutboxEvent(ctx)
	if err != nil {
		if errors.Is(err, ErrNoOutboxEvents) {
			return false, nil
		}
		return false, err
	}
	attempt := event.Attempts
	if attempt < 1 {
		attempt = 1
	}
	for {
		if err := p.Publisher.Publish(ctx, *event); err == nil {
			if err := p.Store.MarkOutboxPublished(ctx, event.ID); err != nil {
				return true, fmt.Errorf("mark outbox event %d published: %w", event.ID, err)
			}
			return true, nil
		} else {
			_ = p.Store.MarkOutboxFailed(ctx, event.ID, err)
			if attempt >= maxAttempts {
				return true, fmt.Errorf("publish outbox event %d after %d attempts: %w", event.ID, attempt, err)
			}
			if err := sleep(ctx, retryDelay(baseDelay, maxDelay, attempt)); err != nil {
				return true, err
			}
			attempt++
		}
	}
}

func retryDelay(base, maximum time.Duration, attempt int) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	delay := base
	for i := 1; i < attempt && delay < maximum; i++ {
		delay *= 2
	}
	if delay > maximum {
		return maximum
	}
	return delay
}

func sleepWithContext(ctx context.Context, delay time.Duration) error {
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func (r *Repository) ClaimOutboxEvent(ctx context.Context) (*OutboxEvent, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("begin outbox claim: %w", err)
	}
	defer tx.Rollback()

	var event OutboxEvent
	var payload []byte
	row := tx.QueryRowContext(ctx, `
		SELECT id, aggregate_type, aggregate_id::text, event_type, payload, created_at, attempts
		FROM outbox_events
		WHERE published_at IS NULL
		ORDER BY id
		LIMIT 1
		FOR UPDATE SKIP LOCKED`)
	if err := row.Scan(&event.ID, &event.AggregateType, &event.AggregateID, &event.EventType, &payload, &event.CreatedAt, &event.Attempts); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNoOutboxEvents
		}
		return nil, fmt.Errorf("claim outbox event: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE outbox_events SET attempts = attempts + 1 WHERE id = $1`, event.ID); err != nil {
		return nil, fmt.Errorf("increment outbox attempts: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit outbox claim: %w", err)
	}
	event.Attempts++
	event.Payload = append(json.RawMessage(nil), payload...)
	return &event, nil
}

func (r *Repository) MarkOutboxPublished(ctx context.Context, id int64) error {
	result, err := r.db.ExecContext(ctx, `UPDATE outbox_events SET published_at = now(), last_error = NULL WHERE id = $1 AND published_at IS NULL`, id)
	if err != nil {
		return fmt.Errorf("mark outbox event published: %w", err)
	}
	if count, _ := result.RowsAffected(); count == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *Repository) MarkOutboxFailed(ctx context.Context, id int64, publishErr error) error {
	message := "publish failed"
	if publishErr != nil {
		message = publishErr.Error()
	}
	if _, err := r.db.ExecContext(ctx, `UPDATE outbox_events SET last_error = $2 WHERE id = $1 AND published_at IS NULL`, id, message); err != nil {
		return fmt.Errorf("record outbox failure: %w", err)
	}
	return nil
}
