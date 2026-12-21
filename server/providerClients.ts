import type { Response } from 'express';
import { GoogleGenAI } from '@google/genai';

export type ServerProviderKind =
  | 'gemini-builtin'
  | 'openai'
  | 'anthropic'
  | 'ollama'
  | 'vllm'
  | 'lmstudio'
  | 'groq'
  | 'litellm'
  | 'custom';

export interface ProviderChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ProviderChatRequest {
  baseUrl?: string;
  apiKey?: string;
  headers?: Record<string, string>;
  model?: string;
  messages: ProviderChatMessage[];
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  seed?: number;
  webSearch?: string;
  stream?: boolean;
  timeoutMs?: number;
  extraParams?: Record<string, unknown>;
}

export interface ProviderModelsRequest {
  baseUrl?: string;
  apiKey?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface ProviderEnvStatus {
  kind: ServerProviderKind;
  clientClass: string;
  label: string;
  envKeyVar: string;
  envUrlVar?: string;
  extraEnvVars?: string[];
  configured: boolean;
  apiKeyConfigured: boolean;
  baseUrlConfigured: boolean;
  baseUrl: string;
  baseUrlSource: 'env' | 'default';
  requiresApiKey: boolean;
  notes: string;
}

export interface ProviderModelsResult {
  status: number;
  ok: boolean;
  body: Record<string, unknown>;
}

export interface ProviderClient {
  readonly kind: ServerProviderKind;
  readonly clientClass: string;
  readonly label: string;
  getStatus(): ProviderEnvStatus;
  listModels(req: ProviderModelsRequest): Promise<ProviderModelsResult>;
  chat(req: ProviderChatRequest, res: Response, abortSignal: AbortSignal): Promise<void>;
}

const KNOWN_PROVIDER_KINDS = new Set<ServerProviderKind>([
  'gemini-builtin',
  'openai',
  'anthropic',
  'ollama',
  'vllm',
  'lmstudio',
  'groq',
  'litellm',
  'custom',
]);

export function isServerProviderKind(value: string): value is ServerProviderKind {
  return KNOWN_PROVIDER_KINDS.has(value as ServerProviderKind);
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function readEnv(name: string | undefined): string {
  if (!name) return '';
  const raw = process.env[name];
  if (!raw) return '';
  const trimmed = raw.trim();
  // Treat obvious .env.example placeholders as unset
  if (
    trimmed === '' ||
    trimmed === 'MY_GEMINI_API_KEY' ||
    trimmed === 'MY_APP_URL' ||
    trimmed === 'your-api-key-here'
  ) {
    return '';
  }
  return trimmed;
}

/**
 * Validates upstream provider URLs: requires http/https and blocks cloud
 * instance metadata endpoints. Loopback / LAN hosts remain allowed because
 * Ollama, LM Studio, vLLM, and LiteLLM commonly run on localhost or local nets.
 */
export function validateUpstreamUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = normalizeBaseUrl(rawUrl);
  if (!trimmed) {
    return { ok: false, error: 'Provider base URL is empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: `Invalid URL format: "${trimmed}".` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: `Unsupported protocol "${parsed.protocol}". Use http:// or https://.` };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === '169.254.169.254' ||
    hostname === 'metadata.google.internal' ||
    hostname === 'metadata' ||
    hostname === '[::ffff:169.254.169.254]'
  ) {
    return { ok: false, error: 'Blocked metadata endpoint URL.' };
  }
  return { ok: true, url: trimmed };
}

export function modelDisallowsSamplingParams(modelName: string): boolean {
  const clean = (modelName.trim().toLowerCase().split('/').pop() ?? '').trim();
  return (
    clean === 'o1' ||
    clean.startsWith('o1-') ||
    clean === 'o3' ||
    clean.startsWith('o3-') ||
    clean === 'o4' ||
    clean.startsWith('o4-') ||
    clean === 'gpt-5' ||
    clean.startsWith('gpt-5-') ||
    clean.startsWith('gpt-5.') ||
    clean === 'deepseek-reasoner'
  );
}

export function stripUnsupportedParamsOn400(payload: Record<string, unknown>, errorText: string): boolean {
  const lower = errorText.toLowerCase();
  let changed = false;

  const mentionsTemp =
    lower.includes('temperature') ||
    lower.includes('sampling') ||
    (lower.includes('unsupported') && lower.includes('parameter'));
  const mentionsTopP = lower.includes('top_p') || lower.includes('topp');
  const mentionsMaxTokens =
    lower.includes('max_tokens') &&
    (lower.includes('max_completion_tokens') ||
      lower.includes('unsupported') ||
      lower.includes('not supported'));
  const mentionsWebSearch =
    lower.includes('web_search') ||
    lower.includes('search_context_size') ||
    (lower.includes('tools') &&
      (lower.includes('unsupported') ||
        lower.includes('not supported') ||
        lower.includes('unknown')));

  if ((mentionsTemp || mentionsTopP) && 'temperature' in payload) {
    delete payload.temperature;
    changed = true;
  }
  if ((mentionsTemp || mentionsTopP) && 'top_p' in payload) {
    delete payload.top_p;
    changed = true;
  }
  if ((mentionsTemp || mentionsTopP) && 'topP' in payload) {
    delete payload.topP;
    changed = true;
  }
  if (mentionsMaxTokens && typeof payload.max_tokens === 'number') {
    payload.max_completion_tokens = payload.max_tokens;
    delete payload.max_tokens;
    changed = true;
  }
  if (mentionsWebSearch && 'web_search_options' in payload) {
    delete payload.web_search_options;
    changed = true;
  }
  if (mentionsWebSearch && 'web_search' in payload) {
    delete payload.web_search;
    changed = true;
  }
  if (mentionsWebSearch && 'tools' in payload) {
    delete payload.tools;
    changed = true;
  }
  return changed;
}

export function buildTroubleshootingAdvice(
  status: number | null,
  code: string | undefined,
  baseUrl: string,
  envKeyVar?: string
): string {
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'ECONNRESET') {
    return `Unable to reach ${baseUrl}. Ensure the server is running and accessible from this host. For local Ollama/LM Studio on your machine, enable "Direct Browser Mode" in Provider Settings.`;
  }
  if (code === 'AbortError' || status === 504 || status === 408) {
    return 'Request timed out before completion. Increase the timeout budget in Configuration (up to 600s for deep reasoning or local models) or test a smaller prompt.';
  }
  if (status === 401 || status === 403) {
    return envKeyVar
      ? `Authentication rejected. Set ${envKeyVar} in .env or enter a valid Bearer token / API key in Provider Settings.`
      : 'Authentication rejected. Verify your API key or custom Authorization header for this provider.';
  }
  if (status === 404) {
    return `Endpoint or model not found at ${baseUrl}. Confirm the base URL includes /v1 (e.g., https://api.openai.com/v1) and the model ID exists.`;
  }
  if (status === 429) {
    return 'Rate limit exceeded (429). Reduce parallel worker concurrency or wait before retrying.';
  }
  if (status && status >= 500) {
    return `Upstream provider error (HTTP ${status}). Retry the request or check provider status.`;
  }
  return 'Check network connectivity, CORS settings, and provider base URL.';
}

function sanitizeHeaders(input?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== 'object') return out;
  for (const [k, v] of Object.entries(input)) {
    const key = k.trim();
    if (!key || typeof v !== 'string') continue;
    // Prevent CRLF header injection
    if (/[\r\n]/.test(key) || /[\r\n]/.test(v)) continue;
    out[key] = v;
  }
  return out;
}

