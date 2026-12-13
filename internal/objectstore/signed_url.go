// Package objectstore contains storage contracts that do not depend on a
// particular S3-compatible implementation.
package objectstore

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	DefaultTTL = 15 * time.Minute
	MaxTTL     = 24 * time.Hour
)

var bucketPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$`)

// Signer creates and verifies short-lived object URLs. The secret must be
// supplied by a secret manager or process environment and is never serialized.
type Signer struct {
	baseURL string
	secret  []byte
	maxTTL  time.Duration
}

func NewSigner(baseURL string, secret []byte, maxTTL time.Duration) (*Signer, error) {
	parsed, err := url.Parse(strings.TrimRight(strings.TrimSpace(baseURL), "/"))
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return nil, errors.New("object storage base URL must include scheme and host")
	}
	if len(secret) < 32 {
		return nil, errors.New("object storage signing secret must be at least 32 bytes")
	}
	if maxTTL <= 0 || maxTTL > MaxTTL {
		maxTTL = MaxTTL
	}
	return &Signer{baseURL: strings.TrimRight(parsed.String(), "/"), secret: append([]byte(nil), secret...), maxTTL: maxTTL}, nil
}

// Sign returns a URL bound to method, bucket, key, and expiration time.
func (s *Signer) Sign(method, bucket, key string, ttl time.Duration) (string, error) {
	if s == nil {
		return "", errors.New("object storage signer is required")
	}
	method = strings.ToUpper(strings.TrimSpace(method))
	if method != "GET" && method != "PUT" {
		return "", fmt.Errorf("unsupported signed URL method %q", method)
	}
	if err := validateObjectPath(bucket, key); err != nil {
		return "", err
	}
	if ttl <= 0 {
		ttl = DefaultTTL
	}
	if ttl > s.maxTTL {
		return "", fmt.Errorf("signed URL TTL exceeds maximum of %s", s.maxTTL)
	}
	expires := time.Now().UTC().Add(ttl).Unix()
	path := objectPath(bucket, key)
	values := url.Values{}
	values.Set("expires", fmt.Sprintf("%d", expires))
	values.Set("method", method)
	values.Set("signature", hex.EncodeToString(s.signature(method, path, expires)))
	return s.baseURL + path + "?" + values.Encode(), nil
}

// Verify checks a URL's signature, method binding, and expiration.
func (s *Signer) Verify(method, rawURL string, now time.Time) error {
	if s == nil {
		return errors.New("object storage signer is required")
	}
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return errors.New("invalid signed URL")
	}
	base, err := url.Parse(s.baseURL)
	if err != nil || parsed.Scheme != base.Scheme || parsed.Host != base.Host {
		return errors.New("signed URL host does not match signer")
	}
	method = strings.ToUpper(strings.TrimSpace(method))
	if parsed.Query().Get("method") != method {
		return errors.New("signed URL method mismatch")
	}
	expires, err := strconv.ParseInt(parsed.Query().Get("expires"), 10, 64)
	if err != nil || now.UTC().Unix() >= expires {
		return errors.New("signed URL is expired or invalid")
	}
	expected := s.signature(method, parsed.EscapedPath(), expires)
	provided, err := hex.DecodeString(parsed.Query().Get("signature"))
	if err != nil || len(provided) != sha256.Size || subtle.ConstantTimeCompare(provided, expected) != 1 {
		return errors.New("signed URL signature is invalid")
	}
	return nil
}

func (s *Signer) signature(method, path string, expires int64) []byte {
	mac := hmac.New(sha256.New, s.secret)
	_, _ = fmt.Fprintf(mac, "%s\n%s\n%d", method, path, expires)
	return mac.Sum(nil)
}

func objectPath(bucket, key string) string {
	parts := strings.Split(key, "/")
	for i := range parts {
		parts[i] = url.PathEscape(parts[i])
	}
	return "/objects/" + url.PathEscape(bucket) + "/" + strings.Join(parts, "/")
}

func validateObjectPath(bucket, key string) error {
	if !bucketPattern.MatchString(bucket) {
		return errors.New("bucket must be a valid lowercase object-storage name")
	}
	if key == "" || strings.ContainsAny(key, "\\\x00") || strings.HasPrefix(key, "/") {
		return errors.New("object key is invalid")
	}
	for _, part := range strings.Split(key, "/") {
		if part == "" || part == "." || part == ".." {
			return errors.New("object key contains an invalid path segment")
		}
	}
	return nil
}
