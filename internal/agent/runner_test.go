package agent

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func writeHandler(t *testing.T, source, body string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(source, "app.py"), []byte("def handle(req):\n"+body+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestRunInvokesPythonHandlerAndDecodesJSON(t *testing.T) {
	source := t.TempDir()
	writeHandler(t, source, "    return {'answer': req.json['message']}")

	result, err := Run(context.Background(), Config{SourceDir: source, Entrypoint: "app:handle"}, Request{Payload: map[string]any{"message": "hello"}})
	if err != nil {
		t.Fatalf("expected successful invocation, got %v", err)
	}
	payload, ok := result.Payload.(map[string]any)
	if !ok || payload["answer"] != "hello" {
		t.Fatalf("unexpected result %#v", result.Payload)
	}
}

func TestRunUsesDisposableWorkingDirectory(t *testing.T) {
	source := t.TempDir()
	writeHandler(t, source, "    import os\n    marker = os.path.join(os.getcwd(), 'runtime-marker')\n    open(marker, 'w').close()\n    return {'cwd': os.getcwd(), 'marker': marker}")

	result, err := Run(context.Background(), Config{SourceDir: source, Entrypoint: "app:handle"}, Request{Payload: map[string]any{}})
	if err != nil {
		t.Fatalf("expected successful invocation, got %v", err)
	}
	payload, ok := result.Payload.(map[string]any)
	if !ok {
		t.Fatalf("unexpected result %#v", result.Payload)
	}
	cwd, ok := payload["cwd"].(string)
	if !ok || cwd == "" || cwd == source {
		t.Fatalf("expected a temporary working directory, got %#v", payload["cwd"])
	}
	if _, err := os.Stat(cwd); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected temporary directory to be removed, stat error=%v", err)
	}
	if _, err := os.Stat(filepath.Join(source, "runtime-marker")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("agent wrote outside temporary directory, stat error=%v", err)
	}
}

func TestRunUsesEnvironmentAllowlist(t *testing.T) {
	t.Setenv("ARCHON_TEST_SECRET", "must-not-leak")
	source := t.TempDir()
	writeHandler(t, source, "    import os\n    return {'secret': os.getenv('ARCHON_TEST_SECRET'), 'allowed': os.getenv('ARCHON_TEST_ALLOWED')}")

	result, err := Run(context.Background(), Config{
		SourceDir:    source,
		Entrypoint:   "app:handle",
		EnvAllowlist: []string{"PATH"},
		Env:          []string{"ARCHON_TEST_ALLOWED=explicit-value"},
	}, Request{Payload: map[string]any{}})
	if err != nil {
		t.Fatalf("expected successful invocation, got %v", err)
	}
	payload, ok := result.Payload.(map[string]any)
	if !ok {
		t.Fatalf("unexpected result %#v", result.Payload)
	}
	if payload["secret"] != nil {
		t.Fatalf("host secret leaked into subprocess: %#v", payload["secret"])
	}
	if payload["allowed"] != "explicit-value" {
		t.Fatalf("explicit environment variable was not injected: %#v", payload["allowed"])
	}
}

func TestRunPropagatesRequestIDAndTrustedWarning(t *testing.T) {
	source := t.TempDir()
	writeHandler(t, source, "    import os\n    return {'request_id': os.getenv('ARCHON_REQUEST_ID')}")

	result, err := Run(context.Background(), Config{SourceDir: source, Entrypoint: "app:handle"}, Request{RequestID: "req-123", Payload: map[string]any{}})
	if err != nil {
		t.Fatalf("expected successful invocation, got %v", err)
	}
	payload := result.Payload.(map[string]any)
	if payload["request_id"] != "req-123" || result.RequestID != "req-123" {
		t.Fatalf("request ID was not propagated: payload=%#v result=%#v", payload, result)
	}
	if result.Warning != TrustedExecutionWarning {
		t.Fatalf("missing trusted execution warning: %q", result.Warning)
	}
}

func TestTrustedExecutionWarningDisclaimsSandboxIsolation(t *testing.T) {
	if !strings.Contains(TrustedExecutionWarning, "not in a security sandbox") {
		t.Fatalf("warning does not state the isolation boundary: %q", TrustedExecutionWarning)
	}
}

func TestRunUsesConfigurableTimeout(t *testing.T) {
	source := t.TempDir()
	writeHandler(t, source, "    import time\n    time.sleep(5)\n    return {'ok': True}")

	_, err := Run(context.Background(), Config{SourceDir: source, Entrypoint: "app:handle", Timeout: 50 * time.Millisecond}, Request{})
	var runtimeErr *Error
	if !errors.As(err, &runtimeErr) || runtimeErr.Kind != "timeout" {
		t.Fatalf("expected configured timeout error, got %v", err)
	}
}

func TestRunBuffersAsyncStreamResponse(t *testing.T) {
	source := t.TempDir()
	if err := os.WriteFile(filepath.Join(source, "app.py"), []byte("async def handle(req):\n    async def stream():\n        yield {'token': 'a'}\n        yield {'token': 'b'}\n    return stream()\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	result, err := Run(context.Background(), Config{SourceDir: source, Entrypoint: "app:handle"}, Request{})
	if err != nil {
		t.Fatalf("expected buffered stream response, got %v", err)
	}
	values, ok := result.Payload.([]any)
	if !ok || len(values) != 2 {
		t.Fatalf("unexpected stream response %#v", result.Payload)
	}
}

func TestRunReportsCrashAndStderr(t *testing.T) {
	source := t.TempDir()
	writeHandler(t, source, "    raise RuntimeError('boom')")

	_, err := Run(context.Background(), Config{SourceDir: source, Entrypoint: "app:handle"}, Request{Payload: map[string]any{}})
	var runtimeErr *Error
	if !errors.As(err, &runtimeErr) || runtimeErr.Kind != "crash" {
		t.Fatalf("expected crash error, got %v", err)
	}
	if runtimeErr.Stderr == "" || runtimeErr.Error() == "" {
		t.Fatalf("expected captured stderr, got %#v", runtimeErr)
	}
}

func TestRunReportsMalformedResponse(t *testing.T) {
	source := t.TempDir()
	writeHandler(t, source, "    return {'value': object()}")

	_, err := Run(context.Background(), Config{SourceDir: source, Entrypoint: "app:handle"}, Request{Payload: map[string]any{}})
	var runtimeErr *Error
	if !errors.As(err, &runtimeErr) || runtimeErr.Kind != "crash" {
		t.Fatalf("expected serialization crash, got %v", err)
	}

	writeHandler(t, source, "    print('not-json')\n    return {'ok': True}")
	_, err = Run(context.Background(), Config{SourceDir: source, Entrypoint: "app:handle"}, Request{Payload: map[string]any{}})
	if !errors.As(err, &runtimeErr) || runtimeErr.Kind != "malformed_response" {
		t.Fatalf("expected malformed response, got %v", err)
	}
}

func TestRunHonorsContextCancellation(t *testing.T) {
	source := t.TempDir()
	writeHandler(t, source, "    import time\n    time.sleep(5)\n    return {'ok': True}")
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()

	_, err := Run(ctx, Config{SourceDir: source, Entrypoint: "app:handle"}, Request{Payload: map[string]any{}})
	var runtimeErr *Error
	if !errors.As(err, &runtimeErr) || runtimeErr.Kind != "timeout" {
		t.Fatalf("expected timeout error, got %v", err)
	}
}

func TestConfigValidate(t *testing.T) {
	if err := (Config{SourceDir: "/tmp", Entrypoint: "app:handle"}).Validate(); err != nil {
		t.Fatalf("expected valid config, got %v", err)
	}
	if err := (Config{SourceDir: "/tmp", Entrypoint: "bad"}).Validate(); err == nil {
		t.Fatal("expected invalid entrypoint")
	}
}

func TestRunRecordsInvocationMetrics(t *testing.T) {
	metrics := NewMetrics()
	source := t.TempDir()
	writeHandler(t, source, "    return {'ok': True}")
	if _, err := Run(context.Background(), Config{SourceDir: source, Entrypoint: "app:handle", Metrics: metrics}, Request{}); err != nil {
		t.Fatal(err)
	}
	writeHandler(t, source, "    raise RuntimeError('boom')")
	if _, err := Run(context.Background(), Config{SourceDir: source, Entrypoint: "app:handle", Metrics: metrics}, Request{}); err == nil {
		t.Fatal("expected crash")
	}
	total, successes, kinds := metrics.Snapshot()
	if total != 2 || successes != 1 || kinds["success"] != 1 || kinds["crash"] != 1 {
		t.Fatalf("unexpected metrics: total=%d successes=%d kinds=%#v", total, successes, kinds)
	}
	var output strings.Builder
	metrics.WritePrometheus(&output)
	if !strings.Contains(output.String(), "archon_agent_invocation_outcomes_total{kind=\"crash\"} 1") {
		t.Fatalf("crash metric missing:\n%s", output.String())
	}
}