function buildStatusNotes(
  apiKeyConfigured: boolean,
  baseUrlConfigured: boolean,
  envKeyVar: string,
  envUrlVar: string | undefined,
  requiresApiKey: boolean,
  extraEnvVars: string[] = []
): string {
  const loaded: string[] = [];
  if (apiKeyConfigured) loaded.push(envKeyVar);
  if (baseUrlConfigured && envUrlVar) loaded.push(envUrlVar);
  for (const extra of extraEnvVars) {
    if (readEnv(extra)) loaded.push(extra);
  }
  if (loaded.length > 0) {
    return `Loaded from .env: ${loaded.join(', ')}`;
  }
  const hints = [envKeyVar, ...(envUrlVar ? [envUrlVar] : []), ...extraEnvVars].filter(Boolean);
  return requiresApiKey
    ? `Set ${hints.join(' / ')} in .env`
    : `Optional .env vars: ${hints.join(', ')}`;
}

async function pipeUpstreamSse(
  upstream: globalThis.Response,
  res: Response,
  timeoutId: NodeJS.Timeout,
  baseUrl: string,
  envKeyVar?: string
): Promise<void> {
  if (!upstream.body) {
    clearTimeout(timeoutId);
    res.end();
    return;
  }
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        res.write(decoder.decode(value, { stream: true }));
      }
    }
    clearTimeout(timeoutId);
    res.end();
  } catch (streamErr: unknown) {
    clearTimeout(timeoutId);
    const errObj = streamErr as { name?: string; message?: string };
    if (!res.writableEnded) {
      const errorEvent = JSON.stringify({
        error: {
          message: errObj?.message ?? 'Stream interrupted',
          code: errObj?.name,
          advice: buildTroubleshootingAdvice(504, errObj?.name, baseUrl, envKeyVar),
        },
      });
      res.write(`data: ${errorEvent}\n\n`);
      res.end();
    }
  }
}

