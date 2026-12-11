package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestCLICommandSetRegistersExpectedCommands(t *testing.T) {
	set := newCLICommandSet()
	for _, name := range []string{"version", "install", "bootstrap-user", "doctor", "dev", "dev down", "init", "db", "bucket", "deploy", "logs"} {
		if _, ok := set.commands[name]; !ok {
			t.Fatalf("command %q was not registered", name)
		}
	}
}

func TestCLIHelpIsGeneratedFromCommandRegistry(t *testing.T) {
	var output bytes.Buffer
	if code := newCLICommandSet().execute([]string{"help"}, &output, &output); code != 0 {
		t.Fatalf("help exit code = %d", code)
	}
	for _, text := range []string{"Usage:", "archon <command> [args]", "dev down", "deploy"} {
		if !strings.Contains(output.String(), text) {
			t.Fatalf("help output missing %q:\n%s", text, output.String())
		}
	}
}

func TestCLIUnknownCommandReturnsNonZeroAndUsage(t *testing.T) {
	var output bytes.Buffer
	if code := newCLICommandSet().execute([]string{"missing"}, &output, &output); code != 1 {
		t.Fatalf("unknown command exit code = %d, want 1", code)
	}
	if !strings.Contains(output.String(), `unknown command "missing"`) || !strings.Contains(output.String(), "Usage:") {
		t.Fatalf("unexpected unknown command output:\n%s", output.String())
	}
}

func TestCLIPlannedCommandReturnsDistinctExitCode(t *testing.T) {
	var output bytes.Buffer
	if code := newCLICommandSet().execute([]string{"db"}, &output, &output); code != 2 {
		t.Fatalf("planned command exit code = %d, want 2", code)
	}
	if !strings.Contains(output.String(), "archon db: db is not implemented yet") {
		t.Fatalf("unexpected planned command output: %s", output.String())
	}
}

func TestCLIOutputJSONFlagIsCentralized(t *testing.T) {
	args, format, err := parseCLIOutput([]string{"support-bot", "--output", "json"})
	if err != nil || format != "json" || len(args) != 1 || args[0] != "support-bot" {
		t.Fatalf("args=%v format=%q err=%v", args, format, err)
	}
	if _, _, err := parseCLIOutput([]string{"--output", "yaml"}); err == nil {
		t.Fatal("unsupported output format was accepted")
	}
}
