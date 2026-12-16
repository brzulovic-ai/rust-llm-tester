import React, { useMemo, useState } from 'react';
import { Check, Copy, Terminal } from 'lucide-react';
import type {
  EndpointFileAttachment,
  ExecutionConfig,
  ProviderEndpoint,
  SystemPromptConfig,
  TargetModel,
} from '../types/benchmark';
import { generateCurlPreview } from '../utils/curlGenerator';
import type { HistoryMessageInput } from '../utils/executionEngine';

interface CurlPreviewPanelProps {
  targets: TargetModel[];
  providers: ProviderEndpoint[];
  selectedTargetId?: string;
  onSelectedTargetIdChange?: (targetId: string) => void;
  prompt: string;
  historyMessages?: HistoryMessageInput[];
  systemPrompt: SystemPromptConfig;
  executionConfig: ExecutionConfig;
  endpointFiles: EndpointFileAttachment[];
  title?: string;
  maxHeightClass?: string;
}

export const CurlPreviewPanel: React.FC<CurlPreviewPanelProps> = ({
  targets,
  providers,
  selectedTargetId,
  onSelectedTargetIdChange,
  prompt,
  historyMessages,
  systemPrompt,
  executionConfig,
  endpointFiles,
  title = 'Live cURL Preview',
  maxHeightClass = 'max-h-48',
}) => {
  const [internalTargetId, setInternalTargetId] = useState<string>('');
  const [maskApiKey, setMaskApiKey] = useState(true);
  const [copied, setCopied] = useState(false);

  const effectiveTarget = useMemo(() => {
    const requestedId = selectedTargetId || internalTargetId;
    return (
      targets.find((t) => t.id === requestedId) ??
      targets.find((t) => t.enabled) ??
      targets[0] ??
      null
    );
  }, [targets, selectedTargetId, internalTargetId]);

  const effectiveProvider = useMemo(() => {
    if (!effectiveTarget) return providers[0] ?? null;
    return providers.find((p) => p.id === effectiveTarget.providerId) ?? providers[0] ?? null;
  }, [effectiveTarget, providers]);

  const curlCommand = useMemo(
    () =>
      generateCurlPreview({
        target: effectiveTarget,
        provider: effectiveProvider,
        prompt,
        historyMessages,
        systemPrompt,
        executionConfig,
        endpointFiles,
        maskApiKey,
      }),
    [
      effectiveTarget,
      effectiveProvider,
      prompt,
      historyMessages,
      systemPrompt,
      executionConfig,
      endpointFiles,
      maskApiKey,
    ]
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(curlCommand);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted headless contexts
    }
  };

  return (
    <div
      className="rounded-lg border p-3 space-y-2 text-xs"
      style={{
        borderColor: 'var(--border-subtle)',
        backgroundColor: 'var(--bg-elevated)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className="inline-flex items-center gap-1.5 font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          <Terminal className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
          <span>{title}</span>
        </span>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className="inline-flex items-center gap-1 text-[11px] cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
          >
            <input
              type="checkbox"
              aria-label="Mask API key in cURL preview"
              checked={maskApiKey}
              onChange={(e) => setMaskApiKey(e.target.checked)}
            />
            <span>Mask Keys</span>
          </label>

          <button
            type="button"
            onClick={handleCopy}
            aria-label="Copy generated cURL command"
            className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--text-primary)',
            }}
          >
            {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {!selectedTargetId && targets.length > 1 && (
        <select
          aria-label="Preview cURL target model"
          value={effectiveTarget?.id ?? ''}
          onChange={(e) => {
            setInternalTargetId(e.target.value);
            onSelectedTargetIdChange?.(e.target.value);
          }}
          className="w-full px-2 py-1 rounded border text-[11px] font-mono"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-surface)',
            color: 'var(--text-primary)',
          }}
        >
          {targets.slice(0, 200).map((t) => (
            <option key={t.id} value={t.id}>
              {t.modelName} · {t.providerName} {t.enabled ? '' : '(disabled)'}
            </option>
          ))}
        </select>
      )}

      <pre
        aria-label="Generated curl command"
        data-testid="live-curl-preview"
        className={`p-2.5 rounded border font-mono text-[11px] leading-relaxed overflow-auto whitespace-pre-wrap break-all ${maxHeightClass}`}
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--code-bg)',
          color: 'var(--text-primary)',
        }}
      >
        {curlCommand}
      </pre>
    </div>
  );
};