export class GeminiClient implements ProviderClient {
  readonly kind: ServerProviderKind = 'gemini-builtin';
  readonly clientClass = 'GeminiClient';
  readonly label = 'Gemini Server Engine';
  private readonly envKeyVar = 'GEMINI_API_KEY';

  private createSdk(): GoogleGenAI | null {
    const apiKey = readEnv(this.envKeyVar);
    if (!apiKey) return null;
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }

  getStatus(): ProviderEnvStatus {
    const apiKeyConfigured = Boolean(readEnv(this.envKeyVar));
    return {
      kind: this.kind,
      clientClass: this.clientClass,
      label: this.label,
      envKeyVar: this.envKeyVar,
      configured: apiKeyConfigured,
      apiKeyConfigured,
      baseUrlConfigured: false,
      baseUrl: '/api/gemini/chat',
      baseUrlSource: 'default',
      requiresApiKey: true,
      notes: buildStatusNotes(apiKeyConfigured, false, this.envKeyVar, undefined, true),
    };
  }

  async listModels(): Promise<ProviderModelsResult> {
    return {
      status: 200,
      ok: true,
      body: {
        data: [
          { id: 'gemini-4-hydrogen', object: 'model', owned_by: 'google' },
          { id: 'gemini-3.1-flash-lite', object: 'model', owned_by: 'google' },
          { id: 'gemini-2.5-flash', object: 'model', owned_by: 'google' },
          { id: 'gemini-2.5-pro', object: 'model', owned_by: 'google' },
        ],
      },
    };
  }

  async chat(req: ProviderChatRequest, res: Response, abortSignal: AbortSignal): Promise<void> {
    const ai = this.createSdk();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
        advice: 'Configure GEMINI_API_KEY in the Secrets panel / .env or select another provider.',
      });
      return;
    }

    const modelName = req.model || 'gemini-4-hydrogen';
    const messages = Array.isArray(req.messages) ? req.messages : [];
    const systemMsg = messages.find((m) => m.role === 'system')?.content;
    const userPrompt = messages
      .filter((m) => m.role !== 'system')
      .map((m) => (m.role === 'assistant' ? `Assistant: ${m.content}` : m.content))
      .join('\n\n');

    const streamMode = req.stream !== false;
    const config: Record<string, unknown> = {};
    if (systemMsg) config.systemInstruction = systemMsg;
    if (typeof req.seed === 'number') config.seed = req.seed;
    if (req.webSearch && req.webSearch !== 'none') {
      config.tools = [{ googleSearch: {} }];
    }

    try {
      if (streamMode) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders();

        const streamResponse = await ai.models.generateContentStream({
          model: modelName,
          contents: userPrompt,
          config: Object.keys(config).length > 0 ? config : undefined,
        });

        let usageMetadata:
          | { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number }
          | undefined;

        for await (const chunk of streamResponse) {
          if (abortSignal.aborted || res.writableEnded) break;
          const text = chunk.text ?? '';
          if (chunk.usageMetadata) {
            usageMetadata = chunk.usageMetadata;
          }
          if (text) {
            const ssePayload = {
              id: `gemini-${Date.now()}`,
              object: 'chat.completion.chunk',
              model: modelName,
              choices: [
                {
                  index: 0,
                  delta: { content: text },
                  finish_reason: null,
                },
              ],
            };
            res.write(`data: ${JSON.stringify(ssePayload)}\n\n`);
          }
        }

        if (!res.writableEnded) {
          if (usageMetadata) {
            const finalUsage = {
              id: `gemini-${Date.now()}`,
              object: 'chat.completion.chunk',
              model: modelName,
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
              usage: {
                prompt_tokens: usageMetadata.promptTokenCount ?? 0,
                completion_tokens: usageMetadata.candidatesTokenCount ?? 0,
                total_tokens: usageMetadata.totalTokenCount ?? 0,
              },
            };
            res.write(`data: ${JSON.stringify(finalUsage)}\n\n`);
          }
          res.write('data: [DONE]\n\n');
          res.end();
        }
      } else {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: userPrompt,
          config: Object.keys(config).length > 0 ? config : undefined,
        });
        res.json({
          id: `gemini-${Date.now()}`,
          object: 'chat.completion',
          model: modelName,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: response.text ?? '' },
              finish_reason: 'stop',
            },
          ],
          usage: {
            prompt_tokens: response.usageMetadata?.promptTokenCount ?? 0,
            completion_tokens: response.usageMetadata?.candidatesTokenCount ?? 0,
            total_tokens: response.usageMetadata?.totalTokenCount ?? 0,
          },
        });
      }
    } catch (err: unknown) {
      const errObj = err as { status?: number; message?: string };
      const status = errObj?.status ?? 500;
      const errorPayload = {
        error: errObj?.message ?? 'Gemini generation failed',
        advice:
          status === 404
            ? `Model "${modelName}" was not found. Try gemini-4-hydrogen or gemini-3.1-flash-lite.`
            : status === 429
            ? 'Quota or rate limit reached. Reduce concurrency or switch models.'
            : 'Verify server Gemini configuration or retry.',
      };
      if (res.headersSent) {
        res.write(`data: ${JSON.stringify({ error: errorPayload })}\n\n`);
        res.end();
      } else {
        res.status(status).json(errorPayload);
      }
    }
  }
}

