package egress

import (
	"context"
	"net/http"
	"testing"
)

func TestPolicyDefaultsToDeny(t *testing.T) {
	if err := New().Check("https://api.example.com/v1"); err == nil {
		t.Fatal("default policy allowed an outbound host")
	}
}

func TestPolicyAllowsExplicitHTTPSHost(t *testing.T) {
	if err := New("api.example.com").Check("https://api.example.com/v1"); err != nil {
		t.Fatal(err)
	}
	if err := New("api.example.com").Check("http://api.example.com/v1"); err == nil {
		t.Fatal("HTTP was allowed by default")
	}
	if err := New("api.example.com").Check("https://other.example.com/v1"); err == nil {
		t.Fatal("non-allowlisted host was allowed")
	}
}

func TestPolicyBlocksPrivateIP(t *testing.T) {
	for _, rawURL := range []string{"https://127.0.0.1:8443", "https://10.0.0.2", "https://[::1]"} {
		if err := New("127.0.0.1", "10.0.0.2", "::1").Check(rawURL); err == nil {
			t.Fatalf("private URL allowed: %s", rawURL)
		}
	}
}

func TestPolicyRoundTripperAndContext(t *testing.T) {
	policy := New("api.example.com")
	client := policy.Client()
	request, _ := http.NewRequest(http.MethodGet, "https://blocked.example.com", nil)
	if _, err := client.Do(request); err == nil {
		t.Fatal("round tripper allowed blocked host")
	}
	if err := policy.CheckContext(context.Background(), "https://api.example.com"); err != nil {
		t.Fatal(err)
	}
}
