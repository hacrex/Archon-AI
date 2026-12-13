// Package modelgateway defines a provider-neutral model invocation boundary.
package modelgateway

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"unicode/utf8"
)

type Request struct {
	Model     string
	Prompt    string
	MaxTokens int64
}

type Usage struct {
	PromptTokens     int64 `json:"promptTokens"`
	CompletionTokens int64 `json:"completionTokens"`
	TotalTokens      int64 `json:"totalTokens"`
}

type Response struct {
	Text  string
	Usage Usage
}

type Provider interface {
	Complete(context.Context, Request) (Response, error)
}

type Ledger struct {
	mu     sync.Mutex
	used   map[string]int64
	limits map[string]int64
}

func NewLedger() *Ledger {
	return &Ledger{used: make(map[string]int64), limits: make(map[string]int64)}
}

func (l *Ledger) SetLimit(subject string, limit int64) error {
	if l == nil || subject == "" || limit < 0 {
		return errors.New("invalid token limit")
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.limits[subject] = limit
	return nil
}

func (l *Ledger) Reserve(subject string, tokens int64) error {
	if l == nil || subject == "" || tokens < 0 {
		return errors.New("invalid token reservation")
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if limit, ok := l.limits[subject]; ok && l.used[subject]+tokens > limit {
		return fmt.Errorf("token quota exceeded for %q", subject)
	}
	l.used[subject] += tokens
	return nil
}

func (l *Ledger) Used(subject string) int64 { l.mu.Lock(); defer l.mu.Unlock(); return l.used[subject] }

// Gateway accounts prompt and completion usage against a subject before
// returning the provider response. It intentionally leaves retries and billing
// policy to the caller.
type Gateway struct {
	provider Provider
	ledger   *Ledger
}

func New(provider Provider, ledger *Ledger) (*Gateway, error) {
	if provider == nil || ledger == nil {
		return nil, errors.New("provider and ledger are required")
	}
	return &Gateway{provider: provider, ledger: ledger}, nil
}

func (g *Gateway) Complete(ctx context.Context, subject string, req Request) (Response, error) {
	if g == nil || subject == "" || req.Model == "" || req.Prompt == "" {
		return Response{}, errors.New("subject, model, and prompt are required")
	}
	if req.MaxTokens < 0 {
		return Response{}, errors.New("max tokens must not be negative")
	}
	promptTokens := EstimateTokens(req.Prompt)
	if req.MaxTokens > 0 && promptTokens > req.MaxTokens {
		return Response{}, errors.New("prompt exceeds max tokens")
	}
	if err := g.ledger.Reserve(subject, promptTokens); err != nil {
		return Response{}, err
	}
	resp, err := g.provider.Complete(ctx, req)
	if err != nil {
		return Response{}, err
	}
	if resp.Usage.PromptTokens == 0 {
		resp.Usage.PromptTokens = promptTokens
	}
	if resp.Usage.CompletionTokens == 0 {
		resp.Usage.CompletionTokens = EstimateTokens(resp.Text)
	}
	resp.Usage.TotalTokens = resp.Usage.PromptTokens + resp.Usage.CompletionTokens
	if resp.Usage.CompletionTokens > 0 {
		if err := g.ledger.Reserve(subject, resp.Usage.CompletionTokens); err != nil {
			return Response{}, err
		}
	}
	return resp, nil
}

// EstimateTokens is a conservative, dependency-free estimate, not a tokenizer.
func EstimateTokens(text string) int64 {
	if text == "" {
		return 0
	}
	return int64((utf8.RuneCountInString(text) + 3) / 4)
}