export interface OpenAICompatibleOptions {
  kind: ServerProviderKind;
  clientClass: string;
  label: string;
  envKeyVar: string;
  envUrlVar?: string;
  defaultBaseUrl: string;
  requiresApiKey: boolean;
  extraEnvVars?: string[];
  ensureV1Suffix?: boolean;
}

export class OpenAICompatibleClient implements ProviderClient {
  readonly kind: ServerProviderKind;
  readonly clientClass: string;
  readonly label: string;
  protected readonly envKeyVar: string;
  protected readonly envUrlVar?: string;
  protected readonly defaultBaseUrl: string;
  protected readonly requiresApiKey: boolean;
  protected readonly extraEnvVars: string[];
  protected readonly ensureV1Suffix: boolean;

  constructor(opts: OpenAICompatibleOptions) {
    this.kind = opts.kind;
    this.clientClass = opts.clientClass;
    this.label = opts.label;
    this.envKeyVar = opts.envKeyVar;
    this.envUrlVar = opts.envUrlVar;
    this.defaultBaseUrl = opts.defaultBaseUrl;
    this.requiresApiKey = opts.requiresApiKey;
    this.extraEnvVars = opts.extraEnvVars ?? [];
    this.ensureV1Suffix = Boolean(opts.ensureV1Suffix);
  }

  protected resolveBaseUrl(override?: string): string {
    const raw = override?.trim() || readEnv(this.envUrlVar) || this.defaultBaseUrl;
    let normalized = normalizeBaseUrl(raw);
    if (this.ensureV1Suffix && normalized && !normalized.endsWith('/v1') && !normalized.includes('/openai/v1')) {
      normalized = `${normalized}/v1`;
    }
    return normalized;
  }

  protected resolveApiKey(override?: string): string {
    return override?.trim() || readEnv(this.envKeyVar);
  }

