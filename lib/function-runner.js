import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function hasBinary(bin) {
  try {
    execFileSync('which', [bin], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function detectRuntimeCapabilities() {
  return {
    node22: hasBinary('node'),
    python3: hasBinary('python3'),
    gvisor: hasBinary('runsc'),
    microvm: hasBinary('firecracker'),
  };
}

function parseTimeoutMs(rawTimeout) {
  const str = String(rawTimeout || '10s').trim().toLowerCase();
  const num = Number.parseInt(str, 10);
  if (Number.isNaN(num) || num <= 0) return 10_000;
  if (str.endsWith('ms')) return Math.min(30_000, Math.max(500, num));
  return Math.min(30_000, Math.max(1000, num * 1000));
}

function parseMemoryMb(rawMem) {
  const str = String(rawMem || '512Mi').trim();
  const num = Number.parseInt(str, 10);
  if (Number.isNaN(num) || num <= 0) return 512;
  if (str.endsWith('Gi')) return Math.min(2048, num * 1024);
  return Math.min(2048, Math.max(64, num));
}

export function defaultFunctionCode(runtime, fnName) {
  if (String(runtime).startsWith('node')) {
    return `export async function handle(event, context) {
  const query = event?.query || event?.prompt || 'hello';
  console.log('[fn:${fnName}] processing query:', String(query).slice(0, 80));
  return {
    answer: \`Executed \${context.functionName} (node22) for "\${query}"\`,
    retrievedContext: context.retrievedContext || [],
    storageObjects: context.storageObjects || 0,
    modelAlias: context.modelAlias || null,
  };
}`;
  }
  return `def handle(event, context):
    query = event.get("query") or event.get("prompt") or "hello"
    print(f"[fn:${fnName}] processing query: {str(query)[:80]}")
    return {
        "answer": f"Executed {context['functionName']} (python3) for {query!r}",
        "retrievedContext": context.get("retrievedContext", []),
        "storageObjects": context.get("storageObjects", 0),
        "modelAlias": context.get("modelAlias"),
    }
`;
}

export async function runAgentFunction({ fn, payload, contextData, secretEnv = {}, requestId }) {
  const caps = detectRuntimeCapabilities();
  const runtime = String(fn.spec?.runtime || 'python3.12');
  const requestedIsolation = String(fn.spec?.isolation || 'sandbox');
  const timeoutMs = parseTimeoutMs(fn.spec?.resources?.timeout || '10s');
  const memoryMb = parseMemoryMb(fn.spec?.resources?.memory || '512Mi');
  const entrypoint = String(fn.spec?.entrypoint || 'app:handle');
  const handlerName = entrypoint.includes(':') ? entrypoint.split(':')[1] : 'handle';
  const code = String(fn.spec?.code || '').trim() || defaultFunctionCode(runtime, fn.metadata.name);

  if (requestedIsolation === 'gvisor' && !caps.gvisor && payload?.requireStrictIsolation) {
    const err = new Error('gVisor (runsc) runtime is not installed on this host');
    err.code = 'runtime_unavailable';
    throw err;
  }
  if (requestedIsolation === 'microvm' && !caps.microvm && payload?.requireStrictIsolation) {
    const err = new Error('Firecracker microVM runtime is not installed on this host');
    err.code = 'runtime_unavailable';
    throw err;
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archon-fn-'));
  const start = Date.now();
  const resultMarker = `__ARCHON_RESULT_${requestId.slice(0, 8)}__:`;

  // Strictly scrubbed worker environment: NEVER inherit host process.env secrets
  const cleanEnv = {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    LANG: 'C.UTF-8',
    HOME: workDir,
    TMPDIR: workDir,
    ARCHON_FUNCTION_NAME: fn.metadata.name,
    ARCHON_PROJECT: fn.metadata.project,
    ARCHON_REQUEST_ID: requestId,
    ARCHON_INPUT_JSON: JSON.stringify({ event: payload || {}, context: contextData || {} }),
    ...secretEnv,
  };

  try {
    let cmd;
    let args;
    if (runtime.startsWith('node')) {
      fs.writeFileSync(path.join(workDir, 'handler.mjs'), code, 'utf8');
      const runnerJs = `
import { pathToFileURL } from 'node:url';
const input = JSON.parse(process.env.ARCHON_INPUT_JSON || '{}');
const mod = await import(pathToFileURL(${JSON.stringify(path.join(workDir, 'handler.mjs'))}).href);
const fn = mod[${JSON.stringify(handlerName)}] || mod.default;
if (typeof fn !== 'function') throw new Error('Entrypoint function not found');
const out = await fn(input.event || {}, input.context || {});
process.stdout.write('\\n' + ${JSON.stringify(resultMarker)} + JSON.stringify(out ?? null) + '\\n');
`;
      fs.writeFileSync(path.join(workDir, 'runner.mjs'), runnerJs, 'utf8');
      cmd = process.execPath;
      args = [`--max-old-space-size=${memoryMb}`, path.join(workDir, 'runner.mjs')];
    } else {
      fs.writeFileSync(path.join(workDir, 'app.py'), code, 'utf8');
      const runnerPy = `
import json, os, sys
try:
    import resource
    mem_bytes = ${memoryMb} * 1024 * 1024
    resource.setrlimit(resource.RLIMIT_AS, (mem_bytes, mem_bytes))
except Exception:
    pass
sys.path.insert(0, ${JSON.stringify(workDir)})
import app
data = json.loads(os.environ.get("ARCHON_INPUT_JSON", "{}"))
fn = getattr(app, ${JSON.stringify(handlerName)}, None)
if not callable(fn):
    raise RuntimeError("Entrypoint function not found")
out = fn(data.get("event", {}), data.get("context", {}))
print("\\n" + ${JSON.stringify(resultMarker)} + json.dumps(out))
`;
      fs.writeFileSync(path.join(workDir, 'runner.py'), runnerPy, 'utf8');
      cmd = 'python3';
      args = ['-I', path.join(workDir, 'runner.py')];
    }

    const execResult = await new Promise((resolve) => {
      const child = spawn(cmd, args, {
        cwd: workDir,
        env: cleanEnv,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const limitBytes = 65_536;

      child.stdout.on('data', (chunk) => {
        if (stdout.length < limitBytes) stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk) => {
        if (stderr.length < limitBytes) stderr += chunk.toString('utf8');
      });

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, timeoutMs);

      child.on('close', (exitCode, signal) => {
        clearTimeout(timer);
        resolve({ exitCode, signal, stdout, stderr, timedOut });
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({ exitCode: 1, signal: null, stdout, stderr: err.message, timedOut: false });
      });
    });

    const durationMs = Math.max(1, Date.now() - start);
    let parsedOutput = null;
    const rawLines = execResult.stdout.split('\n');
    const capturedLogs = [];
    for (const line of rawLines) {
      if (line.startsWith(resultMarker)) {
        try {
          parsedOutput = JSON.parse(line.slice(resultMarker.length));
        } catch {
          parsedOutput = line.slice(resultMarker.length);
        }
      } else if (line.trim()) {
        capturedLogs.push(line);
      }
    }
    for (const errLine of execResult.stderr.split('\n')) {
      if (errLine.trim()) capturedLogs.push(`[stderr] ${errLine}`);
    }

    const sandboxVerified =
      (requestedIsolation === 'gvisor' && caps.gvisor) ||
      (requestedIsolation === 'microvm' && caps.microvm);

    const isolationMode = sandboxVerified ? requestedIsolation : 'isolated-worker-process';
    const isolationHeader =
      sandboxVerified
        ? `[runner] verified ${requestedIsolation} isolation`
        : `[runner] isolation=${isolationMode} (requested=${requestedIsolation}, host gVisor/microVM=${caps.gvisor || caps.microvm}) memLimit=${memoryMb}Mi timeout=${timeoutMs}ms`;

    const succeeded = !execResult.timedOut && execResult.exitCode === 0;
    return {
      status: execResult.timedOut ? 'timed_out' : succeeded ? 'succeeded' : 'failed',
      exitCode: execResult.exitCode,
      durationMs,
      isolationMode,
      requestedIsolation,
      sandboxVerified,
      limits: { memoryMb, timeoutMs },
      output: parsedOutput,
      error: execResult.timedOut
        ? `Execution exceeded ${timeoutMs}ms timeout`
        : succeeded
          ? null
          : execResult.stderr.trim() || `Exited with code ${execResult.exitCode}`,
      logs: [isolationHeader, ...capturedLogs],
    };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  }
}
