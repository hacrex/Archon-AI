package main

import (
	"net/url"
	"regexp"
	"strings"
)

var sensitiveText = regexp.MustCompile(`(?i)(bearer\s+|api[_-]?key\s*[=:]\s*|password\s*[=:]\s*|secret\s*[=:]\s*)[^\s,;]+`)

func redactInvocationValue(value any) any {
	switch typed := value.(type) {
	case map[string]any:
		redacted := make(map[string]any, len(typed))
		for key, item := range typed {
			if sensitiveField(key) {
				redacted[key] = "[REDACTED]"
			} else {
				redacted[key] = redactInvocationValue(item)
			}
		}
		return redacted
	case []any:
		redacted := make([]any, len(typed))
		for i, item := range typed {
			redacted[i] = redactInvocationValue(item)
		}
		return redacted
	case string:
		return redactString(typed)
	default:
		return value
	}
}

func sensitiveField(field string) bool {
	field = strings.ToLower(strings.NewReplacer("_", "", "-", "").Replace(field))
	for _, marker := range []string{"secret", "token", "password", "prompt", "authorization", "signedurl", "requestbody", "requestcontent", "privatekey"} {
		if strings.Contains(field, marker) {
			return true
		}
	}
	return field == "body" || field == "url"
}

func redactString(value string) string {
	if parsed, err := url.Parse(value); err == nil && parsed.IsAbs() && parsed.RawQuery != "" {
		query := parsed.Query()
		for key := range query {
			if sensitiveField(key) || strings.Contains(strings.ToLower(key), "sig") || strings.Contains(strings.ToLower(key), "expires") {
				parsed.RawQuery = "[REDACTED]"
				return parsed.String()
			}
		}
	}
	return sensitiveText.ReplaceAllString(value, "[REDACTED]")
}