  protected buildHeaders(
    apiKey: string,
    customHeaders?: Record<string, string>
  ): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...sanitizeHeaders(customHeaders),
    };
    if (apiKey && !headers['Authorization'] && !headers['authorization']) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }
    return headers;
  }

  getStatus(): ProviderEnvStatus {
    const apiKeyConfigured = Boolean(readEnv(this.envKeyVar));
    const envUrl = readEnv(this.envUrlVar);
    const baseUrlConfigured = Boolean(envUrl);
    const baseUrl = this.resolveBaseUrl();
    const configured = this.requiresApiKey
      ? apiKeyConfigured
      : apiKeyConfigured || baseUrlConfigured;

    return {
      kind: this.kind,
      clientClass: this.clientClass,
      label: this.label,
      envKeyVar: this.envKeyVar,
      envUrlVar: this.envUrlVar,
      extraEnvVars: this.extraEnvVars.length > 0 ? this.extraEnvVars : undefined,
      configured,
      apiKeyConfigured,
      baseUrlConfigured,
      baseUrl,
      baseUrlSource: baseUrlConfigured ? 'env' : 'default',
      requiresApiKey: this.requiresApiKey,
      notes: buildStatusNotes(
        apiKeyConfigured,
        baseUrlConfigured,
        this.envKeyVar,
        this.envUrlVar,
        this.requiresApiKey,
        this.extraEnvVars
      ),
    };
  }

  async listModels(req: ProviderModelsRequest): Promise<ProviderModelsResult> {
    const candidateUrl = this.resolveBaseUrl(req.baseUrl);
    const validated = validateUpstreamUrl(candidateUrl);
    if (!validated.ok) {
      return { status: 400, ok: false, body: { error: validated.error } };
    }

    const apiKey = this.resolveApiKey(req.apiKey);
    const headers = this.buildHeaders(apiKey, req.headers);
    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      Math.min(Math.max(req.timeoutMs ?? 15000, 1000), 60000)
    );

    try {
      const upstream = await fetch(`${validated.url}/models`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const text = await upstream.text();

      if (!upstream.ok) {
        return {
          status: upstream.status,
          ok: false,
          body: {
            error: `Upstream returned HTTP ${upstream.status}`,
            details: text.slice(0, 800),
            advice: buildTroubleshootingAdvice(upstream.status, undefined, validated.url, this.envKeyVar),
          },
        };
      }

      try {
        const json = JSON.parse(text) as Record<string, unknown>;
        return { status: 200, ok: true, body: json };
      } catch {
        return {
          status: 502,
          ok: false,
          body: {
            error: 'Invalid JSON returned from /models endpoint',
            details: text.slice(0, 400),
          },
        };
      }
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      const errorObj = err as { name?: string; message?: string; cause?: { code?: string } };
      const code = errorObj?.cause?.code ?? errorObj?.name;
      return {
        status: 502,
        ok: false,
        body: {
          error: errorObj?.message ?? 'Failed to fetch models',
          code,
          advice: buildTroubleshootingAdvice(null, code, validated.url, this.envKeyVar),
        },
      };
    }
  }

  protected buildChatPayload(req: ProviderChatRequest): Record<string, unknown> {
    const model = req.model ?? '';
    const disallowSampling = modelDisallowsSamplingParams(model);
    const payload: Record<string, unknown> = {
      model,
      messages: req.messages,
      stream: req.stream !== false,
    };
    if (!disallowSampling && typeof req.temperature === 'number') payload.temperature = req.temperature;
    if (typeof req.maxTokens === 'number' && req.maxTokens > 0) payload.max_tokens = req.maxTokens;
    if (!disallowSampling && typeof req.topP === 'number') payload.top_p = req.topP;
    if (typeof req.seed === 'number') payload.seed = req.seed;
    if (req.webSearch && req.webSearch !== 'none') {
      const size = req.webSearch === 'low' ? 'low' : req.webSearch === 'high' ? 'high' : 'medium';
      payload.web_search_options = { search_context_size: size };
    }
    if (req.extraParams && typeof req.extraParams === 'object' && !Array.isArray(req.extraParams)) {
      for (const [k, v] of Object.entries(req.extraParams)) {
        if (k.trim()) {
          payload[k.trim()] = v;
        }
      }
    }
    if (payload.stream) {
      payload.stream_options = { include_usage: true };
    }
    return payload;
  }

  async chat(req: ProviderChatRequest, res: Response, abortSignal: AbortSignal): Promise<void> {
    if (!req.model || !Array.isArray(req.messages)) {
      res.status(400).json({ error: 'model and messages are required' });
      return;
    }

    const candidateUrl = this.resolveBaseUrl(req.baseUrl);
    const validated = validateUpstreamUrl(candidateUrl);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const apiKey = this.resolveApiKey(req.apiKey);
    if (this.requiresApiKey && !apiKey) {
      res.status(401).json({
        error: `${this.label} requires an API key.`,
        advice: `Set ${this.envKeyVar} in .env or enter an API key in Provider Settings.`,
      });
      return;
    }

    const headers = this.buildHeaders(apiKey, req.headers);
    const payload = this.buildChatPayload(req);
    const timeoutMs = Math.min(Math.max(req.timeoutMs ?? 300000, 1000), 600000);
    const localController = new AbortController();
    const onExternalAbort = () => localController.abort();
    abortSignal.addEventListener('abort', onExternalAbort);
    const timeoutId = setTimeout(() => localController.abort(), timeoutMs);

    try {
      let upstream = await fetch(`${validated.url}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: localController.signal,
      });

      if (!upstream.ok && upstream.status === 400) {
        const errorText = await upstream.text();
        if (stripUnsupportedParamsOn400(payload, errorText)) {
          upstream = await fetch(`${validated.url}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal: localController.signal,
          });
        } else {
          clearTimeout(timeoutId);
          res.status(upstream.status).json({
            error: `Upstream API error (${upstream.status})`,
            details: errorText.slice(0, 1200),
            advice: buildTroubleshootingAdvice(upstream.status, undefined, validated.url, this.envKeyVar),
          });
          return;
        }
      }

      if (!upstream.ok) {
        clearTimeout(timeoutId);
        const errorText = await upstream.text();
        res.status(upstream.status).json({
          error: `Upstream API error (${upstream.status})`,
          details: errorText.slice(0, 1200),
          advice: buildTroubleshootingAdvice(upstream.status, undefined, validated.url, this.envKeyVar),
        });
        return;
      }

      const contentType = upstream.headers.get('content-type') ?? '';
      if (payload.stream && contentType.includes('text/event-stream') && upstream.body) {
        await pipeUpstreamSse(upstream, res, timeoutId, validated.url, this.envKeyVar);
      } else {
        const jsonText = await upstream.text();
        clearTimeout(timeoutId);
        res.setHeader('Content-Type', 'application/json');
        res.send(jsonText);
      }
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      const errObj = err as { name?: string; message?: string; cause?: { code?: string } };
      const code = errObj?.cause?.code ?? errObj?.name;
      const status = code === 'AbortError' ? 504 : 502;
      res.status(status).json({
        error: errObj?.message ?? `Network failure calling ${this.label}`,
        code,
        advice: buildTroubleshootingAdvice(status, code, validated.url, this.envKeyVar),
      });
    } finally {
      abortSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export class LiteLLMClient extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: 'litellm',
      clientClass: 'LiteLLMClient',
      label: 'LiteLLM Proxy',
      envKeyVar: 'LITELLM_API_KEY',
      envUrlVar: 'LITELLM_BASE_URL',
      defaultBaseUrl: 'http://localhost:4100/v1',
      requiresApiKey: false,
      ensureV1Suffix: true,
    });
  }
}

