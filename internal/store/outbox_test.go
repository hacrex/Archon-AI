package store

import (
	"context"
	"errors"
	"testing"
	"time"
)

type fakeOutboxStore struct {
	event     *OutboxEvent
	published int64
	failures  int
}

func (f *fakeOutboxStore) ClaimOutboxEvent(context.Context) (*OutboxEvent, error) {
	if f.event == nil {
		return nil, ErrNoOutboxEvents
	}
	copy := *f.event
	return &copy, nil
}

func (f *fakeOutboxStore) MarkOutboxPublished(_ context.Context, id int64) error {
	f.published = id
	return nil
}

func (f *fakeOutboxStore) MarkOutboxFailed(_ context.Context, _ int64, _ error) error {
	f.failures++
	return nil
}

type fakeEventPublisher struct {
	failuresBeforeSuccess int
	calls                 int
}

func (f *fakeEventPublisher) Publish(context.Context, OutboxEvent) error {
	f.calls++
	if f.calls <= f.failuresBeforeSuccess {
		return errors.New("temporary publish failure")
	}
	return nil
}

func TestOutboxPublisherRetriesWithBoundedBackoff(t *testing.T) {
	store := &fakeOutboxStore{event: &OutboxEvent{ID: 42, Attempts: 1}}
	publisher := &fakeEventPublisher{failuresBeforeSuccess: 2}
	var delays []time.Duration
	worker := &OutboxPublisher{
		Store:       store,
		Publisher:   publisher,
		MaxAttempts: 3,
		BaseDelay:   10 * time.Millisecond,
		MaxDelay:    15 * time.Millisecond,
		Sleep: func(_ context.Context, delay time.Duration) error {
			delays = append(delays, delay)
			return nil
		},
	}

	processed, err := worker.PublishOne(context.Background())
	if err != nil || !processed {
		t.Fatalf("PublishOne() = %v, %v", processed, err)
	}
	if publisher.calls != 3 || store.published != 42 || store.failures != 2 {
		t.Fatalf("calls=%d published=%d failures=%d", publisher.calls, store.published, store.failures)
	}
	if len(delays) != 2 || delays[0] != 10*time.Millisecond || delays[1] != 15*time.Millisecond {
		t.Fatalf("retry delays = %v", delays)
	}
}

func TestOutboxPublisherStopsAfterMaximumAttempts(t *testing.T) {
	store := &fakeOutboxStore{event: &OutboxEvent{ID: 7, Attempts: 1}}
	publisher := &fakeEventPublisher{failuresBeforeSuccess: 10}
	worker := &OutboxPublisher{
		Store:       store,
		Publisher:   publisher,
		MaxAttempts: 2,
		Sleep:       func(context.Context, time.Duration) error { return nil },
	}

	processed, err := worker.PublishOne(context.Background())
	if !processed || err == nil {
		t.Fatalf("PublishOne() = %v, %v; want processed terminal error", processed, err)
	}
	if publisher.calls != 2 || store.failures != 2 || store.published != 0 {
		t.Fatalf("calls=%d failures=%d published=%d", publisher.calls, store.failures, store.published)
	}
}

func TestOutboxPublisherReturnsFalseForEmptyQueue(t *testing.T) {
	worker := &OutboxPublisher{Store: &fakeOutboxStore{}, Publisher: &fakeEventPublisher{}}
	processed, err := worker.PublishOne(context.Background())
	if err != nil || processed {
		t.Fatalf("PublishOne() = %v, %v; want false, nil", processed, err)
	}
}
