package modelgateway

import (
	"context"
	"testing"
)

type fakeProvider struct{}

func (fakeProvider) Complete(_ context.Context, req Request) (Response, error) {
	return Response{Text: "answer", Usage: Usage{PromptTokens: 2, CompletionTokens: 3}}, nil
}

func TestGatewayAccountsProviderUsage(t *testing.T) {
	ledger := NewLedger()
	if err := ledger.SetLimit("project-1", 10); err != nil {
		t.Fatal(err)
	}
	gateway, err := New(fakeProvider{}, ledger)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := gateway.Complete(context.Background(), "project-1", Request{Model: "local", Prompt: "hello"})
	if err != nil {
		t.Fatal(err)
	}
	if resp.Usage.TotalTokens != 5 || ledger.Used("project-1") != 5 {
		t.Fatalf("usage = %+v, used = %d", resp.Usage, ledger.Used("project-1"))
	}
}

func TestGatewayRejectsQuotaAndInvalidRequests(t *testing.T) {
	ledger := NewLedger()
	_ = ledger.SetLimit("project-1", 1)
	gateway, _ := New(fakeProvider{}, ledger)
	if _, err := gateway.Complete(context.Background(), "project-1", Request{Model: "local", Prompt: "a longer prompt"}); err == nil {
		t.Fatal("quota was not enforced")
	}
	if _, err := gateway.Complete(context.Background(), "project-1", Request{Model: "", Prompt: "hello"}); err == nil {
		t.Fatal("invalid request was accepted")
	}
}

func TestEstimateTokensIsDeterministic(t *testing.T) {
	if EstimateTokens("abcd") != 1 || EstimateTokens("abcde") != 2 {
		t.Fatalf("unexpected estimate")
	}
}