export class LMStudioClient extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: 'lmstudio',
      clientClass: 'LMStudioClient',
      label: 'LM Studio',
      envKeyVar: 'LMSTUDIO_API_KEY',
      envUrlVar: 'LMSTUDIO_BASE_URL',
      defaultBaseUrl: 'http://localhost:1234/v1',
      requiresApiKey: false,
      ensureV1Suffix: true,
    });
  }

  protected override buildChatPayload(req: ProviderChatRequest): Record<string, unknown> {
    const payload = super.buildChatPayload(req);
    // LM Studio older versions reject stream_options on non-OpenAI routes if unsupported; 400 retry handles it cleanly.
    return payload;
  }
}

export class OllamaClient extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: 'ollama',
      clientClass: 'OllamaClient',
      label: 'Ollama Local',
      envKeyVar: 'OLLAMA_API_KEY',
      envUrlVar: 'OLLAMA_BASE_URL',
      defaultBaseUrl: 'http://localhost:11434/v1',
      requiresApiKey: false,
      ensureV1Suffix: true,
    });
  }

  override async listModels(req: ProviderModelsRequest): Promise<ProviderModelsResult> {
    const primary = await super.listModels(req);
    if (primary.ok) return primary;

    // Fallback to native Ollama /api/tags endpoint when /v1/models is unavailable
    const v1Url = this.resolveBaseUrl(req.baseUrl);
    const nativeRoot = v1Url.replace(/\/v1\/?$/, '');
    const validated = validateUpstreamUrl(nativeRoot);
    if (!validated.ok) return primary;

    const apiKey = this.resolveApiKey(req.apiKey);
    const headers = this.buildHeaders(apiKey, req.headers);
    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      Math.min(Math.max(req.timeoutMs ?? 15000, 1000), 60000)
    );

    try {
      const upstream = await fetch(`${validated.url}/api/tags`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (!upstream.ok) return primary;
      const json = (await upstream.json()) as { models?: Array<{ name?: string; model?: string }> };
      const data = (json.models ?? [])
        .map((m) => m.name || m.model || '')
        .filter(Boolean)
        .map((id) => ({ id, object: 'model', owned_by: 'ollama' }));
      return { status: 200, ok: true, body: { data } };
    } catch {
      clearTimeout(timeoutId);
      return primary;
    }
  }
}

export class GroqClient extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: 'groq',
      clientClass: 'GroqClient',
      label: 'Groq Cloud',
      envKeyVar: 'GROQ_API_KEY',
      envUrlVar: 'GROQ_BASE_URL',
      defaultBaseUrl: 'https://api.groq.com/openai/v1',
      requiresApiKey: true,
    });
  }
}

export class OpenAIClient extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: 'openai',
      clientClass: 'OpenAIClient',
      label: 'OpenAI',
      envKeyVar: 'OPENAI_API_KEY',
      envUrlVar: 'OPENAI_BASE_URL',
      defaultBaseUrl: 'https://api.openai.com/v1',
      requiresApiKey: true,
      extraEnvVars: ['OPENAI_ORG_ID'],
    });
  }

  protected override buildHeaders(
    apiKey: string,
    customHeaders?: Record<string, string>
  ): Record<string, string> {
    const headers = super.buildHeaders(apiKey, customHeaders);
    const orgId = readEnv('OPENAI_ORG_ID');
    if (orgId && !headers['OpenAI-Organization'] && !headers['openai-organization']) {
      headers['OpenAI-Organization'] = orgId;
    }
    return headers;
  }
}

export class VLLMClient extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: 'vllm',
      clientClass: 'VLLMClient',
      label: 'vLLM Local',
      envKeyVar: 'VLLM_API_KEY',
      envUrlVar: 'VLLM_BASE_URL',
      defaultBaseUrl: 'http://localhost:8000/v1',
      requiresApiKey: false,
      ensureV1Suffix: true,
    });
  }
}

export class CustomProviderClient extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: 'custom',
      clientClass: 'CustomProviderClient',
      label: 'Custom OpenAI-Compatible',
      envKeyVar: 'CUSTOM_LLM_API_KEY',
      envUrlVar: 'CUSTOM_LLM_BASE_URL',
      defaultBaseUrl: 'https://api.example.com/v1',
      requiresApiKey: false,
    });
  }
}

