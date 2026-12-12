package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

func (r *Repository) AppendAuditEvent(ctx context.Context, event AuditEvent) error {
	if strings.TrimSpace(event.EventType) == "" {
		return errors.New("audit event type is required")
	}
	if event.Outcome != "success" && event.Outcome != "failure" {
		return errors.New("audit outcome must be success or failure")
	}
	metadata, err := json.Marshal(event.Metadata)
	if err != nil {
		return fmt.Errorf("marshal audit metadata: %w", err)
	}
	_, err = r.db.ExecContext(ctx, `INSERT INTO audit_events (organization_id, actor_user_id, event_type, resource_type, resource_id, outcome, metadata) VALUES (NULLIF($1, '')::uuid, NULLIF($2, '')::uuid, $3, NULLIF($4, ''), NULLIF($5, ''), $6, $7::jsonb)`, event.OrganizationID, event.ActorUserID, event.EventType, event.ResourceType, event.ResourceID, event.Outcome, metadata)
	if err != nil {
		return fmt.Errorf("append audit event: %w", err)
	}
	return nil
}
