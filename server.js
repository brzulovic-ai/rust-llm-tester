// server.ts
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

// server/providerClients.ts
import { GoogleGenAI } from "@google/genai";
var KNOWN_PROVIDER_KINDS = /* @__PURE__ */ new Set([
  "gemini-builtin",
  "openai",
  "anthropic",
  "ollama",
  "vllm",
  "lmstudio",
  "groq",
  "litellm",
  "custom"
]);
function isServerProviderKind(value) {
  return KNOWN_PROVIDER_KINDS.has(value);
}
function normalizeBaseUrl(raw) {
  return raw.trim().replace(/\/+$/, "");
}
function readEnv(name) {
  if (!name) return "";
  const raw = process.env[name];
  if (!raw) return "";
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "MY_GEMINI_API_KEY" || trimmed === "MY_APP_URL" || trimmed === "your-api-key-here") {
    return "";
  }
  return trimmed;
}
function validateUpstreamUrl(rawUrl) {
  const trimmed = normalizeBaseUrl(rawUrl);
  if (!trimmed) {
    return { ok: false, error: "Provider base URL is empty." };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: `Invalid URL format: "${trimmed}".` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: `Unsupported protocol "${parsed.protocol}". Use http:// or https://.` };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "169.254.169.254" || hostname === "metadata.google.internal" || hostname === "metadata" || hostname === "[::ffff:169.254.169.254]") {
    return { ok: false, error: "Blocked metadata endpoint URL." };
  }
  return { ok: true, url: trimmed };
}
function modelDisallowsSamplingParams(modelName) {
  const clean = (modelName.trim().toLowerCase().split("/").pop() ?? "").trim();
  return clean === "o1" || clean.startsWith("o1-") || clean === "o3" || clean.startsWith("o3-") || clean === "o4" || clean.startsWith("o4-") || clean === "gpt-5" || clean.startsWith("gpt-5-") || clean.startsWith("gpt-5.") || clean === "deepseek-reasoner";
}
function stripUnsupportedParamsOn400(payload, errorText) {
  const lower = errorText.toLowerCase();
  let changed = false;
  const mentionsTemp = lower.includes("temperature") || lower.includes("sampling") || lower.includes("unsupported") && lower.includes("parameter");
  const mentionsTopP = lower.includes("top_p") || lower.includes("topp");
  const mentionsMaxTokens = lower.includes("max_tokens") && (lower.includes("max_completion_tokens") || lower.includes("unsupported") || lower.includes("not supported"));
  const mentionsWebSearch = lower.includes("web_search") || lower.includes("search_context_size") || lower.includes("tools") && (lower.includes("unsupported") || lower.includes("not supported") || lower.includes("unknown"));
  if ((mentionsTemp || mentionsTopP) && "temperature" in payload) {
    delete payload.temperature;
    changed = true;
  }
  if ((mentionsTemp || mentionsTopP) && "top_p" in payload) {
    delete payload.top_p;
    changed = true;
  }
  if ((mentionsTemp || mentionsTopP) && "topP" in payload) {
    delete payload.topP;
    changed = true;
  }
  if (mentionsMaxTokens && typeof payload.max_tokens === "number") {
    payload.max_completion_tokens = payload.max_tokens;
    delete payload.max_tokens;
    changed = true;
  }
  if (mentionsWebSearch && "web_search_options" in payload) {
    delete payload.web_search_options;
    changed = true;
  }
  if (mentionsWebSearch && "web_search" in payload) {
    delete payload.web_search;
    changed = true;
  }
  if (mentionsWebSearch && "tools" in payload) {
    delete payload.tools;
    changed = true;
  }
  return changed;
}
function buildTroubleshootingAdvice(status, code, baseUrl, envKeyVar) {
  if (code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "ECONNRESET") {
    return `Unable to reach ${baseUrl}. Ensure the server is running and accessible from this host. For local Ollama/LM Studio on your machine, enable "Direct Browser Mode" in Provider Settings.`;
  }
  if (code === "AbortError" || status === 504 || status === 408) {
    return "Request timed out before completion. Increase the timeout budget in Configuration (up to 600s for deep reasoning or local models) or test a smaller prompt.";
  }
  if (status === 401 || status === 403) {
    return envKeyVar ? `Authentication rejected. Set ${envKeyVar} in .env or enter a valid Bearer token / API key in Provider Settings.` : "Authentication rejected. Verify your API key or custom Authorization header for this provider.";
  }
  if (status === 404) {
    return `Endpoint or model not found at ${baseUrl}. Confirm the base URL includes /v1 (e.g., https://api.openai.com/v1) and the model ID exists.`;
  }
  if (status === 429) {
    return "Rate limit exceeded (429). Reduce parallel worker concurrency or wait before retrying.";
  }
  if (status && status >= 500) {
    return `Upstream provider error (HTTP ${status}). Retry the request or check provider status.`;
  }
  return "Check network connectivity, CORS settings, and provider base URL.";
}
function sanitizeHeaders(input) {
  const out = {};
  if (!input || typeof input !== "object") return out;
  for (const [k, v] of Object.entries(input)) {
    const key = k.trim();
    if (!key || typeof v !== "string") continue;
    if (/[\r\n]/.test(key) || /[\r\n]/.test(v)) continue;
    out[key] = v;
  }
  return out;
}
function buildStatusNotes(apiKeyConfigured, baseUrlConfigured, envKeyVar, envUrlVar, requiresApiKey, extraEnvVars = []) {
  const loaded = [];
  if (apiKeyConfigured) loaded.push(envKeyVar);
  if (baseUrlConfigured && envUrlVar) loaded.push(envUrlVar);
  for (const extra of extraEnvVars) {
    if (readEnv(extra)) loaded.push(extra);
  }
  if (loaded.length > 0) {
    return `Loaded from .env: ${loaded.join(", ")}`;
  }
  const hints = [envKeyVar, ...envUrlVar ? [envUrlVar] : [], ...extraEnvVars].filter(Boolean);
  return requiresApiKey ? `Set ${hints.join(" / ")} in .env` : `Optional .env vars: ${hints.join(", ")}`;
}
async function pipeUpstreamSse(upstream, res, timeoutId, baseUrl, envKeyVar) {
  if (!upstream.body) {
    clearTimeout(timeoutId);
    res.end();
    return;
  }
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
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
  } catch (streamErr) {
    clearTimeout(timeoutId);
    const errObj = streamErr;
    if (!res.writableEnded) {
      const errorEvent = JSON.stringify({
        error: {
          message: errObj?.message ?? "Stream interrupted",
          code: errObj?.name,
          advice: buildTroubleshootingAdvice(504, errObj?.name, baseUrl, envKeyVar)
        }
      });
      res.write(`data: ${errorEvent}

`);
      res.end();
    }
  }
}
var GeminiClient = class {
  constructor() {
    this.kind = "gemini-builtin";
    this.clientClass = "GeminiClient";
    this.label = "Gemini Server Engine";
    this.envKeyVar = "GEMINI_API_KEY";
  }
  createSdk() {
    const apiKey = readEnv(this.envKeyVar);
    if (!apiKey) return null;
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
  }
  getStatus() {
    const apiKeyConfigured = Boolean(readEnv(this.envKeyVar));
    return {
      kind: this.kind,
      clientClass: this.clientClass,
      label: this.label,
      envKeyVar: this.envKeyVar,
      configured: apiKeyConfigured,
      apiKeyConfigured,
      baseUrlConfigured: false,
      baseUrl: "/api/gemini/chat",
      baseUrlSource: "default",
      requiresApiKey: true,
      notes: buildStatusNotes(apiKeyConfigured, false, this.envKeyVar, void 0, true)
    };
  }
  async listModels() {
    return {
      status: 200,
      ok: true,
      body: {
        data: [
          { id: "gemini-4-hydrogen", object: "model", owned_by: "google" },
          { id: "gemini-3.1-flash-lite", object: "model", owned_by: "google" },
          { id: "gemini-2.5-flash", object: "model", owned_by: "google" },
          { id: "gemini-2.5-pro", object: "model", owned_by: "google" }
        ]
      }
    };
  }
  async chat(req, res, abortSignal) {
    const ai = this.createSdk();
    if (!ai) {
      res.status(503).json({
        error: "GEMINI_API_KEY is not configured on the server.",
        advice: "Configure GEMINI_API_KEY in the Secrets panel / .env or select another provider."
      });
      return;
    }
    const modelName = req.model || "gemini-4-hydrogen";
    const messages = Array.isArray(req.messages) ? req.messages : [];
    const systemMsg = messages.find((m) => m.role === "system")?.content;
    const userPrompt = messages.filter((m) => m.role !== "system").map((m) => m.role === "assistant" ? `Assistant: ${m.content}` : m.content).join("\n\n");
    const streamMode = req.stream !== false;
    const config = {};
    if (systemMsg) config.systemInstruction = systemMsg;
    if (typeof req.seed === "number") config.seed = req.seed;
    if (req.webSearch && req.webSearch !== "none") {
      config.tools = [{ googleSearch: {} }];
    }
    try {
      if (streamMode) {
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders();
        const streamResponse = await ai.models.generateContentStream({
          model: modelName,
          contents: userPrompt,
          config: Object.keys(config).length > 0 ? config : void 0
        });
        let usageMetadata;
        for await (const chunk of streamResponse) {
          if (abortSignal.aborted || res.writableEnded) break;
          const text = chunk.text ?? "";
          if (chunk.usageMetadata) {
            usageMetadata = chunk.usageMetadata;
          }
          if (text) {
            const ssePayload = {
              id: `gemini-${Date.now()}`,
              object: "chat.completion.chunk",
              model: modelName,
              choices: [
                {
                  index: 0,
                  delta: { content: text },
                  finish_reason: null
                }
              ]
            };
            res.write(`data: ${JSON.stringify(ssePayload)}

`);
          }
        }
        if (!res.writableEnded) {
          if (usageMetadata) {
            const finalUsage = {
              id: `gemini-${Date.now()}`,
              object: "chat.completion.chunk",
              model: modelName,
              choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
              usage: {
                prompt_tokens: usageMetadata.promptTokenCount ?? 0,
                completion_tokens: usageMetadata.candidatesTokenCount ?? 0,
                total_tokens: usageMetadata.totalTokenCount ?? 0
              }
            };
            res.write(`data: ${JSON.stringify(finalUsage)}

`);
          }
          res.write("data: [DONE]\n\n");
          res.end();
        }
      } else {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: userPrompt,
          config: Object.keys(config).length > 0 ? config : void 0
        });
        res.json({
          id: `gemini-${Date.now()}`,
          object: "chat.completion",
          model: modelName,
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: response.text ?? "" },
              finish_reason: "stop"
            }
          ],
          usage: {
            prompt_tokens: response.usageMetadata?.promptTokenCount ?? 0,
            completion_tokens: response.usageMetadata?.candidatesTokenCount ?? 0,
            total_tokens: response.usageMetadata?.totalTokenCount ?? 0
          }
        });
      }
    } catch (err) {
      const errObj = err;
      const status = errObj?.status ?? 500;
      const errorPayload = {
        error: errObj?.message ?? "Gemini generation failed",
        advice: status === 404 ? `Model "${modelName}" was not found. Try gemini-4-hydrogen or gemini-3.1-flash-lite.` : status === 429 ? "Quota or rate limit reached. Reduce concurrency or switch models." : "Verify server Gemini configuration or retry."
      };
      if (res.headersSent) {
        res.write(`data: ${JSON.stringify({ error: errorPayload })}

`);
        res.end();
      } else {
        res.status(status).json(errorPayload);
      }
    }
  }
};
var OpenAICompatibleClient = class {
  constructor(opts) {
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
  resolveBaseUrl(override) {
    const raw = override?.trim() || readEnv(this.envUrlVar) || this.defaultBaseUrl;
    let normalized = normalizeBaseUrl(raw);
    if (this.ensureV1Suffix && normalized && !normalized.endsWith("/v1") && !normalized.includes("/openai/v1")) {
      normalized = `${normalized}/v1`;
    }
    return normalized;
  }
  resolveApiKey(override) {
    return override?.trim() || readEnv(this.envKeyVar);
  }
  buildHeaders(apiKey, customHeaders) {
    const headers = {
      "Content-Type": "application/json",
      ...sanitizeHeaders(customHeaders)
    };
    if (apiKey && !headers["Authorization"] && !headers["authorization"]) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }
    return headers;
  }
  getStatus() {
    const apiKeyConfigured = Boolean(readEnv(this.envKeyVar));
    const envUrl = readEnv(this.envUrlVar);
    const baseUrlConfigured = Boolean(envUrl);
    const baseUrl = this.resolveBaseUrl();
    const configured = this.requiresApiKey ? apiKeyConfigured : apiKeyConfigured || baseUrlConfigured;
    return {
      kind: this.kind,
      clientClass: this.clientClass,
      label: this.label,
      envKeyVar: this.envKeyVar,
      envUrlVar: this.envUrlVar,
      extraEnvVars: this.extraEnvVars.length > 0 ? this.extraEnvVars : void 0,
      configured,
      apiKeyConfigured,
      baseUrlConfigured,
      baseUrl,
      baseUrlSource: baseUrlConfigured ? "env" : "default",
      requiresApiKey: this.requiresApiKey,
      notes: buildStatusNotes(
        apiKeyConfigured,
        baseUrlConfigured,
        this.envKeyVar,
        this.envUrlVar,
        this.requiresApiKey,
        this.extraEnvVars
      )
    };
  }
  async listModels(req) {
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
      Math.min(Math.max(req.timeoutMs ?? 15e3, 1e3), 6e4)
    );
    try {
      const upstream = await fetch(`${validated.url}/models`, {
        method: "GET",
        headers,
        signal: controller.signal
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
            advice: buildTroubleshootingAdvice(upstream.status, void 0, validated.url, this.envKeyVar)
          }
        };
      }
      try {
        const json = JSON.parse(text);
        return { status: 200, ok: true, body: json };
      } catch {
        return {
          status: 502,
          ok: false,
          body: {
            error: "Invalid JSON returned from /models endpoint",
            details: text.slice(0, 400)
          }
        };
      }
    } catch (err) {
      clearTimeout(timeoutId);
      const errorObj = err;
      const code = errorObj?.cause?.code ?? errorObj?.name;
      return {
        status: 502,
        ok: false,
        body: {
          error: errorObj?.message ?? "Failed to fetch models",
          code,
          advice: buildTroubleshootingAdvice(null, code, validated.url, this.envKeyVar)
        }
      };
    }
  }
  buildChatPayload(req) {
    const model = req.model ?? "";
    const disallowSampling = modelDisallowsSamplingParams(model);
    const payload = {
      model,
      messages: req.messages,
      stream: req.stream !== false
    };
    if (!disallowSampling && typeof req.temperature === "number") payload.temperature = req.temperature;
    if (typeof req.maxTokens === "number" && req.maxTokens > 0) payload.max_tokens = req.maxTokens;
    if (!disallowSampling && typeof req.topP === "number") payload.top_p = req.topP;
    if (typeof req.seed === "number") payload.seed = req.seed;
    if (req.webSearch && req.webSearch !== "none") {
      const size = req.webSearch === "low" ? "low" : req.webSearch === "high" ? "high" : "medium";
      payload.web_search_options = { search_context_size: size };
    }
    if (req.extraParams && typeof req.extraParams === "object" && !Array.isArray(req.extraParams)) {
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
  async chat(req, res, abortSignal) {
    if (!req.model || !Array.isArray(req.messages)) {
      res.status(400).json({ error: "model and messages are required" });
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
        advice: `Set ${this.envKeyVar} in .env or enter an API key in Provider Settings.`
      });
      return;
    }
    const headers = this.buildHeaders(apiKey, req.headers);
    const payload = this.buildChatPayload(req);
    const timeoutMs = Math.min(Math.max(req.timeoutMs ?? 3e5, 1e3), 6e5);
    const localController = new AbortController();
    const onExternalAbort = () => localController.abort();
    abortSignal.addEventListener("abort", onExternalAbort);
    const timeoutId = setTimeout(() => localController.abort(), timeoutMs);
    try {
      let upstream = await fetch(`${validated.url}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: localController.signal
      });
      if (!upstream.ok && upstream.status === 400) {
        const errorText = await upstream.text();
        if (stripUnsupportedParamsOn400(payload, errorText)) {
          upstream = await fetch(`${validated.url}/chat/completions`, {
            method: "POST",
            headers,
            body: JSON.stringify(payload),
            signal: localController.signal
          });
        } else {
          clearTimeout(timeoutId);
          res.status(upstream.status).json({
            error: `Upstream API error (${upstream.status})`,
            details: errorText.slice(0, 1200),
            advice: buildTroubleshootingAdvice(upstream.status, void 0, validated.url, this.envKeyVar)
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
          advice: buildTroubleshootingAdvice(upstream.status, void 0, validated.url, this.envKeyVar)
        });
        return;
      }
      const contentType = upstream.headers.get("content-type") ?? "";
      if (payload.stream && contentType.includes("text/event-stream") && upstream.body) {
        await pipeUpstreamSse(upstream, res, timeoutId, validated.url, this.envKeyVar);
      } else {
        const jsonText = await upstream.text();
        clearTimeout(timeoutId);
        res.setHeader("Content-Type", "application/json");
        res.send(jsonText);
      }
    } catch (err) {
      clearTimeout(timeoutId);
      const errObj = err;
      const code = errObj?.cause?.code ?? errObj?.name;
      const status = code === "AbortError" ? 504 : 502;
      res.status(status).json({
        error: errObj?.message ?? `Network failure calling ${this.label}`,
        code,
        advice: buildTroubleshootingAdvice(status, code, validated.url, this.envKeyVar)
      });
    } finally {
      abortSignal.removeEventListener("abort", onExternalAbort);
    }
  }
};
var LiteLLMClient = class extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: "litellm",
      clientClass: "LiteLLMClient",
      label: "LiteLLM Proxy",
      envKeyVar: "LITELLM_API_KEY",
      envUrlVar: "LITELLM_BASE_URL",
      defaultBaseUrl: "http://localhost:4100/v1",
      requiresApiKey: false,
      ensureV1Suffix: true
    });
  }
};
var LMStudioClient = class extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: "lmstudio",
      clientClass: "LMStudioClient",
      label: "LM Studio",
      envKeyVar: "LMSTUDIO_API_KEY",
      envUrlVar: "LMSTUDIO_BASE_URL",
      defaultBaseUrl: "http://localhost:1234/v1",
      requiresApiKey: false,
      ensureV1Suffix: true
    });
  }
  buildChatPayload(req) {
    const payload = super.buildChatPayload(req);
    return payload;
  }
};
var OllamaClient = class extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: "ollama",
      clientClass: "OllamaClient",
      label: "Ollama Local",
      envKeyVar: "OLLAMA_API_KEY",
      envUrlVar: "OLLAMA_BASE_URL",
      defaultBaseUrl: "http://localhost:11434/v1",
      requiresApiKey: false,
      ensureV1Suffix: true
    });
  }
  async listModels(req) {
    const primary = await super.listModels(req);
    if (primary.ok) return primary;
    const v1Url = this.resolveBaseUrl(req.baseUrl);
    const nativeRoot = v1Url.replace(/\/v1\/?$/, "");
    const validated = validateUpstreamUrl(nativeRoot);
    if (!validated.ok) return primary;
    const apiKey = this.resolveApiKey(req.apiKey);
    const headers = this.buildHeaders(apiKey, req.headers);
    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      Math.min(Math.max(req.timeoutMs ?? 15e3, 1e3), 6e4)
    );
    try {
      const upstream = await fetch(`${validated.url}/api/tags`, {
        method: "GET",
        headers,
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (!upstream.ok) return primary;
      const json = await upstream.json();
      const data = (json.models ?? []).map((m) => m.name || m.model || "").filter(Boolean).map((id) => ({ id, object: "model", owned_by: "ollama" }));
      return { status: 200, ok: true, body: { data } };
    } catch {
      clearTimeout(timeoutId);
      return primary;
    }
  }
};
var GroqClient = class extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: "groq",
      clientClass: "GroqClient",
      label: "Groq Cloud",
      envKeyVar: "GROQ_API_KEY",
      envUrlVar: "GROQ_BASE_URL",
      defaultBaseUrl: "https://api.groq.com/openai/v1",
      requiresApiKey: true
    });
  }
};
var OpenAIClient = class extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: "openai",
      clientClass: "OpenAIClient",
      label: "OpenAI",
      envKeyVar: "OPENAI_API_KEY",
      envUrlVar: "OPENAI_BASE_URL",
      defaultBaseUrl: "https://api.openai.com/v1",
      requiresApiKey: true,
      extraEnvVars: ["OPENAI_ORG_ID"]
    });
  }
  buildHeaders(apiKey, customHeaders) {
    const headers = super.buildHeaders(apiKey, customHeaders);
    const orgId = readEnv("OPENAI_ORG_ID");
    if (orgId && !headers["OpenAI-Organization"] && !headers["openai-organization"]) {
      headers["OpenAI-Organization"] = orgId;
    }
    return headers;
  }
};
var VLLMClient = class extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: "vllm",
      clientClass: "VLLMClient",
      label: "vLLM Local",
      envKeyVar: "VLLM_API_KEY",
      envUrlVar: "VLLM_BASE_URL",
      defaultBaseUrl: "http://localhost:8000/v1",
      requiresApiKey: false,
      ensureV1Suffix: true
    });
  }
};
var CustomProviderClient = class extends OpenAICompatibleClient {
  constructor() {
    super({
      kind: "custom",
      clientClass: "CustomProviderClient",
      label: "Custom OpenAI-Compatible",
      envKeyVar: "CUSTOM_LLM_API_KEY",
      envUrlVar: "CUSTOM_LLM_BASE_URL",
      defaultBaseUrl: "https://api.example.com/v1",
      requiresApiKey: false
    });
  }
};
var AnthropicClient = class {
  constructor() {
    this.kind = "anthropic";
    this.clientClass = "AnthropicClient";
    this.label = "Anthropic Claude";
    this.envKeyVar = "ANTHROPIC_API_KEY";
    this.envUrlVar = "ANTHROPIC_BASE_URL";
    this.defaultBaseUrl = "https://api.anthropic.com/v1";
  }
  resolveBaseUrl(override) {
    return normalizeBaseUrl(override?.trim() || readEnv(this.envUrlVar) || this.defaultBaseUrl);
  }
  resolveApiKey(override) {
    return override?.trim() || readEnv(this.envKeyVar);
  }
  getStatus() {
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
      baseUrlSource: baseUrlConfigured ? "env" : "default",
      requiresApiKey: true,
      notes: buildStatusNotes(
        apiKeyConfigured,
        baseUrlConfigured,
        this.envKeyVar,
        this.envUrlVar,
        true
      )
    };
  }
  async listModels(req) {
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
            { id: "claude-sonnet-4-20250514", object: "model", owned_by: "anthropic" },
            { id: "claude-3-7-sonnet-latest", object: "model", owned_by: "anthropic" },
            { id: "claude-3-5-haiku-latest", object: "model", owned_by: "anthropic" }
          ]
        }
      };
    }
    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      Math.min(Math.max(req.timeoutMs ?? 15e3, 1e3), 6e4)
    );
    try {
      const upstream = await fetch(`${validated.url}/models`, {
        method: "GET",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          ...sanitizeHeaders(req.headers)
        },
        signal: controller.signal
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
            advice: buildTroubleshootingAdvice(upstream.status, void 0, validated.url, this.envKeyVar)
          }
        };
      }
      return { status: 200, ok: true, body: JSON.parse(text) };
    } catch (err) {
      clearTimeout(timeoutId);
      const errorObj = err;
      const code = errorObj?.cause?.code ?? errorObj?.name;
      return {
        status: 502,
        ok: false,
        body: {
          error: errorObj?.message ?? "Failed to fetch Anthropic models",
          code,
          advice: buildTroubleshootingAdvice(null, code, validated.url, this.envKeyVar)
        }
      };
    }
  }
  async chat(req, res, abortSignal) {
    if (!req.model || !Array.isArray(req.messages)) {
      res.status(400).json({ error: "model and messages are required" });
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
        error: "Anthropic API key is not configured.",
        advice: "Set ANTHROPIC_API_KEY in .env or enter a key in Provider Settings."
      });
      return;
    }
    const systemMsg = req.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const anthropicMessages = req.messages.filter((m) => m.role !== "system").map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content
    }));
    const streamMode = req.stream !== false;
    const payload = {
      model: req.model,
      max_tokens: typeof req.maxTokens === "number" && req.maxTokens > 0 ? req.maxTokens : 2048,
      messages: anthropicMessages,
      stream: streamMode
    };
    if (systemMsg) payload.system = systemMsg;
    if (typeof req.temperature === "number") payload.temperature = req.temperature;
    if (typeof req.topP === "number") payload.top_p = req.topP;
    if (req.extraParams && typeof req.extraParams === "object" && !Array.isArray(req.extraParams)) {
      for (const [k, v] of Object.entries(req.extraParams)) {
        if (k.trim()) payload[k.trim()] = v;
      }
    }
    const headers = {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      ...sanitizeHeaders(req.headers)
    };
    const timeoutMs = Math.min(Math.max(req.timeoutMs ?? 3e5, 1e3), 6e5);
    const localController = new AbortController();
    const onExternalAbort = () => localController.abort();
    abortSignal.addEventListener("abort", onExternalAbort);
    const timeoutId = setTimeout(() => localController.abort(), timeoutMs);
    try {
      const upstream = await fetch(`${validated.url}/messages`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: localController.signal
      });
      if (!upstream.ok) {
        clearTimeout(timeoutId);
        const errorText = await upstream.text();
        res.status(upstream.status).json({
          error: `Anthropic API error (${upstream.status})`,
          details: errorText.slice(0, 1200),
          advice: buildTroubleshootingAdvice(upstream.status, void 0, validated.url, this.envKeyVar)
        });
        return;
      }
      if (streamMode && upstream.body) {
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders();
        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let inputTokens = 0;
        let outputTokens = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith("data:")) continue;
              const raw = trimmed.slice(5).trim();
              if (!raw || raw === "[DONE]") continue;
              try {
                const evt = JSON.parse(raw);
                if (evt.message?.usage?.input_tokens) inputTokens = evt.message.usage.input_tokens;
                if (evt.usage?.output_tokens) outputTokens = evt.usage.output_tokens;
                if (evt.type === "content_block_delta" && evt.delta?.text) {
                  res.write(
                    `data: ${JSON.stringify({
                      id: `anthropic-${Date.now()}`,
                      object: "chat.completion.chunk",
                      model: req.model,
                      choices: [{ index: 0, delta: { content: evt.delta.text }, finish_reason: null }]
                    })}

`
                  );
                }
              } catch {
              }
            }
          }
          clearTimeout(timeoutId);
          res.write(
            `data: ${JSON.stringify({
              id: `anthropic-${Date.now()}`,
              object: "chat.completion.chunk",
              model: req.model,
              choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
              usage: {
                prompt_tokens: inputTokens,
                completion_tokens: outputTokens,
                total_tokens: inputTokens + outputTokens
              }
            })}

`
          );
          res.write("data: [DONE]\n\n");
          res.end();
        } catch (streamErr) {
          clearTimeout(timeoutId);
          const errObj = streamErr;
          if (!res.writableEnded) {
            res.write(
              `data: ${JSON.stringify({
                error: {
                  message: errObj?.message ?? "Anthropic stream interrupted",
                  code: errObj?.name
                }
              })}

`
            );
            res.end();
          }
        }
      } else {
        const json = await upstream.json();
        clearTimeout(timeoutId);
        const text = (json.content ?? []).filter((c) => c.type === "text" && typeof c.text === "string").map((c) => c.text).join("");
        const promptTokens = json.usage?.input_tokens ?? 0;
        const completionTokens = json.usage?.output_tokens ?? 0;
        res.json({
          id: json.id ?? `anthropic-${Date.now()}`,
          object: "chat.completion",
          model: json.model ?? req.model,
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: text },
              finish_reason: "stop"
            }
          ],
          usage: {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: promptTokens + completionTokens
          }
        });
      }
    } catch (err) {
      clearTimeout(timeoutId);
      const errObj = err;
      const code = errObj?.cause?.code ?? errObj?.name;
      const status = code === "AbortError" ? 504 : 502;
      res.status(status).json({
        error: errObj?.message ?? "Network failure calling Anthropic API",
        code,
        advice: buildTroubleshootingAdvice(status, code, validated.url, this.envKeyVar)
      });
    } finally {
      abortSignal.removeEventListener("abort", onExternalAbort);
    }
  }
};
function createProviderClients() {
  return {
    "gemini-builtin": new GeminiClient(),
    openai: new OpenAIClient(),
    anthropic: new AnthropicClient(),
    ollama: new OllamaClient(),
    vllm: new VLLMClient(),
    lmstudio: new LMStudioClient(),
    groq: new GroqClient(),
    litellm: new LiteLLMClient(),
    custom: new CustomProviderClient()
  };
}
function getProviderClient(kind) {
  const registry = createProviderClients();
  return registry[kind];
}
function getAllProviderEnvStatuses() {
  const registry = createProviderClients();
  return Object.values(registry).map((client) => client.getStatus());
}

// server.ts
dotenv.config();
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var PORT = process.env.PORT || 3e3;
var HOST = process.env.HOST || "0.0.0.0";
function normalizeBasePath(raw) {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === "/") return "";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}
function detectBasePathFromDist(distIndexPath2) {
  try {
    if (!fs.existsSync(distIndexPath2)) return "";
    const html = fs.readFileSync(distIndexPath2, "utf8");
    const assetDirMatch = html.match(/(?:src|href)=["'](\/[^"'?#]+?)\/assets[^/"']*\/[^"']+["']/i);
    if (assetDirMatch?.[1]) {
      return normalizeBasePath(assetDirMatch[1]);
    }
    const flatEntryMatch = html.match(/(?:src|href)=["'](\/[^"'?#]+?)\/index-[^/"']+\.(?:js|mjs|css)["']/i);
    if (flatEntryMatch?.[1]) {
      return normalizeBasePath(flatEntryMatch[1]);
    }
  } catch {
  }
  return "";
}
function findAssetInDist(distPath2, requestPath) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  const cleanRel = decodedPath.replace(/^\/+/, "");
  if (!cleanRel || cleanRel.includes("\0")) return null;
  const distRoot = path.resolve(distPath2);
  const directCandidate = path.resolve(distRoot, cleanRel);
  if (directCandidate.startsWith(distRoot + path.sep) && fs.existsSync(directCandidate) && fs.statSync(directCandidate).isFile()) {
    return path.relative(distRoot, directCandidate);
  }
  const fileName = path.basename(cleanRel);
  if (!fileName || fileName === "." || fileName === "..") return null;
  try {
    const entries = fs.readdirSync(distRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith("assets")) continue;
      const nestedCandidate = path.resolve(distRoot, entry.name, fileName);
      if (nestedCandidate.startsWith(distRoot + path.sep) && fs.existsSync(nestedCandidate) && fs.statSync(nestedCandidate).isFile()) {
        return path.relative(distRoot, nestedCandidate);
      }
    }
  } catch {
  }
  return null;
}
var distPath = path.join(__dirname, "dist");
var distIndexPath = path.join(distPath, "index.html");
var envBasePath = normalizeBasePath(process.env.APP_BASE_PATH || process.env.VITE_BASE || "");
var APP_BASE_PATH = envBasePath || detectBasePathFromDist(distIndexPath);
var STATIC_EXT_RE = /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|otf|json|xml|txt|wasm)$/i;
async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  if (APP_BASE_PATH) {
    app.use((req, _res, next) => {
      if (req.url === APP_BASE_PATH || req.url.startsWith(`${APP_BASE_PATH}/`) || req.url.startsWith(`${APP_BASE_PATH}?`)) {
        req.url = req.url.slice(APP_BASE_PATH.length) || "/";
        if (!req.url.startsWith("/")) req.url = `/${req.url}`;
      }
      next();
    });
  }
  app.use(express.json({ limit: "50mb" }));
  app.get("/api/health", (_req, res) => {
    const statuses = getAllProviderEnvStatuses();
    const providersConfigured = {};
    for (const s of statuses) {
      providersConfigured[s.kind] = s.configured;
    }
    res.json({
      ok: true,
      geminiConfigured: Boolean(providersConfigured["gemini-builtin"]),
      providersConfigured,
      timestamp: Date.now()
    });
  });
  app.get("/api/providers/status", (_req, res) => {
    res.json({
      providers: getAllProviderEnvStatuses(),
      timestamp: Date.now()
    });
  });
  app.post("/api/providers/:kind/models", async (req, res) => {
    const rawKind = String(req.params.kind ?? "");
    if (!isServerProviderKind(rawKind)) {
      res.status(400).json({ error: `Unsupported provider kind: "${rawKind}"` });
      return;
    }
    const client = getProviderClient(rawKind);
    const body = req.body ?? {};
    const result = await client.listModels(body);
    res.status(result.status).json(result.body);
  });
  app.post("/api/providers/:kind/chat", async (req, res) => {
    const rawKind = String(req.params.kind ?? "");
    if (!isServerProviderKind(rawKind)) {
      res.status(400).json({ error: `Unsupported provider kind: "${rawKind}"` });
      return;
    }
    const client = getProviderClient(rawKind);
    const body = req.body ?? {};
    const controller = new AbortController();
    req.on("close", () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });
    await client.chat(body, res, controller.signal);
  });
  app.post("/api/proxy/models", async (req, res) => {
    const body = req.body ?? {};
    const kind = body.providerKind && isServerProviderKind(body.providerKind) ? body.providerKind : "custom";
    if (!body.baseUrl && kind === "custom") {
      res.status(400).json({ error: "baseUrl is required" });
      return;
    }
    const client = getProviderClient(kind);
    const result = await client.listModels(body);
    res.status(result.status).json(result.body);
  });
  app.post("/api/proxy/chat", async (req, res) => {
    const body = req.body ?? {};
    const kind = body.providerKind && isServerProviderKind(body.providerKind) ? body.providerKind : "custom";
    if (!body.baseUrl && kind === "custom" || !body.model || !Array.isArray(body.messages)) {
      res.status(400).json({ error: "baseUrl, model, and messages are required" });
      return;
    }
    const client = getProviderClient(kind);
    const controller = new AbortController();
    req.on("close", () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });
    await client.chat(body, res, controller.signal);
  });
  app.post("/api/proxy/endpoint", async (req, res) => {
    const body = req.body;
    const validatedTarget = validateUpstreamUrl(body?.endpointUrl ?? "");
    if (!validatedTarget.ok) {
      res.status(400).json({ error: validatedTarget.error });
      return;
    }
    const targetUrl = validatedTarget.url;
    const timeoutMs = Math.min(Math.max(body.timeoutMs ?? 3e5, 1e3), 6e5);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    req.on("close", () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });
    const headers = {
      ...body.headers ?? {}
    };
    if (body.apiKey && !headers["Authorization"] && !headers["authorization"]) {
      headers["Authorization"] = `Bearer ${body.apiKey}`;
    }
    let requestInit;
    if (body.multipart) {
      delete headers["Content-Type"];
      delete headers["content-type"];
      const form = new FormData();
      if (body.fields) {
        for (const [k, v] of Object.entries(body.fields)) {
          if (v !== void 0 && v !== null) {
            form.append(k, String(v));
          }
        }
      }
      if (Array.isArray(body.files)) {
        for (const f of body.files) {
          if (!f?.base64Data) continue;
          const bytes = Buffer.from(f.base64Data, "base64");
          const blob = new Blob([bytes], { type: f.mimeType || "application/octet-stream" });
          form.append(f.fieldName || "file", blob, f.name || "upload.bin");
        }
      }
      requestInit = {
        method: "POST",
        headers,
        body: form,
        signal: controller.signal
      };
    } else {
      if (!headers["Content-Type"] && !headers["content-type"]) {
        headers["Content-Type"] = "application/json";
      }
      requestInit = {
        method: "POST",
        headers,
        body: JSON.stringify(body.jsonBody ?? {}),
        signal: controller.signal
      };
    }
    try {
      let upstream = await fetch(targetUrl, requestInit);
      if (!upstream.ok && upstream.status === 400 && !body.multipart && body.jsonBody) {
        const errorText = await upstream.text();
        const retryJson = { ...body.jsonBody };
        if (stripUnsupportedParamsOn400(retryJson, errorText)) {
          upstream = await fetch(targetUrl, {
            method: "POST",
            headers,
            body: JSON.stringify(retryJson),
            signal: controller.signal
          });
        } else {
          clearTimeout(timeoutId);
          res.status(upstream.status).json({
            error: `Upstream API error (${upstream.status})`,
            details: errorText.slice(0, 1200),
            advice: buildTroubleshootingAdvice(upstream.status, void 0, targetUrl)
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
          advice: buildTroubleshootingAdvice(upstream.status, void 0, targetUrl)
        });
        return;
      }
      const contentType = upstream.headers.get("content-type") ?? "";
      if (contentType.includes("text/event-stream") && upstream.body) {
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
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
        } catch (streamErr) {
          clearTimeout(timeoutId);
          const errObj = streamErr;
          if (!res.writableEnded) {
            const errorEvent = JSON.stringify({
              error: {
                message: errObj?.message ?? "Stream interrupted",
                code: errObj?.name,
                advice: buildTroubleshootingAdvice(504, errObj?.name, targetUrl)
              }
            });
            res.write(`data: ${errorEvent}

`);
            res.end();
          }
        }
      } else if (contentType.startsWith("audio/") || contentType.startsWith("image/") || contentType.includes("application/octet-stream")) {
        const buf = Buffer.from(await upstream.arrayBuffer());
        clearTimeout(timeoutId);
        res.json({
          binaryBase64: buf.toString("base64"),
          mimeType: contentType.split(";")[0].trim() || "application/octet-stream",
          sizeBytes: buf.length
        });
      } else {
        const bodyText = await upstream.text();
        clearTimeout(timeoutId);
        res.setHeader("Content-Type", contentType || "application/json; charset=utf-8");
        res.send(bodyText);
      }
    } catch (err) {
      clearTimeout(timeoutId);
      const errObj = err;
      const code = errObj?.cause?.code ?? errObj?.name;
      const status = code === "AbortError" ? 504 : 502;
      res.status(status).json({
        error: errObj?.message ?? "Network failure calling upstream endpoint",
        code,
        advice: buildTroubleshootingAdvice(status, code, targetUrl)
      });
    }
  });
  app.post("/api/gemini/chat", async (req, res) => {
    const client = getProviderClient("gemini-builtin");
    const body = req.body ?? {};
    const timeoutMs = Math.min(Math.max(body?.timeoutMs ?? 3e5, 1e3), 6e5);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    req.on("close", () => {
      if (!res.writableEnded) controller.abort();
    });
    try {
      await client.chat(body, res, controller.signal);
    } finally {
      clearTimeout(timeoutId);
    }
  });
  app.post("/api/supabase/proxy", async (req, res) => {
    const body = req.body;
    if (!body?.supabaseUrl || !body?.supabaseKey) {
      res.status(400).json({ error: "supabaseUrl and supabaseKey are required" });
      return;
    }
    const validatedSupabase = validateUpstreamUrl(body.supabaseUrl);
    if (!validatedSupabase.ok) {
      res.status(400).json({ error: validatedSupabase.error });
      return;
    }
    const baseUrl = validatedSupabase.url;
    const table = (body.tableName || "benchmark_runs").replace(/[^a-zA-Z0-9_]/g, "");
    const restEndpoint = `${baseUrl}/rest/v1/${table}`;
    const headers = {
      apikey: body.supabaseKey,
      Authorization: `Bearer ${body.supabaseKey}`,
      "Content-Type": "application/json"
    };
    try {
      if (body.action === "test") {
        const resp = await fetch(`${restEndpoint}?select=id&limit=1`, { method: "GET", headers });
        const text = await resp.text();
        res.status(resp.status).json({
          ok: resp.ok,
          status: resp.status,
          message: resp.ok ? `Connected to table "${table}"` : text.slice(0, 400)
        });
        return;
      }
      if (body.action === "push") {
        const resp = await fetch(restEndpoint, {
          method: "POST",
          headers: {
            ...headers,
            Prefer: "resolution=merge-duplicates,return=representation"
          },
          body: JSON.stringify(body.payload)
        });
        const text = await resp.text();
        res.status(resp.status).json({
          ok: resp.ok,
          status: resp.status,
          data: resp.ok ? JSON.parse(text || "[]") : void 0,
          error: resp.ok ? void 0 : text.slice(0, 500)
        });
        return;
      }
      if (body.action === "pull") {
        const resp = await fetch(`${restEndpoint}?select=*&order=created_at.desc&limit=50`, {
          method: "GET",
          headers
        });
        const text = await resp.text();
        res.status(resp.status).json({
          ok: resp.ok,
          status: resp.status,
          data: resp.ok ? JSON.parse(text || "[]") : void 0,
          error: resp.ok ? void 0 : text.slice(0, 500)
        });
        return;
      }
      res.status(400).json({ error: "Invalid action" });
    } catch (err) {
      const errObj = err;
      res.status(502).json({
        ok: false,
        status: 502,
        error: errObj?.message ?? "Supabase network error"
      });
    }
  });
  app.all("/api/*", (_req, res) => {
    res.status(404).json({ error: "API route not found" });
  });
  const publicPath = path.join(__dirname, "public");
  const isCompiledServer = !__filename.endsWith(".ts");
  const shouldServeStatic = process.env.NODE_ENV === "production" || process.env.SERVE_STATIC === "true" || isCompiledServer && fs.existsSync(distIndexPath);
  if (shouldServeStatic) {
    if (fs.existsSync(publicPath)) {
      app.use(express.static(publicPath, { index: false, maxAge: "1h", etag: true }));
    }
    app.use(
      express.static(distPath, {
        index: false,
        etag: true,
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, "/");
          if (/\/assets[^/]*\//.test(normalized)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          } else if (normalized.endsWith("/index.html")) {
            res.setHeader("Cache-Control", "no-cache");
          } else {
            res.setHeader("Cache-Control", "public, max-age=3600");
          }
        }
      })
    );
    app.get("*", (req, res) => {
      if (STATIC_EXT_RE.test(req.path)) {
        const matchedRel = findAssetInDist(distPath, req.path);
        if (matchedRel) {
          const normalizedRel = matchedRel.replace(/\\/g, "/");
          if (/^assets[^/]*\//.test(normalizedRel)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          } else {
            res.setHeader("Cache-Control", "public, max-age=3600");
          }
          res.sendFile(matchedRel, { root: distPath }, (err) => {
            if (err && !res.headersSent) {
              res.status(404).type("text/plain").send("Not Found");
            }
          });
          return;
        }
        res.status(404).type("text/plain").send("Not Found");
        return;
      }
      if (!fs.existsSync(distIndexPath)) {
        res.status(503).type("text/plain").send('Frontend build not found. Run "npm run build" (or "npm run build:cpanel").');
        return;
      }
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile("index.html", { root: distPath }, (err) => {
        if (err && !res.headersSent) {
          res.status(404).type("text/plain").send("Not Found");
        }
      });
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  }
  const parsedPort = Number(PORT);
  if (Number.isNaN(parsedPort)) {
    app.listen(PORT, () => {
      console.log(`LLM Benchmark Workbench listening on socket ${PORT}`);
    });
  } else {
    app.listen(parsedPort, HOST, () => {
      console.log(`LLM Benchmark Workbench listening on http://${HOST}:${parsedPort}`);
    });
  }
}
startServer();
