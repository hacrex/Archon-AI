// Package guardrails provides policy decisions and explicit human approvals.
package guardrails

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"sync"
	"time"
)

type Decision struct {
	Allowed bool
	Rule    string
	Reason  string
}
type Rule func(action, subject string) Decision

type Engine struct{ rules []Rule }

func NewEngine(rules ...Rule) *Engine { return &Engine{rules: append([]Rule(nil), rules...)} }
func (e *Engine) Check(action, subject string) Decision {
	if e == nil || action == "" || subject == "" {
		return Decision{Rule: "input", Reason: "action and subject are required"}
	}
	for _, rule := range e.rules {
		d := rule(action, subject)
		if !d.Allowed {
			return d
		}
	}
	return Decision{Allowed: true, Rule: "default-allow", Reason: "all guardrails passed"}
}

type Approval struct {
	ID, Action, Subject string
	ExpiresAt           time.Time
	Used                bool
}
type Approvals struct {
	mu    sync.Mutex
	items map[string]Approval
}

func NewApprovals() *Approvals { return &Approvals{items: make(map[string]Approval)} }
func (a *Approvals) Issue(action, subject string, ttl time.Duration) (Approval, error) {
	if a == nil || action == "" || subject == "" || ttl <= 0 {
		return Approval{}, errors.New("action, subject, and positive TTL are required")
	}
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return Approval{}, err
	}
	item := Approval{ID: hex.EncodeToString(raw), Action: action, Subject: subject, ExpiresAt: time.Now().UTC().Add(ttl)}
	a.mu.Lock()
	a.items[item.ID] = item
	a.mu.Unlock()
	return item, nil
}
func (a *Approvals) Consume(id, action, subject string, now time.Time) error {
	if a == nil || id == "" {
		return errors.New("approval is required")
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	item, ok := a.items[id]
	if !ok || item.Used {
		return errors.New("approval is invalid or already used")
	}
	if now.UTC().After(item.ExpiresAt) || item.Action != action || item.Subject != subject {
		return errors.New("approval does not authorize this action")
	}
	item.Used = true
	a.items[id] = item
	return nil
}
