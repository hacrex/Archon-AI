package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestInitProjectScaffoldsLocalAgent(t *testing.T) {
	target := filepath.Join(t.TempDir(), "starter")
	if err := initProject([]string{"--name", "Support_Bot", target}); err != nil {
		t.Fatalf("init project: %v", err)
	}
	for _, name := range []string{"project.yaml", "agent.yaml", "app.py", "README.md", ".gitignore"} {
		if _, err := os.Stat(filepath.Join(target, name)); err != nil {
			t.Fatalf("scaffold file %s: %v", name, err)
		}
	}
	project, err := os.ReadFile(filepath.Join(target, "project.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(project), "name: support-bot") {
		t.Fatalf("project manifest did not normalize name:\n%s", project)
	}
	agent, err := os.ReadFile(filepath.Join(target, "agent.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(agent), "isolation: trusted") || !strings.Contains(string(agent), "entrypoint: app:handle") {
		t.Fatalf("agent manifest missing trusted local defaults:\n%s", agent)
	}
}

func TestInitProjectRefusesOverwriteUnlessForced(t *testing.T) {
	target := filepath.Join(t.TempDir(), "starter")
	if err := initProject([]string{target}); err != nil {
		t.Fatal(err)
	}
	if err := initProject([]string{target}); err == nil || !strings.Contains(err.Error(), "refusing to overwrite") {
		t.Fatalf("second init error = %v", err)
	}
	if err := initProject([]string{"--force", target}); err != nil {
		t.Fatalf("forced init: %v", err)
	}
}

func TestNormalizeInitNameRejectsInvalidNames(t *testing.T) {
	for _, name := range []string{"", "Support Bot", "-bad", "bad/dir"} {
		if _, err := normalizeInitName(name); err == nil {
			t.Fatalf("normalize accepted invalid name %q", name)
		}
	}
}
