package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/hacrex/Archon-AI/internal/auth"
)

func (r *Repository) CreateAPIKey(ctx context.Context, userID, name string) (auth.APIKey, string, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(name) == "" {
		return auth.APIKey{}, "", errors.New("user ID and key name are required")
	}
	plaintext, tokenHash, err := auth.NewAPIKey()
	if err != nil {
		return auth.APIKey{}, "", fmt.Errorf("generate API key: %w", err)
	}
	var key auth.APIKey
	err = r.db.QueryRowContext(ctx, `
		INSERT INTO api_keys (user_id, name, token_hash)
		SELECT $1::uuid, $2, $3 WHERE EXISTS (
			SELECT 1 FROM organization_memberships WHERE user_id = $1::uuid AND organization_id = $4::uuid)
		RETURNING id::text, user_id::text, name, created_at`, userID, name, tokenHash, r.organizationID).
		Scan(&key.ID, &key.UserID, &key.Name, &key.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return auth.APIKey{}, "", ErrForbidden
	}
	if err != nil {
		return auth.APIKey{}, "", fmt.Errorf("create API key: %w", err)
	}
	return key, plaintext, nil
}

func (r *Repository) ListAPIKeys(ctx context.Context, userID string) ([]auth.APIKey, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT id::text, user_id::text, name, created_at, revoked_at, last_used_at FROM api_keys WHERE user_id = $1::uuid ORDER BY created_at DESC`, userID)
	if err != nil {
		return nil, fmt.Errorf("list API keys: %w", err)
	}
	defer rows.Close()
	keys := []auth.APIKey{}
	for rows.Next() {
		var k auth.APIKey
		var revoked, used sql.NullTime
		if err := rows.Scan(&k.ID, &k.UserID, &k.Name, &k.CreatedAt, &revoked, &used); err != nil {
			return nil, err
		}
		if revoked.Valid {
			k.RevokedAt = &revoked.Time
		}
		if used.Valid {
			k.LastUsedAt = &used.Time
		}
		keys = append(keys, k)
	}
	return keys, rows.Err()
}

func (r *Repository) RevokeAPIKey(ctx context.Context, userID, id string) error {
	result, err := r.db.ExecContext(ctx, `UPDATE api_keys SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1::uuid AND user_id = $2::uuid`, id, userID)
	if err != nil {
		return fmt.Errorf("revoke API key: %w", err)
	}
	if count, _ := result.RowsAffected(); count == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *Repository) LookupAPIKey(ctx context.Context, token string) (auth.Principal, auth.APIKey, error) {
	if auth.ValidateAPIKey(token) != nil {
		return auth.Principal{}, auth.APIKey{}, auth.ErrInvalidCredentials
	}
	var p auth.Principal
	var k auth.APIKey
	var revoked, used sql.NullTime
	var status string
	err := r.db.QueryRowContext(ctx, `SELECT k.id::text, k.user_id::text, k.name, k.created_at, k.revoked_at, k.last_used_at, u.email, u.status, m.organization_id::text, m.role FROM api_keys k JOIN users u ON u.id = k.user_id JOIN organization_memberships m ON m.user_id = k.user_id WHERE k.token_hash = $1 AND m.organization_id = $2::uuid`, auth.HashAPIKey(token), r.organizationID).Scan(&k.ID, &k.UserID, &k.Name, &k.CreatedAt, &revoked, &used, &p.Email, &status, &p.Organization, &p.Role)
	if errors.Is(err, sql.ErrNoRows) || status != "active" || revoked.Valid {
		return auth.Principal{}, auth.APIKey{}, auth.ErrInvalidCredentials
	}
	if err != nil {
		return auth.Principal{}, auth.APIKey{}, fmt.Errorf("lookup API key: %w", err)
	}
	if used.Valid {
		k.LastUsedAt = &used.Time
	}
	_, err = r.db.ExecContext(ctx, `UPDATE api_keys SET last_used_at = now() WHERE id = $1::uuid`, k.ID)
	if err != nil {
		return auth.Principal{}, auth.APIKey{}, err
	}
	p.UserID = k.UserID
	return p, k, nil
}
