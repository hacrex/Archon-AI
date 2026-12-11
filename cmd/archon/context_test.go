package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestContextSetGetAndList(t *testing.T) {
	root := t.TempDir()
	withWorkingDirectory(t, root)
	if err := contextSet([]string{"local", "--api-url", "http://127.0.0.1:8080", "--token", "secret"}); err != nil {
		t.Fatalf("context set: %v", err)
	}
	store, err := loadContextStore()
	if err != nil || store.Current != "local" || store.Items["local"].APIURL == "" {
		t.Fatalf("context store = %#v, err=%v", store, err)
	}
	info, err := os.Stat(filepath.Join(root, ".archon", "contexts.json"))
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("context file mode=%v err=%v", info.Mode().Perm(), err)
	}
	if err := contextGet([]string{"local"}); err != nil {
		t.Fatalf("context get: %v", err)
	}
	if err := contextList(nil); err != nil {
		t.Fatalf("context list: %v", err)
	}
}

func TestCLIContextParser(t *testing.T) {
	args, name, err := parseCLIContext([]string{"resource", "--context", "local"})
	if err != nil || name != "local" || len(args) != 1 || args[0] != "resource" {
		t.Fatalf("args=%v name=%q err=%v", args, name, err)
	}
}

func TestCompletionSupportsKnownShells(t *testing.T) {
	for _, shell := range []string{"bash", "zsh", "fish"} {
		if err := completion([]string{shell}); err != nil {
			t.Fatalf("completion %s: %v", shell, err)
		}
	}
	if err := completion([]string{"powershell"}); err == nil || !strings.Contains(err.Error(), "unsupported shell") {
		t.Fatalf("unsupported shell error = %v", err)
	}
}
