package guardrails

import (
	"testing"
	"time"
)

func TestEngineDenyAndAllow(t *testing.T) {
	engine := NewEngine(func(action, _ string) Decision {
		if action == "delete" {
			return Decision{Rule: "destructive", Reason: "approval required"}
		}
		return Decision{Allowed: true}
	})
	if engine.Check("delete", "user").Allowed {
		t.Fatal("destructive action was allowed")
	}
	if !engine.Check("read", "user").Allowed {
		t.Fatal("safe action was denied")
	}
}

func TestApprovalIsScopedAndSingleUse(t *testing.T) {
	store := NewApprovals()
	item, err := store.Issue("delete", "project-1", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	if err := store.Consume(item.ID, "delete", "project-2", now); err == nil {
		t.Fatal("approval crossed subject boundary")
	}
	if err := store.Consume(item.ID, "delete", "project-1", now); err != nil {
		t.Fatal(err)
	}
	if err := store.Consume(item.ID, "delete", "project-1", now); err == nil {
		t.Fatal("approval was reusable")
	}
}
