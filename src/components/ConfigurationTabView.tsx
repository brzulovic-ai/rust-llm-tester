import React, { useMemo, useState } from 'react';
import {
  Cloud,
  Database,
  FileAudio,
  FileText,
  Layers,
  Paperclip,
  Plus,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  PING_PROBE_PROMPT,
  PROMPT_SUITES,
  SYSTEM_PERSONAS,
  type PersonaCategory,
} from '../data/promptSuites';
import type {
  BenchmarkRunRecord,
  EndpointFileAttachment,
  EndpointPayloadMode,
  EndpointType,
  ExecutionConfig,
  ProviderEndpoint,
  ProviderEnvStatus,
  ProviderKind,
  SupabaseConfig,
  SyncLogEntry,
  SystemPromptConfig,
  TargetModel,
  WebSearchMode,
} from '../types/benchmark';
import {
  ENDPOINT_PRESETS,
  filesForEndpoint,
  formatBytes,
  getEndpointPreset,
  readFileAsAttachment,
} from '../utils/endpointUtils';
import { SUPABASE_TABLE_SQL } from '../utils/supabaseSync';
import { CurlPreviewPanel } from './CurlPreviewPanel';
import { ModelCatalogManager } from './ModelCatalogManager';
import { ProviderEnvBadge, ProviderEnvBanner } from './ProviderEnvBadge';

type ConfigSectionTab =
  | 'overview'
  | 'prompts'
  | 'providers'
  | 'models'
  | 'files'
  | 'history';

interface ConfigurationTabViewProps {
  prompt: string;
  onPromptChange: (val: string) => void;
  selectedSuiteName?: string;
  onSelectSuitePrompt: (
    promptText: string,
    title: string,
    suiteLabel: string,
    recommendedWebSearch?: WebSearchMode
  ) => void;
  onOpenChatFromPrompt?: (promptOverride?: string, titleOverride?: string) => void;
  systemPrompt: SystemPromptConfig;
  onSystemPromptChange: (next: SystemPromptConfig) => void;
  executionConfig: ExecutionConfig;
  onExecutionConfigChange: (next: ExecutionConfig) => void;
  endpointFiles: EndpointFileAttachment[];
  onEndpointFilesChange: (next: EndpointFileAttachment[]) => void;
  providers: ProviderEndpoint[];
  onProvidersChange: (next: ProviderEndpoint[]) => void;
  providerEnvStatuses: Record<string, ProviderEnvStatus>;
  onRefreshProviderEnv: () => void;
  targets: TargetModel[];
  onTargetsChange: (next: TargetModel[]) => void;
  history: BenchmarkRunRecord[];
  onLoadHistoryRun: (run: BenchmarkRunRecord) => void;
  onDeleteHistoryRun: (id: string) => void;
  onClearHistory: () => void;
  onImportJsonFile?: (file: File) => void;
  supabaseConfig: SupabaseConfig;
  onSupabaseConfigChange: (next: SupabaseConfig) => void;
  syncLogs: SyncLogEntry[];
  onTestSupabase: () => void;
  onPushSupabase: () => void;
  onPullSupabase: () => void;
  isSyncing: boolean;
}

