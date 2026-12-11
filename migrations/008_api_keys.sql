-- Archon AI API keys, migration 008.
-- Only a SHA-256 hash is persisted; the plaintext key is returned once at creation.

CREATE TABLE api_keys (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        text NOT NULL,
    token_hash  text NOT NULL UNIQUE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    revoked_at  timestamptz,
    last_used_at timestamptz,
    CONSTRAINT api_keys_name_check CHECK (length(btrim(name)) BETWEEN 1 AND 100)
);

CREATE INDEX api_keys_user_idx ON api_keys (user_id, created_at DESC);
CREATE INDEX api_keys_active_idx ON api_keys (token_hash) WHERE revoked_at IS NULL;
