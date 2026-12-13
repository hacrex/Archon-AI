import crypto from 'node:crypto';

const PII_PATTERNS = [
  { label: 'email', regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replacement: '[REDACTED_EMAIL]' },
  { label: 'ssn', regex: /\b\d{3}-\d{2}-\d{4}\b/g, replacement: '[REDACTED_SSN]' },
  { label: 'api_key', regex: /\b(?:sk-[A-Za-z0-9_-]{8,}|archon_[A-Za-z0-9_-]{8,})\b/g, replacement: '[REDACTED_KEY]' },
];

export function computeApprovalHash({ project, action, resourceType, resourceName, payload }) {
  const canonical = JSON.stringify({
    project: String(project || ''),
    action: String(action || ''),
    resourceType: String(resourceType || ''),
    resourceName: String(resourceName || ''),
    payload: payload ?? null,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function redactPii(text) {
  let out = String(text || '');
  const found = [];
  for (const pat of PII_PATTERNS) {
    if (pat.regex.test(out)) {
      found.push(pat.label);
      pat.regex.lastIndex = 0;
      out = out.replace(pat.regex, pat.replacement);
    }
    pat.regex.lastIndex = 0;
  }
  return { text: out, found };
}

function safeRegexMatch(pattern, text) {
  const clean = String(pattern || '').trim();
  if (!clean || clean.length > 200) return { matched: false, regex: null };
  try {
    const regex = new RegExp(clean, 'gi');
    const matched = regex.test(String(text || '').slice(0, 20000));
    regex.lastIndex = 0;
    return { matched, regex };
  } catch {
    return { matched: false, regex: null };
  }
}

export function evaluateGuardrails({ rules = [], phase = 'input', text = '', toolName = '' }) {
  let currentText = String(text || '');
  let blocked = false;
  let requiresApproval = false;
  const matchedRules = [];

  const activeRules = (rules || []).filter((r) => {
    if (r.spec?.enabled === false) return false;
    const rulePhase = r.spec?.phase || 'input';
    return rulePhase === phase || rulePhase === 'both';
  });

  for (const rule of activeRules) {
    const matchType = rule.spec?.matchType || 'keywords';
    const action = rule.spec?.action || 'block';
    let isMatch = false;
    let detail = '';

    if (matchType === 'pii') {
      const { text: redacted, found } = redactPii(currentText);
      if (found.length > 0) {
        isMatch = true;
        detail = `detected PII (${found.join(', ')})`;
        if (action === 'redact') currentText = redacted;
      }
    } else if (matchType === 'keywords') {
      const keywords = Array.isArray(rule.spec?.keywords)
        ? rule.spec.keywords
        : String(rule.spec?.pattern || '')
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean);
      const lower = currentText.toLowerCase();
      const hits = keywords.filter((kw) => kw && lower.includes(kw.toLowerCase()));
      if (hits.length > 0) {
        isMatch = true;
        detail = `matched keyword(s): ${hits.join(', ')}`;
        if (action === 'redact') {
          for (const kw of hits) {
            const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            currentText = currentText.replace(new RegExp(escaped, 'gi'), '[REDACTED]');
          }
        }
      }
    } else if (matchType === 'regex') {
      const { matched, regex } = safeRegexMatch(rule.spec?.pattern, currentText);
      if (matched) {
        isMatch = true;
        detail = `matched pattern /${rule.spec.pattern}/`;
        if (action === 'redact' && regex) {
          currentText = currentText.replace(regex, '[REDACTED]');
        }
      }
    } else if (matchType === 'max_length') {
      const limit = Number(rule.spec?.maxLength) || 4000;
      if (currentText.length > limit) {
        isMatch = true;
        detail = `length ${currentText.length} exceeds max ${limit}`;
        if (action === 'redact') {
          currentText = currentText.slice(0, limit);
        }
      }
    } else if (matchType === 'tool_name') {
      const targets = Array.isArray(rule.spec?.keywords)
        ? rule.spec.keywords
        : String(rule.spec?.pattern || '')
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean);
      if (toolName && targets.some((t) => t === '*' || t.toLowerCase() === toolName.toLowerCase())) {
        isMatch = true;
        detail = `matched tool "${toolName}"`;
      }
    }

    if (isMatch) {
      matchedRules.push({
        rule: rule.metadata?.name || 'unnamed',
        action,
        matchType,
        detail,
      });
      if (action === 'block') blocked = true;
      if (action === 'require_approval') requiresApproval = true;
    }
  }

  return {
    allowed: !blocked,
    blocked,
    requiresApproval,
    text: currentText,
    redacted: currentText !== String(text || ''),
    matchedRules,
  };
}

export function verifyAndConsumeApproval({
  store,
  project,
  approvalId,
  action,
  resourceType,
  resourceName,
  payload,
  actorEmail,
}) {
  const payloadHash = computeApprovalHash({ project, action, resourceType, resourceName, payload });
  if (!approvalId) {
    return { approved: false, reason: 'approval_required', payloadHash };
  }
  const approval = store.getApprovalRequest(project, String(approvalId).trim());
  if (!approval) {
    return { approved: false, reason: 'approval_not_found', payloadHash };
  }
  if (approval.project !== project) {
    return { approved: false, reason: 'project_mismatch', payloadHash };
  }
  if (approval.status === 'Consumed' || approval.consumedAt) {
    return { approved: false, reason: 'approval_already_consumed', payloadHash };
  }
  if (approval.status !== 'Approved') {
    return { approved: false, reason: `approval_status_${String(approval.status || '').toLowerCase()}`, payloadHash };
  }
  if (new Date(approval.expiresAt).getTime() <= Date.now()) {
    approval.status = 'Expired';
    approval.updatedAt = new Date().toISOString();
    store.saveApprovalRequest(approval);
    return { approved: false, reason: 'approval_expired', payloadHash };
  }
  if (approval.action !== action || approval.resourceName !== resourceName || approval.payloadHash !== payloadHash) {
    return { approved: false, reason: 'approval_scope_mismatch', payloadHash };
  }

  const now = new Date().toISOString();
  approval.status = 'Consumed';
  approval.consumedAt = now;
  approval.consumedBy = actorEmail || 'system';
  approval.updatedAt = now;
  store.saveApprovalRequest(approval);

  return { approved: true, approval, payloadHash };
}

export function createPendingApproval({
  store,
  project,
  action,
  resourceType,
  resourceName,
  payload,
  requestedBy,
  reason = 'Guardrail / tool policy requires human approval',
  ttlSeconds = 900,
}) {
  const now = Date.now();
  const payloadHash = computeApprovalHash({ project, action, resourceType, resourceName, payload });
  const approval = {
    id: `apr_${crypto.randomBytes(6).toString('hex')}`,
    project,
    action,
    resourceType,
    resourceName,
    payloadHash,
    payloadPreview: JSON.stringify(payload ?? {}).slice(0, 400),
    reason,
    status: 'Pending',
    requestedBy: requestedBy || 'anonymous',
    decidedBy: null,
    decisionNote: '',
    consumedAt: null,
    consumedBy: null,
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlSeconds * 1000).toISOString(),
  };
  store.saveApprovalRequest(approval);
  return approval;
}
