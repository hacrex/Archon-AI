import crypto from 'node:crypto';

export function recordTrace({
  store,
  projectName,
  kind = 'manual',
  name = '',
  status = 'ok',
  durationMs = 0,
  actor = 'system',
  attributes = {},
  spans = [],
  error = null,
}) {
  const now = new Date().toISOString();
  const traceId = `tr_${crypto.randomBytes(8).toString('hex')}`;
  const cleanSpans = (Array.isArray(spans) && spans.length > 0
    ? spans
    : [{ name: name || `${kind}.execute`, durationMs, status, attributes }]
  ).map((s, idx) => ({
    spanId: s.spanId || `sp_${idx}_${crypto.randomBytes(4).toString('hex')}`,
    name: String(s.name || 'span'),
    status: String(s.status || status),
    durationMs: Math.max(0, Number(s.durationMs ?? durationMs) || 0),
    attributes: s.attributes && typeof s.attributes === 'object' ? s.attributes : {},
  }));

  const trace = {
    id: traceId,
    project: projectName,
    kind,
    name,
    status,
    durationMs: Math.max(0, Number(durationMs) || 0),
    actor,
    attributes: attributes && typeof attributes === 'object' ? attributes : {},
    spans: cleanSpans,
    error: error ? String(error) : null,
    createdAt: now,
  };

  store.insertTrace(trace);
  return trace;
}

export async function runEvaluationSuite({
  projectName,
  suiteName,
  targetKind,
  targetName,
  cases = [],
  store,
  actor = 'system',
  evaluateCaseFn,
}) {
  const startedAt = Date.now();
  const results = [];

  for (let i = 0; i < cases.length; i++) {
    const c = cases[i] || {};
    const caseId = String(c.id || `case_${i + 1}`);
    const input = String(c.input || c.query || c.prompt || '');
    const expectedContains = String(c.expectedContains || '').trim();
    const expectedNotContains = String(c.expectedNotContains || '').trim();
    const maxLatencyMs = Number(c.maxLatencyMs) || 0;

    const caseStart = Date.now();
    let outputText = '';
    let errorMsg = null;
    try {
      outputText = String((await evaluateCaseFn({ input, testCase: c })) ?? '');
    } catch (err) {
      errorMsg = err.message;
    }
    const latencyMs = Date.now() - caseStart;

    let passed = !errorMsg;
    const failures = [];
    if (errorMsg) failures.push(`error: ${errorMsg}`);
    if (expectedContains && !outputText.toLowerCase().includes(expectedContains.toLowerCase())) {
      passed = false;
      failures.push(`missing expected text "${expectedContains}"`);
    }
    if (expectedNotContains && outputText.toLowerCase().includes(expectedNotContains.toLowerCase())) {
      passed = false;
      failures.push(`contains forbidden text "${expectedNotContains}"`);
    }
    if (maxLatencyMs > 0 && latencyMs > maxLatencyMs) {
      passed = false;
      failures.push(`latency ${latencyMs}ms > max ${maxLatencyMs}ms`);
    }

    results.push({
      id: caseId,
      input,
      expectedContains,
      passed,
      latencyMs,
      outputSnippet: outputText.slice(0, 300),
      failures,
    });
  }

  const totalCases = results.length;
  const passedCases = results.filter((r) => r.passed).length;
  const passRate = totalCases > 0 ? Math.round((passedCases / totalCases) * 100) : 0;
  const durationMs = Date.now() - startedAt;

  const run = {
    id: `eval_${crypto.randomBytes(6).toString('hex')}`,
    project: projectName,
    name: suiteName,
    targetKind,
    targetName,
    status: passedCases === totalCases ? 'Passed' : passedCases > 0 ? 'Degraded' : 'Failed',
    totalCases,
    passedCases,
    passRate,
    durationMs,
    actor,
    results,
    createdAt: new Date().toISOString(),
  };

  store.insertEvaluationRun(run);
  return run;
}
