import React from 'react';
import { Info } from 'lucide-react';
import type { ProviderEnvStatus } from '../types/benchmark';

interface ProviderEnvBadgeProps {
  status?: ProviderEnvStatus;
  compact?: boolean;
}

export const ProviderEnvBadge: React.FC<ProviderEnvBadgeProps> = ({ status, compact = false }) => {
  if (!status) {
    return (
      <span
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono whitespace-nowrap"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-surface)',
          color: 'var(--text-muted)',
        }}
        title="Server .env status unavailable"
      >
        <Info className="w-2.5 h-2.5 shrink-0" />
        <span>.env ?</span>
      </span>
    );
  }

  const isLoaded = status.configured;
  const tooltip = `${status.clientClass} · ${status.notes}`;

  return (
    <span
      data-testid={`env-badge-${status.kind}`}
      title={tooltip}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono font-medium whitespace-nowrap"
      style={{
        borderColor: isLoaded ? 'var(--status-success)' : 'var(--border-subtle)',
        backgroundColor: isLoaded ? 'color-mix(in srgb, var(--status-success) 12%, transparent)' : 'var(--bg-surface)',
        color: isLoaded ? 'var(--status-success)' : 'var(--text-muted)',
      }}
    >
      <Info className="w-2.5 h-2.5 shrink-0" />
      <span>
        {compact
          ? isLoaded
            ? '.env'
            : 'no .env'
          : isLoaded
          ? `.env loaded`
          : `.env unset`}
      </span>
    </span>
  );
};

interface ProviderEnvBannerProps {
  status?: ProviderEnvStatus;
  currentBaseUrl?: string;
  onApplyEnvUrl?: (url: string) => void;
}

export const ProviderEnvBanner: React.FC<ProviderEnvBannerProps> = ({
  status,
  currentBaseUrl,
  onApplyEnvUrl,
}) => {
  if (!status) return null;

  const canApplyUrl =
    status.baseUrlConfigured &&
    status.baseUrl &&
    currentBaseUrl !== undefined &&
    status.kind !== 'gemini-builtin' &&
    currentBaseUrl.trim().replace(/\/+$/, '') !== status.baseUrl.trim().replace(/\/+$/, '');

  return (
    <div
      data-testid={`env-info-${status.kind}`}
      className="rounded border px-2.5 py-2 text-[11px] flex items-start justify-between gap-2"
      style={{
        borderColor: status.configured ? 'var(--status-success)' : 'var(--border-subtle)',
        backgroundColor: status.configured
          ? 'color-mix(in srgb, var(--status-success) 8%, transparent)'
          : 'var(--bg-canvas)',
        color: 'var(--text-secondary)',
      }}
    >
      <div className="flex items-start gap-2 min-w-0">
        <Info
          className="w-3.5 h-3.5 shrink-0 mt-0.5"
          style={{ color: status.configured ? 'var(--status-success)' : 'var(--text-muted)' }}
        />
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
              {status.clientClass}
            </span>
            <ProviderEnvBadge status={status} compact />
          </div>
          <div className="leading-snug" style={{ color: 'var(--text-muted)' }}>
            {status.notes}
            {status.apiKeyConfigured ? ' (secret stays on server)' : ''}
          </div>
        </div>
      </div>

      {canApplyUrl && onApplyEnvUrl && (
        <button
          type="button"
          onClick={() => onApplyEnvUrl(status.baseUrl)}
          className="px-2 py-1 rounded border text-[10px] font-medium cursor-pointer whitespace-nowrap shrink-0"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-surface)',
            color: 'var(--accent-primary)',
          }}
        >
          Use .env URL
        </button>
      )}
    </div>
  );
};