export class AnthropicClient implements ProviderClient {
  readonly kind: ServerProviderKind = 'anthropic';
  readonly clientClass = 'AnthropicClient';
  readonly label = 'Anthropic Claude';
  private readonly envKeyVar = 'ANTHROPIC_API_KEY';
  private readonly envUrlVar = 'ANTHROPIC_BASE_URL';
  private readonly defaultBaseUrl = 'https://api.anthropic.com/v1';

  private resolveBaseUrl(override?: string): string {
    return normalizeBaseUrl(override?.trim() || readEnv(this.envUrlVar) || this.defaultBaseUrl);
  }

  private resolveApiKey(override?: string): string {
    return override?.trim() || readEnv(this.envKeyVar);
  }

  getStatus(): ProviderEnvStatus {
    const apiKeyConfigured = Boolean(readEnv(this.envKeyVar));
    const baseUrlConfigured = Boolean(readEnv(this.envUrlVar));
    return {
      kind: this.kind,
      clientClass: this.clientClass,
      label: this.label,
      envKeyVar: this.envKeyVar,
      envUrlVar: this.envUrlVar,
      configured: apiKeyConfigured,
      apiKeyConfigured,
      baseUrlConfigured,
      baseUrl: this.resolveBaseUrl(),
      baseUrlSource: baseUrlConfigured ? 'env' : 'default',
      requiresApiKey: true,
      notes: buildStatusNotes(
        apiKeyConfigured,
        baseUrlConfigured,
        this.envKeyVar,
        this.envUrlVar,
        true
      ),
    };
  }

