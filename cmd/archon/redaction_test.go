package main

import (
	"reflect"
	"testing"
)

func TestRedactInvocationValue(t *testing.T) {
	input := map[string]any{
		"prompt": "do not persist this prompt",
		"nested": map[string]any{
			"api_token": "secret-token",
			"safe":      "keep me",
		},
		"request_body": map[string]any{"email": "user@example.com"},
		"signed":       "https://example.test/file?X-Amz-Signature=abc&X-Amz-Expires=60",
	}
	got := redactInvocationValue(input).(map[string]any)
	if got["prompt"] != "[REDACTED]" || got["request_body"] != "[REDACTED]" {
		t.Fatalf("sensitive fields were not redacted: %#v", got)
	}
	nested := got["nested"].(map[string]any)
	if nested["api_token"] != "[REDACTED]" || nested["safe"] != "keep me" {
		t.Fatalf("nested fields were not redacted correctly: %#v", nested)
	}
	if got["signed"] != "https://example.test/file?[REDACTED]" {
		t.Fatalf("signed URL = %v", got["signed"])
	}
}

func TestRedactInvocationPreservesScalars(t *testing.T) {
	input := []any{"safe", 42, true, nil}
	got := redactInvocationValue(input)
	if !reflect.DeepEqual(got, input) {
		t.Fatalf("safe scalars changed: %#v", got)
	}
}