const PROVIDER_TEMPLATES: Array<{
  kind: ProviderKind;
  label: string;
  baseUrl: string;
  directBrowser: boolean;
  defaultModel: string;
}> = [
  { kind: 'ollama', label: 'Ollama', baseUrl: 'http://localhost:11434/v1', directBrowser: true, defaultModel: 'llama3.2:latest' },
  { kind: 'lmstudio', label: 'LM Studio', baseUrl: 'http://localhost:1234/v1', directBrowser: true, defaultModel: 'local-model' },
  { kind: 'litellm', label: 'LiteLLM', baseUrl: 'http://localhost:4100/v1', directBrowser: false, defaultModel: 'gpt-4o-mini' },
  { kind: 'vllm', label: 'vLLM', baseUrl: 'http://localhost:8000/v1', directBrowser: false, defaultModel: 'meta-llama/Llama-3.1-8B-Instruct' },
  { kind: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', directBrowser: false, defaultModel: 'llama-3.3-70b-versatile' },
  { kind: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', directBrowser: false, defaultModel: 'gpt-4o-mini' },
  { kind: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', directBrowser: false, defaultModel: 'claude-sonnet-4-20250514' },
  { kind: 'custom', label: 'Custom', baseUrl: 'https://api.example.com/v1', directBrowser: false, defaultModel: 'custom-model' },
];

export const ConfigurationTabView: React.FC<ConfigurationTabViewProps> = ({
  prompt,
  onPromptChange,
  selectedSuiteName,
  onSelectSuitePrompt,
  onOpenChatFromPrompt,
  systemPrompt,
  onSystemPromptChange,
  executionConfig,
  onExecutionConfigChange,
  endpointFiles,
  onEndpointFilesChange,
  providers,
  onProvidersChange,
  providerEnvStatuses,
  onRefreshProviderEnv,
  targets,
  onTargetsChange,
  history,
  onLoadHistoryRun,
  onDeleteHistoryRun,
  onClearHistory,
  onImportJsonFile,
  supabaseConfig,
  onSupabaseConfigChange,
  syncLogs,
  onTestSupabase,
  onPushSupabase,
  onPullSupabase,
  isSyncing,
}) => {
  const [section, setSection] = useState<ConfigSectionTab>('overview');
  const [suiteTab, setSuiteTab] = useState<
    'systems-reasoning' | 'html-games' | 'classic-benchmarks' | 'web-search'
  >('systems-reasoning');
  const [personaCategory, setPersonaCategory] = useState<'all' | PersonaCategory>('all');
  const [selectedProviderId, setSelectedProviderId] = useState<string>(
    () => providers[0]?.id ?? 'provider-gemini-builtin'
  );
  const [discoverStatus, setDiscoverStatus] = useState<string | null>(null);
  const [headerKeyInput, setHeaderKeyInput] = useState('');
  const [headerValInput, setHeaderValInput] = useState('');
  const [uploadScope, setUploadScope] = useState<'current' | EndpointType | 'all'>('current');
  const [uploadFieldName, setUploadFieldName] = useState('file');
  const [fileError, setFileError] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);

  const activeProvider = providers.find((p) => p.id === selectedProviderId) ?? providers[0];
  const activeEnvStatus = activeProvider ? providerEnvStatuses[activeProvider.kind] : undefined;
  const activeEndpointType: EndpointType = executionConfig.endpointType ?? 'chat-completions';
  const activePreset = getEndpointPreset(activeEndpointType);
  const matchedEndpointFiles = filesForEndpoint(endpointFiles, activeEndpointType);

  const envConfiguredCount = useMemo(
    () => Object.values(providerEnvStatuses).filter((s) => s.configured).length,
    [providerEnvStatuses]
  );
  const envTotalCount = Object.keys(providerEnvStatuses).length;
  const enabledTargetsCount = targets.filter((t) => t.enabled).length;

  const filteredSuitePrompts = PROMPT_SUITES.filter((s) => s.suite === suiteTab);
  const filteredPersonas =
    personaCategory === 'all'
      ? SYSTEM_PERSONAS
      : SYSTEM_PERSONAS.filter((p) => p.category === personaCategory);

  const updateActiveProvider = (patch: Partial<ProviderEndpoint>) => {
    if (!activeProvider) return;
    onProvidersChange(
      providers.map((p) => (p.id === activeProvider.id ? { ...p, ...patch } : p))
    );
  };

  const handleAddProviderPreset = (tpl: (typeof PROVIDER_TEMPLATES)[number]) => {
    const envStatus = providerEnvStatuses[tpl.kind];
    const newId = `provider-${tpl.kind}-${Date.now().toString(36)}`;
    const created: ProviderEndpoint = {
      id: newId,
      name: `${tpl.label} Endpoint`,
      kind: tpl.kind,
      baseUrl: envStatus?.baseUrlConfigured ? envStatus.baseUrl : tpl.baseUrl,
      apiKey: '',
      customHeaders: {},
      directBrowser: tpl.directBrowser,
      models: [tpl.defaultModel],
    };
    onProvidersChange([...providers, created]);
    setSelectedProviderId(newId);
  };

  const handleDiscoverModels = async () => {
    if (!activeProvider || activeProvider.kind === 'gemini-builtin') return;
    setDiscoverStatus('Discovering models...');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...activeProvider.customHeaders,
      };
      let res: Response;
      if (activeProvider.directBrowser) {
        if (activeProvider.apiKey && !headers['Authorization']) {
          headers['Authorization'] = `Bearer ${activeProvider.apiKey}`;
        }
        res = await fetch(`${activeProvider.baseUrl.replace(/\/+$/, '')}/models`, { headers });
      } else {
        res = await fetch(`/api/providers/${encodeURIComponent(activeProvider.kind)}/models`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            baseUrl: activeProvider.baseUrl,
            apiKey: activeProvider.apiKey,
            headers: activeProvider.customHeaders,
          }),
        });
      }
      const data = (await res.json()) as {
        data?: Array<{ id: string }>;
        models?: Array<{ name?: string; id?: string }>;
        error?: string;
      };
      if (!res.ok) {
        setDiscoverStatus(data.error || `Discovery failed (${res.status})`);
        return;
      }
      const found =
        data.data?.map((m) => m.id) ??
        data.models?.map((m) => m.id || m.name || '').filter(Boolean) ??
        [];
      if (found.length === 0) {
        setDiscoverStatus('No models returned from /models.');
      } else {
        const merged = Array.from(new Set([...activeProvider.models, ...found]));
        updateActiveProvider({ models: merged });
        setDiscoverStatus(`Discovered ${found.length} models.`);
      }
    } catch (err: unknown) {
      setDiscoverStatus((err as { message?: string })?.message || 'Unable to reach /models');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setFileError(null);
    const resolvedScope: EndpointType | 'all' =
      uploadScope === 'current' ? activeEndpointType : uploadScope;
    try {
      const uploaded: EndpointFileAttachment[] = [];
      for (const f of Array.from(fileList)) {
        if (f.size > 35 * 1024 * 1024) {
          setFileError(`Skipped ${f.name}: exceeds 35 MB limit.`);
          continue;
        }
        uploaded.push(await readFileAsAttachment(f, resolvedScope, uploadFieldName));
      }
      if (uploaded.length > 0) {
        onEndpointFilesChange([...endpointFiles, ...uploaded]);
      }
    } catch (err: unknown) {
      setFileError((err as { message?: string })?.message || 'Failed to read selected file');
    } finally {
      e.target.value = '';
    }
  };

  const allEnvStatuses = Object.values(providerEnvStatuses);

  const sectionTabs: Array<{ id: ConfigSectionTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <SlidersHorizontal className="w-3.5 h-3.5" /> },
    { id: 'prompts', label: 'Prompts & Suites', icon: <Sparkles className="w-3.5 h-3.5" /> },
    { id: 'providers', label: 'Providers & .env', icon: <Server className="w-3.5 h-3.5" /> },
    { id: 'models', label: `Models (${enabledTargetsCount}/${targets.length})`, icon: <Layers className="w-3.5 h-3.5" /> },
    { id: 'files', label: `Files & cURL (${matchedEndpointFiles.length})`, icon: <Terminal className="w-3.5 h-3.5" /> },
    { id: 'history', label: `History & Sync (${history.length})`, icon: <Database className="w-3.5 h-3.5" /> },
  ];

  const renderExecutionCard = () => (
    <div
      className="rounded-xl border p-5 space-y-4"
      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
            Execution Engine
          </h3>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Concurrency, endpoint protocol, sampling, and web search settings.
          </p>
        </div>
        <div className="flex gap-1.5">
          {(['parallel', 'sequential'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => onExecutionConfigChange({ ...executionConfig, mode })}
              className="px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer"
              style={{
                borderColor:
                  executionConfig.mode === mode ? 'var(--accent-primary)' : 'var(--border-subtle)',
                backgroundColor:
                  executionConfig.mode === mode ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                color:
                  executionConfig.mode === mode ? 'var(--accent-primary)' : 'var(--text-secondary)',
              }}
            >
              {mode === 'parallel' ? 'Parallel Pool' : 'Sequential'}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <label className="space-y-1">
          <span style={{ color: 'var(--text-muted)' }}>Endpoint Type</span>
          <select
            aria-label="Configuration tab endpoint type"
            value={activeEndpointType}
            onChange={(e) =>
              onExecutionConfigChange({
                ...executionConfig,
                endpointType: e.target.value as EndpointType,
              })
            }
            className="w-full px-2.5 py-2 rounded-lg border text-xs"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
            }}
          >
            {ENDPOINT_PRESETS.map((ep) => (
              <option key={ep.id} value={ep.id}>
                {ep.label} ({ep.pathLabel})
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span style={{ color: 'var(--text-muted)' }}>Web Search</span>
          <select
            aria-label="Configuration tab web search mode"
            value={executionConfig.webSearch ?? 'none'}
            onChange={(e) =>
              onExecutionConfigChange({
                ...executionConfig,
                webSearch: e.target.value as WebSearchMode,
              })
            }
            className="w-full px-2.5 py-2 rounded-lg border text-xs"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="none">None (Disabled)</option>
            <option value="auto">Auto (Provider Default)</option>
            <option value="low">Low (Fast Search)</option>
            <option value="medium">Medium (Balanced)</option>
            <option value="high">High (Deep Search)</option>
            <option value="google-search">Google Search Grounding</option>
          </select>
        </label>

        <label className="space-y-1">
          <span style={{ color: 'var(--text-muted)' }}>Workers (1–100)</span>
          <input
            type="number"
            min={1}
            max={100}
            value={executionConfig.concurrency}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              const clamped = Number.isFinite(parsed)
                ? Math.min(Math.max(Math.round(parsed), 1), 100)
                : 1;
              onExecutionConfigChange({ ...executionConfig, concurrency: clamped });
            }}
            className="w-full px-2.5 py-2 rounded-lg border font-mono text-xs tabular-nums"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
            }}
          />
        </label>

        <label className="space-y-1">
          <span style={{ color: 'var(--text-muted)' }}>Timeout (sec)</span>
          <input
            type="number"
            min={5}
            max={600}
            value={executionConfig.timeoutSec}
            onChange={(e) =>
              onExecutionConfigChange({
                ...executionConfig,
                timeoutSec: Number(e.target.value) || 300,
              })
            }
            className="w-full px-2.5 py-2 rounded-lg border font-mono text-xs tabular-nums"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
            }}
          />
        </label>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs items-end">
        <label className="space-y-1">
          <span style={{ color: 'var(--text-muted)' }}>Temperature</span>
          <input
            type="number"
            step={0.1}
            min={0}
            max={2}
            value={executionConfig.temperature}
            onChange={(e) =>
              onExecutionConfigChange({ ...executionConfig, temperature: Number(e.target.value) })
            }
            className="w-full px-2.5 py-2 rounded-lg border font-mono text-xs tabular-nums"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
            }}
          />
        </label>

        <label className="space-y-1">
          <span style={{ color: 'var(--text-muted)' }}>Max Tokens</span>
          <input
            type="number"
            min={0}
            max={128000}
            value={executionConfig.maxTokens}
            onChange={(e) =>
              onExecutionConfigChange({
                ...executionConfig,
                maxTokens: Number(e.target.value) || 0,
              })
            }
            className="w-full px-2.5 py-2 rounded-lg border font-mono text-xs tabular-nums"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
            }}
          />
        </label>

        <label className="space-y-1">
          <span style={{ color: 'var(--text-muted)' }}>Top P</span>
          <input
            type="number"
            step={0.05}
            min={0}
            max={1}
            value={executionConfig.topP}
            onChange={(e) =>
              onExecutionConfigChange({ ...executionConfig, topP: Number(e.target.value) })
            }
            className="w-full px-2.5 py-2 rounded-lg border font-mono text-xs tabular-nums"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
            }}
          />
        </label>

        <div className="flex items-center gap-4 pb-2">
          <label className="flex items-center gap-2 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={executionConfig.stream}
              onChange={(e) =>
                onExecutionConfigChange({ ...executionConfig, stream: e.target.checked })
              }
            />
            <span>SSE Stream</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={Boolean(executionConfig.randomizeOrder)}
              onChange={(e) =>
                onExecutionConfigChange({ ...executionConfig, randomizeOrder: e.target.checked })
              }
            />
            <span>Random</span>
          </label>
        </div>
      </div>

      {activeEndpointType === 'custom' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <label className="space-y-1">
            <span style={{ color: 'var(--text-muted)' }}>Custom Path or Full URL</span>
            <input
              type="text"
              value={executionConfig.customEndpoint ?? ''}
              onChange={(e) =>
                onExecutionConfigChange({ ...executionConfig, customEndpoint: e.target.value })
              }
              placeholder="/v1/rerank or https://api.example.com/v1/..."
              className="w-full px-2.5 py-2 rounded-lg border font-mono text-xs"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-primary)',
              }}
            />
          </label>
          <label className="space-y-1">
            <span style={{ color: 'var(--text-muted)' }}>Custom Payload Mode</span>
            <select
              value={executionConfig.customPayloadMode ?? 'auto'}
              onChange={(e) =>
                onExecutionConfigChange({
                  ...executionConfig,
                  customPayloadMode: e.target.value as EndpointPayloadMode,
                })
              }
              className="w-full px-2.5 py-2 rounded-lg border text-xs"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="auto">Auto (Multipart if files attached, else JSON)</option>
              <option value="json">JSON Body</option>
              <option value="multipart">Multipart FormData</option>
            </select>
          </label>
        </div>
      )}
    </div>
  );

  const renderPromptCard = () => (
    <div
      className="rounded-xl border p-5 space-y-4"
      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
            Evaluation Prompt &amp; System Directive
          </h3>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {selectedSuiteName ? `Active suite: ${selectedSuiteName}` : 'Custom prompt or pick a benchmark suite preset.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onSelectSuitePrompt(
                PING_PROBE_PROMPT.prompt,
                PING_PROBE_PROMPT.title,
                PING_PROBE_PROMPT.suiteLabel
              )
            }
            className="px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--accent-primary)',
            }}
          >
            Ping
          </button>
          <button
            type="button"
            onClick={() => onOpenChatFromPrompt?.()}
            className="px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
            }}
          >
            Open in Chat
          </button>
          <span className="font-mono text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
            {prompt.length} chars
          </span>
        </div>
      </div>

      <textarea
        value={prompt}
        onChange={(e) => onPromptChange(e.target.value)}
        rows={6}
        placeholder="Enter evaluation prompt..."
        className="w-full rounded-lg border p-3 text-xs leading-relaxed resize-y"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-canvas)',
          color: 'var(--text-primary)',
        }}
      />

      <div className="pt-3 border-t space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer" style={{ color: 'var(--text-primary)' }}>
            <input
              type="checkbox"
              checked={systemPrompt.enabled}
              onChange={(e) =>
                onSystemPromptChange({ ...systemPrompt, enabled: e.target.checked })
              }
            />
            <span>System Prompt Layer</span>
          </label>
          <select
            value={systemPrompt.targetMode}
            onChange={(e) =>
              onSystemPromptChange({
                ...systemPrompt,
                targetMode: e.target.value as 'all' | 'specific',
              })
            }
            className="px-2.5 py-1 rounded-lg border text-xs"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="all">Apply to All Models</option>
            <option value="specific">Specific Models Only</option>
          </select>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'all', label: 'All (9)' },
              { id: 'engineering', label: 'Engineering' },
              { id: 'daily', label: 'Daily Use' },
              { id: 'devops', label: 'DevOps / SRE' },
            ] as const
          ).map((cat) => {
            const selected = personaCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setPersonaCategory(cat.id)}
                className="px-2 py-1 rounded border text-[11px] font-medium cursor-pointer"
                style={{
                  borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  backgroundColor: selected ? 'var(--accent-soft)' : 'transparent',
                  color: selected ? 'var(--accent-primary)' : 'var(--text-muted)',
                }}
              >
                {cat.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {filteredPersonas.map((persona) => {
            const active = systemPrompt.personaId === persona.id && systemPrompt.enabled;
            return (
              <button
                key={persona.id}
                type="button"
                onClick={() =>
                  onSystemPromptChange({
                    ...systemPrompt,
                    enabled: true,
                    personaId: persona.id,
                    content: persona.prompt,
                  })
                }
                title={persona.description}
                className="px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer"
                style={{
                  borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                }}
              >
                {persona.name}
              </button>
            );
          })}
        </div>

        {systemPrompt.enabled && (
          <textarea
            value={systemPrompt.content}
            onChange={(e) =>
              onSystemPromptChange({ ...systemPrompt, personaId: null, content: e.target.value })
            }
            rows={3}
            placeholder="Custom system instructions..."
            className="w-full rounded-lg border p-2.5 text-xs leading-relaxed resize-y"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-canvas)',
              color: 'var(--text-primary)',
            }}
          />
        )}
      </div>
    </div>
  );

  const renderProviderMatrix = () => (
    <div
      className="rounded-xl border p-5 space-y-4"
      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
            Provider Clients &amp; Server .env Status
          </h3>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Dedicated server clients load API keys and base URLs from <span className="font-mono">.env</span> without exposing secrets to the browser.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefreshProviderEnv}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-primary)',
          }}
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh .env</span>
        </button>
      </div>

      {allEnvStatuses.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
          {allEnvStatuses.map((status) => {
            const matchingProvider = providers.find((p) => p.kind === status.kind);
            const selected = activeProvider?.kind === status.kind;
            return (
              <button
                key={status.kind}
                type="button"
                onClick={() => {
                  if (matchingProvider) {
                    setSelectedProviderId(matchingProvider.id);
                    setDiscoverStatus(null);
                  }
                }}
                className="text-left rounded-lg border p-3 space-y-1.5 cursor-pointer transition-colors"
                style={{
                  borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    {status.label}
                  </span>
                  <ProviderEnvBadge status={status} compact />
                </div>
                <div className="text-[11px] font-mono truncate" style={{ color: 'var(--accent-primary)' }}>
                  {status.clientClass}
                </div>
                <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                  {status.notes}
                </div>
                <div className="text-[10px] font-mono truncate" style={{ color: 'var(--text-secondary)' }}>
                  {status.baseUrl}
                  {status.baseUrlSource === 'env' ? ' (.env)' : ''}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Quick Add & Endpoint Editor */}
      <div className="pt-3 border-t space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium mr-1" style={{ color: 'var(--text-muted)' }}>
            Add endpoint:
          </span>
          {PROVIDER_TEMPLATES.map((tpl) => (
            <button
              key={tpl.kind}
              type="button"
              onClick={() => handleAddProviderPreset(tpl)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-secondary)',
              }}
            >
              <Plus className="w-3 h-3" />
              <span>{tpl.label}</span>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-3">
            <label className="block space-y-1 text-xs">
              <span style={{ color: 'var(--text-muted)' }}>Active Endpoint</span>
              <select
                aria-label="Configuration tab select provider"
                value={activeProvider?.id ?? ''}
                onChange={(e) => {
                  setSelectedProviderId(e.target.value);
                  setDiscoverStatus(null);
                }}
                className="w-full px-2.5 py-2 rounded-lg border text-xs"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                }}
              >
                {providers.map((p) => {
                  const env = providerEnvStatuses[p.kind];
                  return (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.kind}){env?.configured ? ' · .env' : ''}
                    </option>
                  );
                })}
              </select>
            </label>

            <ProviderEnvBanner
              status={activeEnvStatus}
              currentBaseUrl={activeProvider?.baseUrl}
              onApplyEnvUrl={(url) => updateActiveProvider({ baseUrl: url })}
            />
          </div>

          {activeProvider && (
            <div className="space-y-3 text-xs">
              {activeProvider.kind !== 'gemini-builtin' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="block space-y-1">
                      <span style={{ color: 'var(--text-muted)' }}>Base URL</span>
                      <input
                        type="text"
                        value={activeProvider.baseUrl}
                        onChange={(e) => updateActiveProvider({ baseUrl: e.target.value })}
                        className="w-full px-2.5 py-2 rounded-lg border font-mono text-xs"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          backgroundColor: 'var(--bg-elevated)',
                          color: 'var(--text-primary)',
                        }}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span style={{ color: 'var(--text-muted)' }}>API Key / Bearer Override</span>
                      <input
                        type="password"
                        value={activeProvider.apiKey}
                        onChange={(e) => updateActiveProvider({ apiKey: e.target.value })}
                        placeholder={
                          activeEnvStatus?.apiKeyConfigured
                            ? `Using .env (${activeEnvStatus.envKeyVar})`
                            : 'sk-... or leave blank for local'
                        }
                        className="w-full px-2.5 py-2 rounded-lg border font-mono text-xs"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          backgroundColor: 'var(--bg-elevated)',
                          color: 'var(--text-primary)',
                        }}
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                      <input
                        type="checkbox"
                        checked={activeProvider.directBrowser}
                        onChange={(e) =>
                          updateActiveProvider({ directBrowser: e.target.checked })
                        }
                      />
                      <span>Direct Browser Mode (bypass server client)</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleDiscoverModels}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Discover Models</span>
                    </button>
                  </div>

                  {discoverStatus && (
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {discoverStatus}
                    </div>
                  )}

                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      placeholder="Custom Header Name"
                      value={headerKeyInput}
                      onChange={(e) => setHeaderKeyInput(e.target.value)}
                      className="flex-1 px-2 py-1.5 rounded border text-[11px] font-mono"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-primary)',
                      }}
                    />
                    <input
                      type="text"
                      placeholder="Value"
                      value={headerValInput}
                      onChange={(e) => setHeaderValInput(e.target.value)}
                      className="flex-1 px-2 py-1.5 rounded border text-[11px] font-mono"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-primary)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!headerKeyInput.trim()) return;
                        updateActiveProvider({
                          customHeaders: {
                            ...activeProvider.customHeaders,
                            [headerKeyInput.trim()]: headerValInput,
                          },
                        });
                        setHeaderKeyInput('');
                        setHeaderValInput('');
                      }}
                      className="px-2.5 py-1.5 rounded border text-[11px] cursor-pointer"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      Add
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  GeminiClient runs strictly on the server using <span className="font-mono">GEMINI_API_KEY</span> from <span className="font-mono">.env</span> / Secrets. Add models in the Models tab to benchmark them in parallel.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div data-testid="configuration-tab-view" className="max-w-7xl mx-auto space-y-5">
      {/* Header Summary Bar */}
      <div
        className="rounded-xl border p-5 flex flex-wrap items-center justify-between gap-4"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
      >
        <div className="space-y-1">
          <h2 className="text-lg font-bold font-display" style={{ color: 'var(--text-primary)' }}>
            Configuration
          </h2>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Spacious workspace for prompts, server provider clients, .env markers, models, files, and cloud sync.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
          <div className="px-3 py-1.5 rounded-lg border" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}>
            <span style={{ color: 'var(--text-muted)' }}>Models: </span>
            <span style={{ color: 'var(--text-primary)' }}>{enabledTargetsCount}/{targets.length}</span>
          </div>
          <div className="px-3 py-1.5 rounded-lg border" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}>
            <span style={{ color: 'var(--text-muted)' }}>Providers: </span>
            <span style={{ color: 'var(--text-primary)' }}>{providers.length}</span>
          </div>
          <div
            className="px-3 py-1.5 rounded-lg border"
            style={{
              borderColor: envConfiguredCount > 0 ? 'var(--status-success)' : 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
            }}
          >
            <span style={{ color: 'var(--text-muted)' }}>.env Loaded: </span>
            <span style={{ color: envConfiguredCount > 0 ? 'var(--status-success)' : 'var(--text-primary)' }}>
              {envConfiguredCount}/{envTotalCount || 9}
            </span>
          </div>
          <div className="px-3 py-1.5 rounded-lg border" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}>
            <span style={{ color: 'var(--text-muted)' }}>Files: </span>
            <span style={{ color: 'var(--text-primary)' }}>{matchedEndpointFiles.length}</span>
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div
        className="flex flex-wrap gap-2 border-b pb-2"
        style={{ borderColor: 'var(--border-subtle)' }}
        role="tablist"
        aria-label="Configuration sections"
      >
        {sectionTabs.map((tab) => {
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSection(tab.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors"
              style={{
                borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
              }}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Section Content */}
      {section === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {renderPromptCard()}
            <div className="space-y-5">
              {renderExecutionCard()}
              <CurlPreviewPanel
                targets={targets}
                providers={providers}
                prompt={prompt}
                systemPrompt={systemPrompt}
                executionConfig={executionConfig}
                endpointFiles={endpointFiles}
                title="Live cURL Preview"
                maxHeightClass="max-h-56"
              />
            </div>
          </div>
          {renderProviderMatrix()}
        </div>
      )}

      {section === 'prompts' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {renderPromptCard()}
          <div
            className="rounded-xl border p-5 space-y-4"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
          >
            <div>
              <h3 className="text-sm font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
                Prompt Test Suites
              </h3>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Select a preset prompt to load it immediately.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'systems-reasoning', label: 'Systems & Reasoning (18)' },
                  { id: 'html-games', label: 'HTML Games (4)' },
                  { id: 'classic-benchmarks', label: 'Classic (5)' },
                  { id: 'web-search', label: 'Internet & Web Search (5)' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSuiteTab(tab.id)}
                  className="px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer"
                  style={{
                    borderColor:
                      suiteTab === tab.id ? 'var(--accent-primary)' : 'var(--border-subtle)',
                    backgroundColor:
                      suiteTab === tab.id ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    color: suiteTab === tab.id ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div
              className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-[26rem] overflow-y-auto pr-1"
            >
              {filteredSuitePrompts.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    onSelectSuitePrompt(
                      item.prompt,
                      item.title,
                      item.suiteLabel,
                      item.recommendedWebSearch
                    )
                  }
                  className="text-left rounded-lg border p-3 hover:opacity-90 cursor-pointer space-y-0.5"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-elevated)',
                  }}
                >
                  <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    {String(item.index).padStart(2, '0')}. {item.title}
                  </div>
                  <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                    {item.category}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {section === 'providers' && renderProviderMatrix()}

      {section === 'models' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              value={activeProvider?.id ?? ''}
              onChange={(e) => {
                setSelectedProviderId(e.target.value);
                setDiscoverStatus(null);
              }}
              className="px-3 py-2 rounded-lg border text-xs"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--text-primary)',
              }}
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.kind})
                </option>
              ))}
            </select>
            <ProviderEnvBadge status={activeEnvStatus} />
          </div>
          <ModelCatalogManager
            providers={providers}
            activeProvider={activeProvider}
            targets={targets}
            onProvidersChange={onProvidersChange}
            onTargetsChange={onTargetsChange}
            onDiscoverModels={handleDiscoverModels}
            discoverStatus={discoverStatus}
          />
        </div>
      )}

      {section === 'files' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <div
            className="rounded-xl border p-5 space-y-4"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
          >
            <div className="flex items-center justify-between">
              <div className="inline-flex items-center gap-2">
                <Paperclip className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
                <h3 className="text-sm font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
                  Endpoint File Manager
                </h3>
              </div>
              <span className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>
                {matchedEndpointFiles.length} active
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span style={{ color: 'var(--text-muted)' }}>Target Scope</span>
                <select
                  value={uploadScope}
                  onChange={(e) =>
                    setUploadScope(e.target.value as 'current' | EndpointType | 'all')
                  }
                  className="w-full px-2.5 py-2 rounded-lg border text-xs"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value="current">Current ({activePreset.pathLabel})</option>
                  <option value="all">All Endpoints</option>
                  {ENDPOINT_PRESETS.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      {ep.pathLabel}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span style={{ color: 'var(--text-muted)' }}>Form Field Name</span>
                <input
                  type="text"
                  value={uploadFieldName}
                  onChange={(e) => setUploadFieldName(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border font-mono text-xs"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>
            </div>

            <div className="flex items-center justify-between">
              <label
                className="relative overflow-hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                }}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Attach File(s)</span>
                <input
                  type="file"
                  multiple
                  accept={activePreset.acceptHint || '*/*'}
                  onChange={handleFileUpload}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                />
              </label>
              {endpointFiles.length > 0 && (
                <button
                  type="button"
                  onClick={() => onEndpointFilesChange([])}
                  className="text-xs hover:underline cursor-pointer"
                  style={{ color: 'var(--status-error)' }}
                >
                  Clear All
                </button>
              )}
            </div>

            {fileError && (
              <p className="text-xs" style={{ color: 'var(--status-error)' }}>
                {fileError}
              </p>
            )}

            {endpointFiles.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                No files attached yet. Attach audio files for /v1/audio/* or text files for context injection.
              </p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {endpointFiles.map((file) => (
                  <div
                    key={file.id}
                    className="rounded-lg border p-2.5 flex items-center justify-between gap-2 text-xs"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-elevated)',
                    }}
                  >
                    <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={file.enabled}
                        onChange={(e) =>
                          onEndpointFilesChange(
                            endpointFiles.map((f) =>
                              f.id === file.id ? { ...f, enabled: e.target.checked } : f
                            )
                          )
                        }
                      />
                      {file.mimeType.startsWith('audio/') ? (
                        <FileAudio className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                      ) : (
                        <FileText className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                      )}
                      <span className="font-mono truncate" style={{ color: 'var(--text-primary)' }}>
                        {file.name}
                      </span>
                    </label>
                    <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {formatBytes(file.sizeBytes)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onEndpointFilesChange(endpointFiles.filter((f) => f.id !== file.id))
                      }
                      className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <CurlPreviewPanel
            targets={targets}
            providers={providers}
            prompt={prompt}
            systemPrompt={systemPrompt}
            executionConfig={executionConfig}
            endpointFiles={endpointFiles}
            title="Live cURL Preview"
            maxHeightClass="max-h-96"
          />
        </div>
      )}

      {section === 'history' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <div
            className="rounded-xl border p-5 space-y-4"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2">
                <Database className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
                <h3 className="text-sm font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
                  Local Runs ({history.length}/50)
                </h3>
              </div>
              <div className="flex items-center gap-3 text-xs">
                {onImportJsonFile && (
                  <label
                    className="relative overflow-hidden inline-flex items-center gap-1 cursor-pointer hover:underline"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import JSON</span>
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onImportJsonFile(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearHistory}
                    className="hover:underline cursor-pointer"
                    style={{ color: 'var(--status-error)' }}
                  >
                    Clear All
                  </button>
                )}
              </div>
            </div>

            {history.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                No saved runs yet. Completed benchmarks are automatically persisted locally.
              </p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border p-3 flex items-center justify-between gap-2 text-xs"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-elevated)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => onLoadHistoryRun(item)}
                      className="text-left min-w-0 flex-1 cursor-pointer hover:opacity-80"
                    >
                      <div className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {item.title}
                      </div>
                      <div className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                        {item.results.length} models · {new Date(item.createdAt).toLocaleString()}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteHistoryRun(item.id)}
                      className="p-1 opacity-60 hover:opacity-100 cursor-pointer"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div
            className="rounded-xl border p-5 space-y-4"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2">
                <Cloud className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
                <h3 className="text-sm font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
                  Supabase PostgreSQL Sync
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(SUPABASE_TABLE_SQL).catch(() => {});
                  setCopiedSql(true);
                  setTimeout(() => setCopiedSql(false), 1500);
                }}
                className="text-xs underline cursor-pointer"
                style={{ color: 'var(--accent-primary)' }}
              >
                {copiedSql ? 'SQL Copied' : 'Copy Table SQL'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span style={{ color: 'var(--text-muted)' }}>Supabase Project URL</span>
                <input
                  type="url"
                  value={supabaseConfig.url}
                  onChange={(e) =>
                    onSupabaseConfigChange({ ...supabaseConfig, url: e.target.value })
                  }
                  placeholder="https://xyz.supabase.co"
                  className="w-full px-2.5 py-2 rounded-lg border font-mono text-xs"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>

              <label className="space-y-1">
                <span style={{ color: 'var(--text-muted)' }}>Anon / Service Key</span>
                <input
                  type="password"
                  value={supabaseConfig.anonKey}
                  onChange={(e) =>
                    onSupabaseConfigChange({ ...supabaseConfig, anonKey: e.target.value })
                  }
                  placeholder="eyJ..."
                  className="w-full px-2.5 py-2 rounded-lg border font-mono text-xs"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onTestSupabase}
                disabled={isSyncing}
                className="px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer disabled:opacity-50"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                }}
              >
                Test Connection
              </button>
              <button
                type="button"
                onClick={onPushSupabase}
                disabled={isSyncing}
                className="px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer disabled:opacity-50"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                }}
              >
                Push Run
              </button>
              <button
                type="button"
                onClick={onPullSupabase}
                disabled={isSyncing}
                className="px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer disabled:opacity-50"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                }}
              >
                Pull Runs
              </button>
            </div>

            <div
              className="rounded-lg border p-3 max-h-40 overflow-y-auto font-mono text-[11px] space-y-1"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)',
              }}
            >
              {syncLogs.length === 0 ? (
                <span style={{ color: 'var(--text-muted)' }}>No sync events logged.</span>
              ) : (
                syncLogs.map((log) => (
                  <div
                    key={log.id}
                    style={{
                      color:
                        log.status === 'success' ? 'var(--status-success)' : 'var(--status-error)',
                    }}
                  >
                    [{new Date(log.timestamp).toLocaleTimeString()}] {log.action.toUpperCase()}:{' '}
                    {log.message}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
