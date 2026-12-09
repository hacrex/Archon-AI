package api

import (
	"strings"
	"testing"
)

func TestProjectNormalizeAndValidate(t *testing.T) {
	project := Project{
		Metadata: Metadata{Name: "support-bot"},
		Spec:     ProjectSpec{DisplayName: "Support Bot"},
	}
	project.Normalize()
	if err := project.Validate(); err != nil {
		t.Fatalf("expected valid project, got %v", err)
	}
	if project.APIVersion != APIVersion || project.Kind != "Project" {
		t.Fatalf("normalization did not set envelope: %#v", project)
	}
	if project.Spec.Environment != "dev" || project.Spec.Region != "local" {
		t.Fatalf("normalization did not set defaults: %#v", project.Spec)
	}
	if project.Metadata.Generation != 1 {
		t.Fatalf("expected generation 1, got %d", project.Metadata.Generation)
	}
}

func TestDatabaseInstanceValidation(t *testing.T) {
	instance := DatabaseInstance{
		Metadata: Metadata{Name: "docs-index", Project: "support-bot"},
		Spec:     DatabaseSpec{Engine: "qdrant", Plan: "standard-2", Storage: StorageSpec{Size: "20Gi"}},
	}
	instance.Normalize()
	if err := instance.Validate(); err != nil {
		t.Fatalf("expected valid database instance, got %v", err)
	}
	if instance.Spec.Replicas != 1 || instance.Spec.Shards != 1 || instance.Spec.Network.Exposure != "private" {
		t.Fatalf("unexpected defaults: %#v", instance.Spec)
	}
}

func TestValidationReportsFields(t *testing.T) {
	project := Project{APIVersion: APIVersion, Kind: "Project", Metadata: Metadata{Name: "Bad Name"}, Spec: ProjectSpec{Environment: "qa", Region: ""}}
	err := project.Validate()
	if err == nil {
		t.Fatal("expected validation error")
	}
	message := err.Error()
	for _, field := range []string{"metadata.name", "spec.displayName", "spec.environment", "spec.region"} {
		if !strings.Contains(message, field) {
			t.Errorf("error %q does not mention %s", message, field)
		}
	}
}

func TestDecodeStrictRejectsUnknownFieldsAndTrailingData(t *testing.T) {
	var project Project
	if err := DecodeStrict([]byte(`{"apiVersion":"archon.dev/v1","kind":"Project","metadata":{"name":"demo"},"spec":{"displayName":"Demo","unknown":true}}`), &project); err == nil {
		t.Fatal("expected unknown field error")
	}
	if err := DecodeStrict([]byte(`{"apiVersion":"archon.dev/v1","kind":"Project","metadata":{"name":"demo"},"spec":{"displayName":"Demo"}} {}`), &project); err == nil {
		t.Fatal("expected trailing data error")
	}
}

func TestAgentFunctionSpecValidation(t *testing.T) {
	spec := AgentFunctionSpec{
		Runtime:    "python3.12",
		Entrypoint: "app:handle",
		Source:     &AgentSource{Git: "https://git.example.com/org/support-agent", Ref: "main"},
		Triggers: []AgentTrigger{
			{HTTP: &HTTPTrigger{Path: "/chat", Auth: "project-key"}},
			{Event: &EventTrigger{Subject: "storage.support-docs.created"}},
		},
		Resources: AgentResources{CPU: "1", Memory: "1Gi", Timeout: "300s", Concurrency: 10},
		Isolation: "sandbox",
		Bindings: AgentBindings{
			Vector:  []VectorBinding{{Instance: "docs-index", Access: "read-write"}},
			Storage: []StorageBinding{{Bucket: "support-docs", Access: "read"}},
			Models:  []ModelBinding{{Alias: "chat-llm"}},
			Tools:   []ToolBinding{{Name: "crm-lookup", Approval: "required"}},
		},
		Secrets: []string{"CRM_API_TOKEN"},
		Egress:  &AgentEgress{Allow: []string{"api.crm.example.com"}},
	}
	if err := spec.Validate(); err != nil {
		t.Fatalf("expected valid agent manifest, got %v", err)
	}
}

func TestAgentFunctionSpecValidationReportsSemanticFields(t *testing.T) {
	spec := AgentFunctionSpec{
		Runtime:    "node20",
		Entrypoint: "not-an-entrypoint",
		Triggers:   []AgentTrigger{{HTTP: &HTTPTrigger{Path: "chat", Auth: "admin"}}},
		Resources:  AgentResources{CPU: "fast", Timeout: "0s", Concurrency: -1, GPU: -1},
		Isolation:  "unknown",
		Bindings: AgentBindings{
			Vector: []VectorBinding{{Instance: "", Access: "write"}},
			Models: []ModelBinding{{Alias: ""}},
			Tools:  []ToolBinding{{Name: "", Approval: "manual"}},
		},
		Secrets: []string{"bad-secret"},
	}
	err := spec.Validate()
	if err == nil {
		t.Fatal("expected semantic validation errors")
	}
	message := err.Error()
	for _, field := range []string{
		"spec.runtime", "spec.entrypoint", "spec.triggers[0].http.path", "spec.resources.cpu",
		"spec.resources.timeout", "spec.resources.concurrency", "spec.resources.gpu", "spec.isolation",
		"spec.bindings.vector[0]", "spec.bindings.vector[0].access", "spec.bindings.models[0].alias",
		"spec.bindings.tools[0].name", "spec.bindings.tools[0].approval", "spec.secrets[0]",
	} {
		if !strings.Contains(message, field) {
			t.Errorf("error %q does not mention %s", message, field)
		}
	}
}
