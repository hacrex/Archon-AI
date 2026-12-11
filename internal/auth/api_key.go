package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"time"
)

const APIKeyPrefix = "archon_sk_"

type APIKey struct {
	ID         string
	UserID     string
	Name       string
	CreatedAt  time.Time
	RevokedAt  *time.Time
	LastUsedAt *time.Time
}

func NewAPIKey() (plaintext, hash string, err error) {
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", "", err
	}
	plaintext = APIKeyPrefix + hex.EncodeToString(raw[:])
	return plaintext, HashAPIKey(plaintext), nil
}

func HashAPIKey(key string) string {
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:])
}

func ValidateAPIKey(key string) error {
	if !strings.HasPrefix(key, APIKeyPrefix) || len(key) != len(APIKeyPrefix)+64 {
		return errors.New("invalid API key")
	}
	if _, err := hex.DecodeString(strings.TrimPrefix(key, APIKeyPrefix)); err != nil {
		return errors.New("invalid API key")
	}
	return nil
}
