-- Archon AI audit trail, migration 009.
-- Metadata must contain operational context only; request bodies and credentials are excluded.

CREATE TABLE audit_events (
    id              bigserial PRIMARY KEY,
    organization_id uuid REFERENCES organizations(id) ON DELETE SET NULL,
    actor_user_id   uuid REFERENCES users(id) ON DELETE SET NULL,
    event_type      text NOT NULL,
    resource_type   text,
    resource_id     text,
    outcome         text NOT NULL CHECK (outcome IN ('success', 'failure')),
    metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_events_org_created_idx ON audit_events (organization_id, created_at DESC);
CREATE INDEX audit_events_actor_created_idx ON audit_events (actor_user_id, created_at DESC);
CREATE INDEX audit_events_type_created_idx ON audit_events (event_type, created_at DESC);
