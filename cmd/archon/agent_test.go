package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func withWorkingDirectory(t *testing.T, dir string) {
	t.Helper()
	old, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(dir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(old) })
}

func writeLocalAgent(t *testing.T, root, project, name string) string {
	t.Helper()
	source := filepath.Join(root, name)
	if err := os.MkdirAll(source, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "app.py"), []byte("def handle(req):\n    return {'answer': req.json['message']}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	manifest := "apiVersion: archon.dev/v1\nkind: AgentFunction\nmetadata:\n  name: " + name + "\n  project: " + project + "\nspec:\n  runtime: python3.12\n  entrypoint: app:handle\n  triggers:\n    - http: { path: /chat, auth: none }\n  isolation: trusted\n"
	path := filepath.Join(source, "agent.yaml")
	if err := os.WriteFile(path, []byte(manifest), 0o644); err != nil {
		t.Fatal(err)
	}
	return source
}

func TestAgentDeployInvokeAndLogs(t *testing.T) {
	root := t.TempDir()
	withWorkingDirectory(t, root)
	source := writeLocalAgent(t, root, "support-bot", "support-agent")
	if err := agentDeploy([]string{source, "--project", "support-bot"}); err != nil {
		t.Fatalf("agent deploy: %v", err)
	}
	if err := agentInvoke([]string{"support-agent", "--data", `{"message":"hello"}`, "--request-id", "req-1"}); err != nil {
		t.Fatalf("agent invoke: %v", err)
	}
	entries, err := os.ReadDir(filepath.Join(root, ".archon", "agents"))
	if err != nil || len(entries) != 2 {
		t.Fatalf("agent registry entries = %v, err=%v", entries, err)
	}
	logPath := filepath.Join(root, ".archon", "agents", "support-bot--support-agent.log")
	logs, err := readInvocationLog(logPath)
	if err != nil {
		t.Fatalf("read invocation log: %v", err)
	}
	if len(logs) != 1 || !logs[0].Success || logs[0].RequestID != "req-1" {
		t.Fatalf("invocation logs = %#v", logs)
	}
	if err := agentLogs([]string{"support-agent"}); err != nil {
		t.Fatalf("agent logs: %v", err)
	}
}

func TestAgentDeployRejectsProjectMismatch(t *testing.T) {
	root := t.TempDir()
	source := writeLocalAgent(t, root, "support-bot", "support-agent")
	if err := agentDeploy([]string{source, "--project", "other-project"}); err == nil || !strings.Contains(err.Error(), "does not match") {
		t.Fatalf("project mismatch error = %v", err)
	}
}

func TestAgentDeployRejectsUnknownManifestFields(t *testing.T) {
	root := t.TempDir()
	source := writeLocalAgent(t, root, "support-bot", "support-agent")
	path := filepath.Join(source, "agent.yaml")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	data = append(data, []byte("unknown: true\n")...)
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := agentDeploy([]string{source, "--project", "support-bot"}); err == nil || !strings.Contains(err.Error(), "field unknown") {
		t.Fatalf("unknown field error = %v", err)
	}
}
