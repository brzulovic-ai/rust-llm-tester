import type {
  EndpointFileAttachment,
  ExecutionConfig,
  ProviderEndpoint,
  SystemPromptConfig,
  TargetModel,
} from '../types/benchmark';
import {
  filesForEndpoint,
  formatBytes,
  resolveEndpointUrl,
  shouldUseMultipartUpload,
} from './endpointUtils';
import {
  buildConversationMessages,
  type HistoryMessageInput,
  modelDisallowsSamplingParams,
  parseCustomParamValue,
  resolveSystemPromptForTarget,
} from './executionEngine';

export interface CurlPreviewOptions {
  target: TargetModel | null | undefined;
  provider: ProviderEndpoint | null | undefined;
  prompt: string;
  historyMessages?: HistoryMessageInput[];
  systemPrompt: SystemPromptConfig;
  executionConfig: ExecutionConfig;
  endpointFiles?: EndpointFileAttachment[];
  maskApiKey?: boolean;
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function shouldMaskHeaderValue(headerKey: string): boolean {
  const lower = headerKey.toLowerCase();
  return (
    lower.includes('authorization') ||
    lower.includes('api-key') ||
    lower.includes('apikey') ||
    lower.includes('token') ||
    lower.includes('secret')
  );
}

export function generateCurlPreview(options: CurlPreviewOptions): string {
  const {
    target,
    provider,
    prompt,
    historyMessages,
    systemPrompt,
    executionConfig,
    endpointFiles = [],
    maskApiKey = true,
  } = options;

  if (!target || !provider) {
    return '# Select or enable a target model to preview the generated curl command.';
  }

  const endpointType = executionConfig.endpointType ?? 'chat-completions';
  const act = executionConfig.activeParams ?? {};
  const useCustomHeaders = act.customHeaders !== false;
  const useCustomEndpoint = act.customEndpoint !== false;
  const useStream = act.stream !== false && executionConfig.stream;
  const useTemperature = act.temperature !== false;
  const useTopP = act.topP !== false;
  const useMaxTokens = act.maxTokens !== false;
  const useSeed = act.seed !== false;
  const useTtsVoice = act.ttsVoice !== false;
  const useFiles = act.endpointFiles !== false;
  const useWebSearch = act.webSearch !== false;

  const webSearchMode = executionConfig.webSearch ?? 'none';
  const webSearchContextSize =
    webSearchMode === 'low'
      ? 'low'
      : webSearchMode === 'high'
      ? 'high'
      : webSearchMode !== 'none'
      ? 'medium'
      : undefined;

  const resolvedExtraParams: Record<string, unknown> = {};
  for (const param of executionConfig.extraParams ?? []) {
    if (param.enabled && param.key.trim()) {
      resolvedExtraParams[param.key.trim()] = parseCustomParamValue(param.value);
    }
  }

  const matchedFiles = useFiles ? filesForEndpoint(endpointFiles, endpointType) : [];
  const fileSections =
    (endpointType === 'chat-completions' ||
      endpointType === 'responses' ||
      endpointType === 'embeddings') &&
    matchedFiles.length > 0
      ? matchedFiles
          .map((f) =>
            f.textPreview
              ? `--- Attached File: ${f.name} (${f.mimeType}, ${formatBytes(f.sizeBytes)}) ---\n${f.textPreview}`
              : `[Attached binary file: ${f.name} (${f.mimeType}, ${formatBytes(f.sizeBytes)})]`
          )
          .join('\n\n')
      : '';

  const appliedSystemPrompt = resolveSystemPromptForTarget(target, systemPrompt);
  const { messages, effectivePrompt } = buildConversationMessages({
    appliedSystemPrompt,
    prompt,
    fileSections,
    historyMessages,
    currentTargetModel: target.modelName,
  });

  const disallowSampling = modelDisallowsSamplingParams(target.modelName);
  const effectiveCustomHeaders = useCustomHeaders ? provider.customHeaders : {};

  if (provider.kind === 'gemini-builtin' && endpointType === 'chat-completions') {
    const methodPath = useStream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      target.modelName
    )}:${methodPath}`;

    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const generationConfig: Record<string, unknown> = {
      ...(!disallowSampling && useTemperature ? { temperature: executionConfig.temperature } : {}),
      ...(!disallowSampling && useTopP ? { topP: executionConfig.topP } : {}),
      ...(useMaxTokens && executionConfig.maxTokens > 0
        ? { maxOutputTokens: executionConfig.maxTokens }
        : {}),
      ...(useSeed && typeof executionConfig.seed === 'number'
        ? { seed: executionConfig.seed }
        : {}),
    };

    const geminiPayload: Record<string, unknown> = {
      ...(appliedSystemPrompt
        ? { system_instruction: { parts: [{ text: appliedSystemPrompt }] } }
        : {}),
      contents,
      ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
      ...(useWebSearch && webSearchMode !== 'none' ? { tools: [{ google_search: {} }] } : {}),
      ...resolvedExtraParams,
    };

    const lines = [
      `curl -X POST ${shellSingleQuote(url)}`,
      `  -H 'Content-Type: application/json'`,
      `  -H ${shellSingleQuote(`x-goog-api-key: ${maskApiKey ? '$GEMINI_API_KEY' : provider.apiKey || '$GEMINI_API_KEY'}`)}`,
      `  -d ${shellSingleQuote(JSON.stringify(geminiPayload, null, 2))}`,
    ];
    return lines.join(' \\\n');
  }

  if (provider.kind === 'anthropic' && endpointType === 'chat-completions') {
    const base = provider.baseUrl.trim().replace(/\/+$/, '') || 'https://api.anthropic.com/v1';
    const url = `${base}/messages`;
    const anthropicPayload: Record<string, unknown> = {
      model: target.modelName,
      max_tokens: useMaxTokens && executionConfig.maxTokens > 0 ? executionConfig.maxTokens : 2048,
      stream: useStream,
      ...(appliedSystemPrompt ? { system: appliedSystemPrompt } : {}),
      messages: messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
      ...(!disallowSampling && useTemperature ? { temperature: executionConfig.temperature } : {}),
      ...(!disallowSampling && useTopP ? { top_p: executionConfig.topP } : {}),
      ...resolvedExtraParams,
    };
    const keyVal = maskApiKey ? '$ANTHROPIC_API_KEY' : provider.apiKey || '$ANTHROPIC_API_KEY';
    const lines = [
      `curl -X POST ${shellSingleQuote(url)}`,
      `  -H 'Content-Type: application/json'`,
      `  -H 'anthropic-version: 2023-06-01'`,
      `  -H ${shellSingleQuote(`x-api-key: ${keyVal}`)}`,
      `  -d ${shellSingleQuote(JSON.stringify(anthropicPayload, null, 2))}`,
    ];
    return lines.join(' \\\n');
  }

  const resolvedUrl = resolveEndpointUrl(
    provider.baseUrl,
    endpointType,
    useCustomEndpoint ? executionConfig.customEndpoint : undefined
  );

  const headerLines: string[] = [];
  const useMultipart = shouldUseMultipartUpload(
    endpointType,
    executionConfig.customPayloadMode ?? 'auto',
    matchedFiles
  );

  if (!useMultipart) {
    headerLines.push(`  -H 'Content-Type: application/json'`);
  }

  const hasCustomAuth = Object.keys(effectiveCustomHeaders).some(
    (k) => k.toLowerCase() === 'authorization'
  );
  if (provider.apiKey && !hasCustomAuth) {
    const authToken = maskApiKey ? '$API_KEY' : provider.apiKey;
    headerLines.push(`  -H ${shellSingleQuote(`Authorization: Bearer ${authToken}`)}`);
  }

  for (const [k, v] of Object.entries(effectiveCustomHeaders)) {
    const renderedVal = maskApiKey && shouldMaskHeaderValue(k) ? '***' : v;
    headerLines.push(`  -H ${shellSingleQuote(`${k}: ${renderedVal}`)}`);
  }

  if (useMultipart) {
    const formLines: string[] = [`  -F ${shellSingleQuote(`model=${target.modelName}`)}`];
    if (effectivePrompt.trim()) {
      formLines.push(`  -F ${shellSingleQuote(`prompt=${effectivePrompt.trim()}`)}`);
    }
    for (const f of matchedFiles) {
      const mime = f.mimeType || 'application/octet-stream';
      formLines.push(
        `  -F ${shellSingleQuote(`${f.fieldName || 'file'}=@${f.name};type=${mime}`)}`
      );
    }
    return [
      `curl -X POST ${shellSingleQuote(resolvedUrl)}`,
      ...headerLines,
      ...formLines,
    ].join(' \\\n');
  }

  let body: Record<string, unknown>;
  if (endpointType === 'chat-completions') {
    body = {
      model: target.modelName,
      messages,
      stream: useStream,
      ...(!disallowSampling && useTemperature ? { temperature: executionConfig.temperature } : {}),
      ...(!disallowSampling && useTopP ? { top_p: executionConfig.topP } : {}),
      ...(useMaxTokens && executionConfig.maxTokens > 0
        ? { max_tokens: executionConfig.maxTokens }
        : {}),
      ...(useSeed && typeof executionConfig.seed === 'number'
        ? { seed: executionConfig.seed }
        : {}),
      ...(useWebSearch && webSearchContextSize
        ? { web_search_options: { search_context_size: webSearchContextSize } }
        : {}),
      ...(useStream ? { stream_options: { include_usage: true } } : {}),
      ...resolvedExtraParams,
    };
  } else if (endpointType === 'audio-speech') {
    body = {
      model: target.modelName,
      input: effectivePrompt,
      ...(useTtsVoice ? { voice: executionConfig.ttsVoice || 'alloy' } : {}),
      response_format: 'mp3',
      ...resolvedExtraParams,
    };
  } else if (endpointType === 'embeddings') {
    body = {
      model: target.modelName,
      input: effectivePrompt,
      ...resolvedExtraParams,
    };
  } else if (endpointType === 'responses') {
    const nonSystemItems = messages.filter((m) => m.role !== 'system');
    const responsesInput =
      historyMessages && nonSystemItems.length > 0 ? nonSystemItems : effectivePrompt;
    body = {
      model: target.modelName,
      input: responsesInput,
      ...(appliedSystemPrompt ? { instructions: appliedSystemPrompt } : {}),
      ...(!disallowSampling && useTemperature ? { temperature: executionConfig.temperature } : {}),
      ...(useMaxTokens && executionConfig.maxTokens > 0
        ? { max_output_tokens: executionConfig.maxTokens }
        : {}),
      ...(useWebSearch && webSearchMode !== 'none'
        ? {
            tools: [
              {
                type: 'web_search_preview',
                ...(webSearchContextSize ? { search_context_size: webSearchContextSize } : {}),
              },
            ],
          }
        : {}),
      stream: useStream,
      ...resolvedExtraParams,
    };
  } else {
    body = {
      model: target.modelName,
      input: effectivePrompt,
      messages,
      ...(!disallowSampling && useTemperature ? { temperature: executionConfig.temperature } : {}),
      ...(!disallowSampling && useTopP ? { top_p: executionConfig.topP } : {}),
      ...(useMaxTokens && executionConfig.maxTokens > 0
        ? { max_tokens: executionConfig.maxTokens }
        : {}),
      ...(useWebSearch && webSearchMode !== 'none' ? { web_search: webSearchMode } : {}),
      ...(matchedFiles.length > 0
        ? {
            files: matchedFiles.map((f) => ({
              name: f.name,
              mimeType: f.mimeType,
            })),
          }
        : {}),
      ...resolvedExtraParams,
    };
  }

  return [
    `curl -X POST ${shellSingleQuote(resolvedUrl)}`,
    ...headerLines,
    `  -d ${shellSingleQuote(JSON.stringify(body, null, 2))}`,
  ].join(' \\\n');
}