  async listModels(req: ProviderModelsRequest): Promise<ProviderModelsResult> {
    const candidateUrl = this.resolveBaseUrl(req.baseUrl);
    const validated = validateUpstreamUrl(candidateUrl);
    if (!validated.ok) {
      return { status: 400, ok: false, body: { error: validated.error } };
    }
    const apiKey = this.resolveApiKey(req.apiKey);
    if (!apiKey) {
      return {
        status: 200,
        ok: true,
        body: {
          data: [
            { id: 'claude-sonnet-4-20250514', object: 'model', owned_by: 'anthropic' },
            { id: 'claude-3-7-sonnet-latest', object: 'model', owned_by: 'anthropic' },
            { id: 'claude-3-5-haiku-latest', object: 'model', owned_by: 'anthropic' },
          ],
        },
      };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      Math.min(Math.max(req.timeoutMs ?? 15000, 1000), 60000)
    );
    try {
      const upstream = await fetch(`${validated.url}/models`, {
        method: 'GET',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          ...sanitizeHeaders(req.headers),
        },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      const text = await upstream.text();
      if (!upstream.ok) {
        return {
          status: upstream.status,
          ok: false,
          body: {
            error: `Anthropic returned HTTP ${upstream.status}`,
            details: text.slice(0, 800),
            advice: buildTroubleshootingAdvice(upstream.status, undefined, validated.url, this.envKeyVar),
          },
        };
      }
      return { status: 200, ok: true, body: JSON.parse(text) as Record<string, unknown> };
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      const errorObj = err as { name?: string; message?: string; cause?: { code?: string } };
      const code = errorObj?.cause?.code ?? errorObj?.name;
      return {
        status: 502,
        ok: false,
        body: {
          error: errorObj?.message ?? 'Failed to fetch Anthropic models',
          code,
          advice: buildTroubleshootingAdvice(null, code, validated.url, this.envKeyVar),
        },
      };
    }
  }

  async chat(req: ProviderChatRequest, res: Response, abortSignal: AbortSignal): Promise<void> {
    if (!req.model || !Array.isArray(req.messages)) {
      res.status(400).json({ error: 'model and messages are required' });
      return;
    }

    const candidateUrl = this.resolveBaseUrl(req.baseUrl);
    const validated = validateUpstreamUrl(candidateUrl);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const apiKey = this.resolveApiKey(req.apiKey);
    if (!apiKey) {
      res.status(401).json({
        error: 'Anthropic API key is not configured.',
        advice: 'Set ANTHROPIC_API_KEY in .env or enter a key in Provider Settings.',
      });
      return;
    }

    const systemMsg = req.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const anthropicMessages = req.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      }));

    const streamMode = req.stream !== false;
    const payload: Record<string, unknown> = {
      model: req.model,
      max_tokens: typeof req.maxTokens === 'number' && req.maxTokens > 0 ? req.maxTokens : 2048,
      messages: anthropicMessages,
      stream: streamMode,
    };
    if (systemMsg) payload.system = systemMsg;
    if (typeof req.temperature === 'number') payload.temperature = req.temperature;
    if (typeof req.topP === 'number') payload.top_p = req.topP;
    if (req.extraParams && typeof req.extraParams === 'object' && !Array.isArray(req.extraParams)) {
      for (const [k, v] of Object.entries(req.extraParams)) {
        if (k.trim()) payload[k.trim()] = v;
      }
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      ...sanitizeHeaders(req.headers),
    };

    const timeoutMs = Math.min(Math.max(req.timeoutMs ?? 300000, 1000), 600000);
    const localController = new AbortController();
    const onExternalAbort = () => localController.abort();
    abortSignal.addEventListener('abort', onExternalAbort);
    const timeoutId = setTimeout(() => localController.abort(), timeoutMs);

    try {
      const upstream = await fetch(`${validated.url}/messages`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: localController.signal,
      });

      if (!upstream.ok) {
        clearTimeout(timeoutId);
        const errorText = await upstream.text();
        res.status(upstream.status).json({
          error: `Anthropic API error (${upstream.status})`,
          details: errorText.slice(0, 1200),
          advice: buildTroubleshootingAdvice(upstream.status, undefined, validated.url, this.envKeyVar),
        });
        return;
      }

      if (streamMode && upstream.body) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders();

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let inputTokens = 0;
        let outputTokens = 0;

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? '';

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith('data:')) continue;
              const raw = trimmed.slice(5).trim();
              if (!raw || raw === '[DONE]') continue;
              try {
                const evt = JSON.parse(raw) as {
                  type?: string;
                  delta?: { type?: string; text?: string };
                  message?: { usage?: { input_tokens?: number; output_tokens?: number } };
                  usage?: { input_tokens?: number; output_tokens?: number };
                };
                if (evt.message?.usage?.input_tokens) inputTokens = evt.message.usage.input_tokens;
                if (evt.usage?.output_tokens) outputTokens = evt.usage.output_tokens;
                if (evt.type === 'content_block_delta' && evt.delta?.text) {
                  res.write(
                    `data: ${JSON.stringify({
                      id: `anthropic-${Date.now()}`,
                      object: 'chat.completion.chunk',
                      model: req.model,
                      choices: [{ index: 0, delta: { content: evt.delta.text }, finish_reason: null }],
                    })}\n\n`
                  );
                }
              } catch {
                // Skip malformed SSE event line
              }
            }
          }
          clearTimeout(timeoutId);
          res.write(
            `data: ${JSON.stringify({
              id: `anthropic-${Date.now()}`,
              object: 'chat.completion.chunk',
              model: req.model,
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
              usage: {
                prompt_tokens: inputTokens,
                completion_tokens: outputTokens,
                total_tokens: inputTokens + outputTokens,
              },
            })}\n\n`
          );
          res.write('data: [DONE]\n\n');
          res.end();
        } catch (streamErr: unknown) {
          clearTimeout(timeoutId);
          const errObj = streamErr as { name?: string; message?: string };
          if (!res.writableEnded) {
            res.write(
              `data: ${JSON.stringify({
                error: {
                  message: errObj?.message ?? 'Anthropic stream interrupted',
                  code: errObj?.name,
                },
              })}\n\n`
            );
            res.end();
          }
        }
      } else {
        const json = (await upstream.json()) as {
          id?: string;
          model?: string;
          content?: Array<{ type?: string; text?: string }>;
          usage?: { input_tokens?: number; output_tokens?: number };
        };
        clearTimeout(timeoutId);
        const text = (json.content ?? [])
          .filter((c) => c.type === 'text' && typeof c.text === 'string')
          .map((c) => c.text)
          .join('');
        const promptTokens = json.usage?.input_tokens ?? 0;
        const completionTokens = json.usage?.output_tokens ?? 0;
        res.json({
          id: json.id ?? `anthropic-${Date.now()}`,
          object: 'chat.completion',
          model: json.model ?? req.model,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: text },
              finish_reason: 'stop',
            },
          ],
          usage: {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: promptTokens + completionTokens,
          },
        });
      }
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      const errObj = err as { name?: string; message?: string; cause?: { code?: string } };
      const code = errObj?.cause?.code ?? errObj?.name;
      const status = code === 'AbortError' ? 504 : 502;
      res.status(status).json({
        error: errObj?.message ?? 'Network failure calling Anthropic API',
        code,
        advice: buildTroubleshootingAdvice(status, code, validated.url, this.envKeyVar),
      });
    } finally {
      abortSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function createProviderClients(): Record<ServerProviderKind, ProviderClient> {
  return {
    'gemini-builtin': new GeminiClient(),
    openai: new OpenAIClient(),
    anthropic: new AnthropicClient(),
    ollama: new OllamaClient(),
    vllm: new VLLMClient(),
    lmstudio: new LMStudioClient(),
    groq: new GroqClient(),
    litellm: new LiteLLMClient(),
    custom: new CustomProviderClient(),
  };
}

export function getProviderClient(kind: ServerProviderKind): ProviderClient {
  const registry = createProviderClients();
  return registry[kind];
}

export function getAllProviderEnvStatuses(): ProviderEnvStatus[] {
  const registry = createProviderClients();
  return Object.values(registry).map((client) => client.getStatus());
}
