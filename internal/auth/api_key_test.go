package auth

import "testing"

func TestAPIKeyGeneration(t *testing.T) {
	first, firstHash, err := NewAPIKey()
	if err != nil {
		t.Fatal(err)
	}
	if err := ValidateAPIKey(first); err != nil {
		t.Fatal(err)
	}
	if firstHash != HashAPIKey(first) {
		t.Fatal("hash mismatch")
	}
	second, _, err := NewAPIKey()
	if err != nil {
		t.Fatal(err)
	}
	if first == second {
		t.Fatal("generated API keys must be unique")
	}
	if err := ValidateAPIKey("archon_sk_short"); err == nil {
		t.Fatal("short key accepted")
	}
}
