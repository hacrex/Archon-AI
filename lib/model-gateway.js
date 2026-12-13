import { assertSafeOutboundUrl } from './net-guard.js';

export function estimateTokens(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return 0;
  return Math.max(1, Math.ceil(cleaned.length / 4));
}

function pickSecretKeyName(model) {
  if (model.spec?.apiKeySecret) return model.spec.apiKeySecret;
  switch (model.spec?.provider) {
    case 'openai-compatible':
      return 'OPENAI_API_KEY';
    case 'anthropic-compatible':
      return 'ANTHROPIC_API_KEY';
    case 'vllm':
      return 'VLLM_API_KEY';
    case 'ollama':
      return 'OLLAMA_API_KEY';
    default:
      return '';
  }
}

export async function invokeModelGateway(model, { messages, prompt, maxTokens, temperature }, secretsMap = {}) {
  const started = Date.now();
  const provider = model.spec?.provider || 'ollama';
  const modelName = model.spec?.modelName || 'qwen2.5:7b';
  const normalizedMessages =
    Array.isArray(messages) && messages.length > 0
      ? messages.map((m) => ({
          role: String(m.role || 'user'),
          content: String(m.content || ''),
        }))
      : [{ role: 'user', content: String(prompt || 'Summarize status.') }];

  const combinedPrompt = normalizedMessages.map((m) => m.content).join('\n');
  const effectiveMaxTokens = Math.min(
    Number(model.spec?.maxTokensPerRequest) || 4096,
    Number(maxTokens) || 1024,
  );
  const secretName = pickSecretKeyName(model);
  const apiKey = secretName ? String(secretsMap[secretName] || '') : '';

  let targetUrl;
  try {
    targetUrl = assertSafeOutboundUrl(model.spec?.endpointUrl);
  } catch (err) {
    return buildFallbackResult(model, combinedPrompt, started, `Endpoint blocked (${err.message})`);
  }

  const base = targetUrl.toString().replace(/\/+$/, '');

  try {
    if (provider === 'ollama') {
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: modelName,
          messages: normalizedMessages,
          stream: false,
          options: {
            num_predict: effectiveMaxTokens,
            ...(temperature !== undefined ? { temperature: Number(temperature) } : {}),
          },
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return buildFallbackResult(model, combinedPrompt, started, `Ollama HTTP ${res.status}: ${errText.slice(0, 120)}`);
      }
      const data = await res.json();
      const content = String(data.message?.content ?? data.response ?? '');
      const promptTokens = Number(data.prompt_eval_count) || estimateTokens(combinedPrompt);
      const completionTokens = Number(data.eval_count) || estimateTokens(content);
      return {
        live: true,
        phase: 'Ready',
        completion: content,
        latencyMs: Date.now() - started,
        usage: {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
          accountingMode: data.prompt_eval_count ? 'live-provider' : 'live-estimated',
        },
      };
    }

    if (provider === 'anthropic-compatible') {
      const systemMsgs = normalizedMessages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
      const chatMsgs = normalizedMessages.filter((m) => m.role !== 'system');
      const endpoint = base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`;
      const headers = {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
      };
      if (apiKey) headers['x-api-key'] = apiKey;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: modelName,
          max_tokens: effectiveMaxTokens,
          ...(systemMsgs ? { system: systemMsgs } : {}),
          messages: chatMsgs.length ? chatMsgs : [{ role: 'user', content: combinedPrompt }],
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return buildFallbackResult(model, combinedPrompt, started, `Anthropic endpoint HTTP ${res.status}: ${errText.slice(0, 120)}`);
      }
      const data = await res.json();
      const content = Array.isArray(data.content)
        ? data.content.map((c) => c.text || '').join('')
        : String(data.content || '');
      const promptTokens = Number(data.usage?.input_tokens) || estimateTokens(combinedPrompt);
      const completionTokens = Number(data.usage?.output_tokens) || estimateTokens(content);
      return {
        live: true,
        phase: 'Ready',
        completion: content,
        latencyMs: Date.now() - started,
        usage: {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
          accountingMode: data.usage ? 'live-provider' : 'live-estimated',
        },
      };
    }

    // vllm or openai-compatible
    const endpoint = base.endsWith('/v1') ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: modelName,
        messages: normalizedMessages,
        max_tokens: effectiveMaxTokens,
        ...(temperature !== undefined ? { temperature: Number(temperature) } : {}),
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return buildFallbackResult(model, combinedPrompt, started, `Gateway HTTP ${res.status}: ${errText.slice(0, 120)}`);
    }
    const data = await res.json();
    const content = String(data.choices?.[0]?.message?.content ?? data.choices?.[0]?.text ?? '');
    const promptTokens = Number(data.usage?.prompt_tokens) || estimateTokens(combinedPrompt);
    const completionTokens = Number(data.usage?.completion_tokens) || estimateTokens(content);
    return {
      live: true,
      phase: 'Ready',
      completion: content,
      latencyMs: Date.now() - started,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        accountingMode: data.usage ? 'live-provider' : 'live-estimated',
      },
    };
  } catch (err) {
    return buildFallbackResult(model, combinedPrompt, started, `Upstream unreachable (${err.message})`);
  }
}

function buildFallbackResult(model, prompt, started, reason) {
  const completion = `[Local gateway preview · ${model.spec.provider}/${model.spec.modelName}] ${reason}. Simulated fallback completion for "${prompt.slice(0, 100)}".`;
  const promptTokens = estimateTokens(prompt);
  const completionTokens = estimateTokens(completion);
  return {
    live: false,
    phase: 'Degraded',
    reason,
    completion,
    latencyMs: Date.now() - started,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      accountingMode: 'fallback-preview',
    },
  };
}
