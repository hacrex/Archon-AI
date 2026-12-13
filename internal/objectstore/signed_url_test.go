package objectstore

import (
	"strings"
	"testing"
	"time"
)

func TestSignedURLRoundTripAndMethodBinding(t *testing.T) {
	signer, err := NewSigner("https://objects.example.test", []byte(strings.Repeat("s", 32)), time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Unix(1_700_000_000, 0).UTC()
	signed, err := signer.Sign("GET", "support-docs", "manuals/intro.pdf", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(signed, "ssss") || !strings.Contains(signed, "signature=") {
		t.Fatalf("signed URL leaked secret or signature is missing: %s", signed)
	}
	if err := signer.Verify("GET", signed, now); err != nil {
		t.Fatalf("verify signed URL: %v", err)
	}
	if err := signer.Verify("PUT", signed, now); err == nil {
		t.Fatal("signed URL was accepted for a different method")
	}
}

func TestSignedURLRejectsExpiredAndUnsafeInputs(t *testing.T) {
	signer, err := NewSigner("https://objects.example.test", []byte(strings.Repeat("s", 32)), time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := signer.Sign("GET", "support-docs", "../secret", time.Minute); err == nil {
		t.Fatal("path traversal key was accepted")
	}
	if _, err := signer.Sign("DELETE", "support-docs", "file.txt", time.Minute); err == nil {
		t.Fatal("unsupported method was accepted")
	}
	signed, err := signer.Sign("GET", "support-docs", "file.txt", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if err := signer.Verify("GET", signed, time.Now().Add(2*time.Minute)); err == nil {
		t.Fatal("expired URL was accepted")
	}
	if _, err := signer.Sign("GET", "support-docs", "file.txt", 2*time.Hour); err == nil {
		t.Fatal("overlong URL TTL was accepted")
	}
}

func TestNewSignerRequiresStrongSecret(t *testing.T) {
	if _, err := NewSigner("https://objects.example.test", []byte("short"), time.Hour); err == nil {
		t.Fatal("weak signing secret was accepted")
	}
}
