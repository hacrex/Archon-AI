// Package agent runs trusted local AgentFunction subprocesses.
//
// This package is intentionally not a security sandbox. It executes developer-
// supplied Python code with the same host privileges as the Archon process.
package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const TrustedExecutionWarning = "WARNING: this agent runs as trusted local developer code, not in a security sandbox. Do not run untrusted source."

const pythonBootstrap = `import asyncio
import importlib
import json
import sys


def main():
    entrypoint = sys.argv[1]
    module_name, function_name = entrypoint.split(":", 1)
    handler = getattr(importlib.import_module(module_name), function_name)
    value = json.load(sys.stdin)

    class Request:
        def __init__(self, payload):
            self.json = payload
            self.request_id = __import__("os").environ.get("ARCHON_REQUEST_ID", "")
            try:
                from archon import request_context
                self.context = request_context()
            except ImportError:
                self.context = None

    result = handler(Request(value))
    if hasattr(result, "__await__"):
        result = asyncio.run(result)
    if hasattr(result, "__aiter__"):
        async def collect(stream):
            return [item async for item in stream]
        result = asyncio.run(collect(result))
    json.dump(result, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
`

// Request is the JSON payload delivered to an agent handler's req.json.
type Request struct {
	Payload   any
	RequestID string
}

// Result is a successful structured agent response.
type Result struct {
	Payload   any
	Stdout    string
	Stderr    string
	RequestID string
	Warning   string
}

// Error reports a failed subprocess invocation while preserving captured output.
type Error struct {
	Kind   string
	Detail string
	Stderr string
	Cause  error
}

func (e *Error) Error() string {
	message := e.Kind + ": " + e.Detail
	if e.Stderr != "" {
		message += ": " + strings.TrimSpace(e.Stderr)
	}
	if e.Cause != nil {
		message += ": " + e.Cause.Error()
	}
	return message
}

func (e *Error) Unwrap() error { return e.Cause }

// Config controls one trusted local invocation.
type Config struct {
	Python       string
	SourceDir    string
	Entrypoint   string
	EnvAllowlist []string
	Env          []string
	Timeout      time.Duration
	Metrics      *Metrics
}

var defaultEnvAllowlist = []string{
	"HOME",
	"LANG",
	"LC_ALL",
	"LC_CTYPE",
	"PATH",
	"TEMP",
	"TMP",
	"TMPDIR",
}

// Run invokes one trusted Python handler and decodes its JSON response.
func Run(ctx context.Context, config Config, request Request) (result Result, runErr error) {
	started := time.Now()
	metrics := config.Metrics
	if metrics == nil {
		metrics = DefaultMetrics
	}
	defer func() { metrics.observe(time.Since(started), runErr) }()
	if config.Timeout <= 0 {
		config.Timeout = 30 * time.Second
	}
	runCtx, cancel := context.WithTimeout(ctx, config.Timeout)
	defer cancel()
	python := config.Python
	if python == "" {
		python = "python3"
	}
	if strings.TrimSpace(config.SourceDir) == "" {
		return Result{}, &Error{Kind: "configuration_error", Detail: "source directory is required"}
	}
	absoluteSource, err := filepath.Abs(config.SourceDir)
	if err != nil {
		return Result{}, &Error{Kind: "configuration_error", Detail: "resolve source directory", Cause: err}
	}
	info, err := os.Stat(absoluteSource)
	if err != nil {
		return Result{}, &Error{Kind: "configuration_error", Detail: "inspect source directory", Cause: err}
	}
	if !info.IsDir() {
		return Result{}, &Error{Kind: "configuration_error", Detail: "source directory is not a directory"}
	}
	if !strings.Contains(config.Entrypoint, ":") {
		return Result{}, &Error{Kind: "configuration_error", Detail: "entrypoint must use module:function form"}
	}
	workingDir, err := os.MkdirTemp("", "archon-agent-")
	if err != nil {
		return Result{}, &Error{Kind: "runtime_error", Detail: "create temporary working directory", Cause: err}
	}
	defer os.RemoveAll(workingDir)

	input, err := json.Marshal(request.Payload)
	if err != nil {
		return Result{}, &Error{Kind: "request_error", Detail: "encode request", Cause: err}
	}
	command := exec.CommandContext(runCtx, python, "-c", pythonBootstrap, config.Entrypoint)
	command.Dir = workingDir
	command.Stdin = bytes.NewReader(input)
	command.Env = buildEnvironment(absoluteSource, config.EnvAllowlist, config.Env, request.RequestID)
	var stdout, stderr bytes.Buffer
	command.Stdout = &stdout
	command.Stderr = &stderr
	if err := command.Run(); err != nil {
		kind := "process_error"
		if errors.Is(runCtx.Err(), context.DeadlineExceeded) {
			kind = "timeout"
		} else if errors.Is(runCtx.Err(), context.Canceled) {
			kind = "canceled"
		} else if exitErr := new(exec.ExitError); errors.As(err, &exitErr) {
			kind = "crash"
		}
		return Result{Stdout: stdout.String(), Stderr: stderr.String(), RequestID: request.RequestID, Warning: TrustedExecutionWarning}, &Error{Kind: kind, Detail: "agent subprocess failed", Stderr: stderr.String(), Cause: err}
	}

	var payload any
	if err := json.Unmarshal(bytes.TrimSpace(stdout.Bytes()), &payload); err != nil {
		return Result{Stdout: stdout.String(), Stderr: stderr.String(), RequestID: request.RequestID, Warning: TrustedExecutionWarning}, &Error{Kind: "malformed_response", Detail: "agent stdout was not one JSON value", Stderr: stderr.String(), Cause: err}
	}
	return Result{Payload: payload, Stdout: stdout.String(), Stderr: stderr.String(), RequestID: request.RequestID, Warning: TrustedExecutionWarning}, nil
}

func buildEnvironment(sourceDir string, allowlist, explicit []string, requestID string) []string {
	if len(allowlist) == 0 {
		allowlist = defaultEnvAllowlist
	}
	allowed := make(map[string]struct{}, len(allowlist))
	for _, name := range allowlist {
		allowed[name] = struct{}{}
	}
	result := []string{"PYTHONPATH=" + sourceDir, "ARCHON_REQUEST_ID=" + requestID}
	for _, entry := range os.Environ() {
		name, _, ok := strings.Cut(entry, "=")
		if ok {
			if _, permitted := allowed[name]; permitted {
				result = append(result, entry)
			}
		}
	}
	return append(result, explicit...)
}

// Validate checks the executable configuration without starting a process.
func (c Config) Validate() error {
	if strings.TrimSpace(c.SourceDir) == "" {
		return fmt.Errorf("source directory is required")
	}
	if strings.Count(c.Entrypoint, ":") != 1 {
		return fmt.Errorf("entrypoint must use module:function form")
	}
	return nil
}
