import React, { useMemo, useState } from 'react';
import {
  Check,
  Maximize2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { ProviderEndpoint, TargetModel } from '../types/benchmark';

interface CatalogEntry {
  provider: ProviderEndpoint;
  modelName: string;
  key: string;
  addedTarget: TargetModel | undefined;
}

interface ModelCatalogManagerProps {
  providers: ProviderEndpoint[];
  activeProvider: ProviderEndpoint | undefined;
  targets: TargetModel[];
  onProvidersChange: (next: ProviderEndpoint[]) => void;
  onTargetsChange: (next: TargetModel[]) => void;
  onDiscoverModels: () => void;
  discoverStatus: string | null;
}

function extractModelPrefix(modelName: string): string {
  const clean = modelName.trim();
  if (!clean) return 'other';
  if (clean.includes('/')) {
    return clean.split('/')[0].toLowerCase();
  }
  const dashIdx = clean.indexOf('-');
  if (dashIdx > 0) {
    return clean.slice(0, dashIdx).toLowerCase();
  }
  const colonIdx = clean.indexOf(':');
  if (colonIdx > 0) {
    return clean.slice(0, colonIdx).toLowerCase();
  }
  return clean.toLowerCase();
}

function matchesMultiTermFilter(text: string, query: string): boolean {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return true;
  const hay = text.toLowerCase();
  const terms = trimmed.split(/\s+/).filter(Boolean);
  return terms.every((term) => hay.includes(term));
}

const PAGE_STEP = 100;

export const ModelCatalogManager: React.FC<ModelCatalogManagerProps> = ({
  providers,
  activeProvider,
  targets,
  onProvidersChange,
  onTargetsChange,
  onDiscoverModels,
  discoverStatus,
}) => {
  const [catalogScope, setCatalogScope] = useState<'provider' | 'all'>('provider');
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogStatusFilter, setCatalogStatusFilter] = useState<'all' | 'available' | 'added'>('all');
  const [catalogPrefix, setCatalogPrefix] = useState<string>('all');
  const [catalogLimit, setCatalogLimit] = useState(PAGE_STEP);

  const [targetQuery, setTargetQuery] = useState('');
  const [targetLimit, setTargetLimit] = useState(PAGE_STEP);
  const [newModelInput, setNewModelInput] = useState('');
  const [expandedModalOpen, setExpandedModalOpen] = useState(false);

  const targetByCompositeKey = useMemo(() => {
    const map = new Map<string, TargetModel>();
    for (const t of targets) {
      map.set(`${t.providerId}::${t.modelName}`, t);
    }
    return map;
  }, [targets]);

  const rawCatalogEntries = useMemo<CatalogEntry[]>(() => {
    const sourceProviders =
      catalogScope === 'provider' && activeProvider ? [activeProvider] : providers;
    const entries: CatalogEntry[] = [];
    const seen = new Set<string>();

    for (const provider of sourceProviders) {
      for (const m of provider.models) {
        const clean = m.trim();
        if (!clean) continue;
        const key = `${provider.id}::${clean}`;
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push({
          provider,
          modelName: clean,
          key,
          addedTarget: targetByCompositeKey.get(key),
        });
      }
      // Include manually added targets for this provider if not yet in provider.models
      for (const t of targets) {
        if (t.providerId !== provider.id) continue;
        const key = `${provider.id}::${t.modelName}`;
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push({
          provider,
          modelName: t.modelName,
          key,
          addedTarget: t,
        });
      }
    }
    return entries;
  }, [catalogScope, activeProvider, providers, targets, targetByCompositeKey]);

  const prefixOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of rawCatalogEntries) {
      const prefix = extractModelPrefix(entry.modelName);
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [rawCatalogEntries]);

  const catalogBySearchAndPrefix = useMemo(
    () =>
      rawCatalogEntries.filter((entry) => {
        if (catalogPrefix !== 'all' && extractModelPrefix(entry.modelName) !== catalogPrefix) {
          return false;
        }
        return matchesMultiTermFilter(
          `${entry.modelName} ${entry.provider.name}`,
          catalogQuery
        );
      }),
    [rawCatalogEntries, catalogPrefix, catalogQuery]
  );

  const catalogCounts = useMemo(() => {
    let added = 0;
    for (const entry of catalogBySearchAndPrefix) {
      if (entry.addedTarget) added += 1;
    }
    return {
      all: catalogBySearchAndPrefix.length,
      added,
      available: catalogBySearchAndPrefix.length - added,
    };
  }, [catalogBySearchAndPrefix]);

  const filteredCatalog = useMemo(
    () =>
      catalogBySearchAndPrefix.filter((entry) => {
        if (catalogStatusFilter === 'available') return !entry.addedTarget;
        if (catalogStatusFilter === 'added') return Boolean(entry.addedTarget);
        return true;
      }),
    [catalogBySearchAndPrefix, catalogStatusFilter]
  );

  const visibleCatalog = filteredCatalog.slice(0, catalogLimit);
  const unaddedFilteredCount = useMemo(
    () => filteredCatalog.filter((entry) => !entry.addedTarget).length,
    [filteredCatalog]
  );
  const addedFilteredCount = useMemo(
    () => filteredCatalog.filter((entry) => Boolean(entry.addedTarget)).length,
    [filteredCatalog]
  );

  const filteredTargets = useMemo(
    () =>
      targets.filter((t) =>
        matchesMultiTermFilter(`${t.modelName} ${t.providerName}`, targetQuery)
      ),
    [targets, targetQuery]
  );
  const visibleTargets = filteredTargets.slice(0, targetLimit);

  const handleToggleCatalogEntry = (entry: CatalogEntry) => {
    if (entry.addedTarget) {
      onTargetsChange(targets.filter((t) => t.id !== entry.addedTarget!.id));
      return;
    }
    onTargetsChange([
      ...targets,
      {
        id: `target-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        providerId: entry.provider.id,
        providerName: entry.provider.name,
        providerKind: entry.provider.kind,
        modelName: entry.modelName,
        enabled: true,
      },
    ]);
  };

  const handleAddAllFiltered = () => {
    const toAdd = filteredCatalog.filter((entry) => !entry.addedTarget);
    if (toAdd.length === 0) return;
    const now = Date.now();
    const created: TargetModel[] = toAdd.map((entry, idx) => ({
      id: `target-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      providerId: entry.provider.id,
      providerName: entry.provider.name,
      providerKind: entry.provider.kind,
      modelName: entry.modelName,
      enabled: true,
    }));
    onTargetsChange([...targets, ...created]);
  };

  const handleRemoveAllFilteredCatalog = () => {
    const removeIds = new Set(
      filteredCatalog
        .map((entry) => entry.addedTarget?.id)
        .filter((id): id is string => Boolean(id))
    );
    if (removeIds.size === 0) return;
    onTargetsChange(targets.filter((t) => !removeIds.has(t.id)));
  };

  const handleManualAddModels = (rawInput: string) => {
    if (!activeProvider) return;
    const names = rawInput
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length === 0) return;

    const nextTargets = [...targets];
    const nextProviderModels = [...activeProvider.models];
    let idxOffset = 0;

    for (const modelName of names) {
      if (!nextProviderModels.includes(modelName)) {
        nextProviderModels.push(modelName);
      }
      const exists = nextTargets.some(
        (t) => t.providerId === activeProvider.id && t.modelName === modelName
      );
      if (!exists) {
        nextTargets.push({
          id: `target-${Date.now()}-${idxOffset++}-${Math.random().toString(36).slice(2, 6)}`,
          providerId: activeProvider.id,
          providerName: activeProvider.name,
          providerKind: activeProvider.kind,
          modelName,
          enabled: true,
        });
      }
    }

    onTargetsChange(nextTargets);
    onProvidersChange(
      providers.map((p) =>
        p.id === activeProvider.id ? { ...p, models: nextProviderModels } : p
      )
    );
    setNewModelInput('');
  };

  const handleBulkToggleFilteredTargets = (enabled: boolean) => {
    const idSet = new Set(filteredTargets.map((t) => t.id));
    onTargetsChange(
      targets.map((t) => (idSet.has(t.id) ? { ...t, enabled } : t))
    );
  };

  const handleRemoveFilteredTargets = () => {
    const idSet = new Set(filteredTargets.map((t) => t.id));
    onTargetsChange(targets.filter((t) => !idSet.has(t.id)));
  };

  const renderCatalogSection = (inModal: boolean) => (
    <div className="space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            Add Models &amp; Catalog
          </span>
          <span className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
            {rawCatalogEntries.length} total
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {activeProvider && activeProvider.kind !== 'gemini-builtin' && (
            <button
              type="button"
              onClick={onDiscoverModels}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--text-primary)',
              }}
            >
              <RefreshCw className="w-3 h-3" />
              <span>Discover Models</span>
            </button>
          )}
          {!inModal && (
            <button
              type="button"
              onClick={() => setExpandedModalOpen(true)}
              aria-label="Expand 800-model catalog browser"
              title="Open spacious two-column catalog & target picker"
              className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--accent-primary)',
              }}
            >
              <Maximize2 className="w-3 h-3" />
              <span>Expand</span>
            </button>
          )}
        </div>
      </div>

      {discoverStatus && (
        <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
          {discoverStatus}
        </div>
      )}

      {/* Search + Family/Prefix Filter */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5">
        <div className="sm:col-span-7 relative flex items-center">
          <Search
            className="w-3.5 h-3.5 absolute left-2 pointer-events-none"
            style={{ color: 'var(--text-muted)' }}
          />
          <input
            type="text"
            aria-label="Filter catalog models"
            value={catalogQuery}
            onChange={(e) => {
              setCatalogQuery(e.target.value);
              setCatalogLimit(PAGE_STEP);
            }}
            placeholder={`Filter ${rawCatalogEntries.length} models (e.g. gpt mini, qwen 32b)...`}
            className="w-full pl-7 pr-7 py-1.5 rounded border font-mono text-[11px]"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--text-primary)',
            }}
          />
          {catalogQuery && (
            <button
              type="button"
              aria-label="Clear catalog filter"
              onClick={() => {
                setCatalogQuery('');
                setCatalogLimit(PAGE_STEP);
              }}
              className="absolute right-1.5 p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <select
          aria-label="Filter catalog by family or prefix"
          value={catalogPrefix}
          onChange={(e) => {
            setCatalogPrefix(e.target.value);
            setCatalogLimit(PAGE_STEP);
          }}
          className="sm:col-span-5 px-2 py-1.5 rounded border text-[11px]"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-surface)',
            color: 'var(--text-primary)',
          }}
        >
          <option value="all">All families ({rawCatalogEntries.length})</option>
          {prefixOptions.map(([prefix, count]) => (
            <option key={prefix} value={prefix}>
              {prefix} ({count})
            </option>
          ))}
        </select>
      </div>

      {/* Scope & Status Segmented Controls */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div
          className="inline-flex items-center p-0.5 rounded border"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
          role="group"
          aria-label="Catalog provider scope"
        >
          <button
            type="button"
            onClick={() => {
              setCatalogScope('provider');
              setCatalogPrefix('all');
              setCatalogLimit(PAGE_STEP);
            }}
            className="px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap"
            style={{
              backgroundColor: catalogScope === 'provider' ? 'var(--accent-soft)' : 'transparent',
              color: catalogScope === 'provider' ? 'var(--accent-primary)' : 'var(--text-muted)',
            }}
          >
            {activeProvider ? activeProvider.name : 'Selected'}
          </button>
          <button
            type="button"
            onClick={() => {
              setCatalogScope('all');
              setCatalogPrefix('all');
              setCatalogLimit(PAGE_STEP);
            }}
            className="px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap"
            style={{
              backgroundColor: catalogScope === 'all' ? 'var(--accent-soft)' : 'transparent',
              color: catalogScope === 'all' ? 'var(--accent-primary)' : 'var(--text-muted)',
            }}
          >
            All Providers
          </button>
        </div>

        <div
          className="inline-flex items-center p-0.5 rounded border"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
          role="group"
          aria-label="Catalog status filter"
        >
          {(
            [
              { id: 'all', label: `All (${catalogCounts.all})` },
              { id: 'available', label: `Available (${catalogCounts.available})` },
              { id: 'added', label: `Added (${catalogCounts.added})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setCatalogStatusFilter(tab.id);
                setCatalogLimit(PAGE_STEP);
              }}
              className="px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap tabular-nums"
              style={{
                backgroundColor: catalogStatusFilter === tab.id ? 'var(--accent-soft)' : 'transparent',
                color: catalogStatusFilter === tab.id ? 'var(--accent-primary)' : 'var(--text-muted)',
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Bulk Filtered Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
          {filteredCatalog.length} matching
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={unaddedFilteredCount === 0}
            onClick={handleAddAllFiltered}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium cursor-pointer disabled:opacity-40 whitespace-nowrap"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--accent-contrast)',
            }}
          >
            <Plus className="w-3 h-3" />
            <span>Add Filtered ({unaddedFilteredCount})</span>
          </button>
          {addedFilteredCount > 0 && (
            <button
              type="button"
              onClick={handleRemoveAllFilteredCatalog}
              className="px-2 py-1 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--status-error)',
              }}
            >
              Remove ({addedFilteredCount})
            </button>
          )}
        </div>
      </div>

      {/* High-Density Scrollable Catalog List */}
      <div
        className={`rounded-lg border divide-y overflow-y-auto ${
          inModal ? 'max-h-[50vh]' : 'max-h-56'
        }`}
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-canvas)',
        }}
      >
        {filteredCatalog.length === 0 ? (
          <div className="p-3 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
            No catalog models match your current filter.
          </div>
        ) : (
          <>
            {visibleCatalog.map((entry) => {
              const isAdded = Boolean(entry.addedTarget);
              return (
                <div
                  key={entry.key}
                  className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className="font-mono text-[11px] truncate"
                      title={entry.modelName}
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {entry.modelName}
                    </div>
                    {catalogScope === 'all' && (
                      <div className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                        {entry.provider.name}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label={
                      isAdded
                        ? `Remove ${entry.modelName} from targets`
                        : `Add ${entry.modelName} to targets`
                    }
                    onClick={() => handleToggleCatalogEntry(entry)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0"
                    style={{
                      borderColor: isAdded ? 'var(--accent-primary)' : 'var(--border-subtle)',
                      backgroundColor: isAdded ? 'var(--accent-soft)' : 'var(--bg-surface)',
                      color: isAdded ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    {isAdded ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Added</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3 h-3" />
                        <span>Add</span>
                      </>
                    )}
                  </button>
                </div>
              );
            })}
            {filteredCatalog.length > visibleCatalog.length && (
              <div className="p-2 text-center">
                <button
                  type="button"
                  onClick={() => setCatalogLimit((prev) => prev + PAGE_STEP)}
                  className="px-3 py-1 rounded border text-[11px] font-medium cursor-pointer"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-surface)',
                    color: 'var(--accent-primary)',
                  }}
                >
                  Show {Math.min(PAGE_STEP, filteredCatalog.length - visibleCatalog.length)} more (
                  {filteredCatalog.length - visibleCatalog.length} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Manual Single or Comma-Separated Add */}
      <div className="flex gap-1.5 pt-1">
        <input
          type="text"
          aria-label="Manual model ID input"
          value={newModelInput}
          onChange={(e) => setNewModelInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleManualAddModels(newModelInput);
            }
          }}
          placeholder="Add model ID or comma-separated IDs..."
          className="flex-1 px-2 py-1 rounded border font-mono text-[11px]"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-surface)',
            color: 'var(--text-primary)',
          }}
        />
        <button
          type="button"
          onClick={() => handleManualAddModels(newModelInput)}
          className="px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0"
          style={{
            backgroundColor: 'var(--accent-primary)',
            color: 'var(--accent-contrast)',
          }}
        >
          Add Target
        </button>
      </div>
    </div>
  );

  const renderTargetsSection = (inModal: boolean) => (
    <div className="space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
        <span>Benchmark Target Models</span>
        <span className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
          {targets.filter((t) => t.enabled).length}/{targets.length} active
        </span>
      </div>

      {/* Target Search & Bulk Controls */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative flex-1 min-w-[140px] flex items-center">
          <Search
            className="w-3 h-3 absolute left-2 pointer-events-none"
            style={{ color: 'var(--text-muted)' }}
          />
          <input
            type="text"
            aria-label="Filter active target models"
            value={targetQuery}
            onChange={(e) => {
              setTargetQuery(e.target.value);
              setTargetLimit(PAGE_STEP);
            }}
            placeholder="Filter targets..."
            className="w-full pl-6 pr-6 py-1 rounded border font-mono text-[11px]"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--text-primary)',
            }}
          />
          {targetQuery && (
            <button
              type="button"
              aria-label="Clear target filter"
              onClick={() => {
                setTargetQuery('');
                setTargetLimit(PAGE_STEP);
              }}
              className="absolute right-1.5 p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={filteredTargets.length === 0}
          onClick={() => handleBulkToggleFilteredTargets(true)}
          className="px-2 py-1 rounded border text-[11px] cursor-pointer disabled:opacity-40 whitespace-nowrap"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-surface)',
            color: 'var(--text-secondary)',
          }}
        >
          Enable
        </button>
        <button
          type="button"
          disabled={filteredTargets.length === 0}
          onClick={() => handleBulkToggleFilteredTargets(false)}
          className="px-2 py-1 rounded border text-[11px] cursor-pointer disabled:opacity-40 whitespace-nowrap"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-surface)',
            color: 'var(--text-secondary)',
          }}
        >
          Disable
        </button>
        {filteredTargets.length > 0 && (
          <button
            type="button"
            onClick={handleRemoveFilteredTargets}
            className="px-2 py-1 rounded border text-[11px] cursor-pointer whitespace-nowrap"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--status-error)',
            }}
          >
            Remove
          </button>
        )}
      </div>

      <div
        className={`rounded-lg border divide-y overflow-y-auto ${
          inModal ? 'max-h-[50vh]' : 'max-h-52'
        }`}
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
      >
        {filteredTargets.length === 0 ? (
          <div className="p-3 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {targets.length === 0
              ? 'No target models added yet. Use Add Models above.'
              : 'No active targets match your filter.'}
          </div>
        ) : (
          <>
            {visibleTargets.map((target) => (
              <div
                key={target.id}
                className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                  <input
                    type="checkbox"
                    checked={target.enabled}
                    onChange={(e) =>
                      onTargetsChange(
                        targets.map((t) =>
                          t.id === target.id ? { ...t, enabled: e.target.checked } : t
                        )
                      )
                    }
                  />
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] truncate" style={{ color: 'var(--text-primary)' }}>
                      {target.modelName}
                    </div>
                    <div className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                      {target.providerName}
                    </div>
                  </div>
                </label>
                <button
                  type="button"
                  onClick={() => onTargetsChange(targets.filter((t) => t.id !== target.id))}
                  aria-label={`Remove ${target.modelName}`}
                  className="p-1 opacity-60 hover:opacity-100 cursor-pointer shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {filteredTargets.length > visibleTargets.length && (
              <div className="p-2 text-center">
                <button
                  type="button"
                  onClick={() => setTargetLimit((prev) => prev + PAGE_STEP)}
                  className="px-3 py-1 rounded border text-[11px] font-medium cursor-pointer"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-surface)',
                    color: 'var(--accent-primary)',
                  }}
                >
                  Show {Math.min(PAGE_STEP, filteredTargets.length - visibleTargets.length)} more (
                  {filteredTargets.length - visibleTargets.length} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      {renderCatalogSection(false)}
      {renderTargetsSection(false)}

      {expandedModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Browse and filter model catalog"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          onClick={() => setExpandedModalOpen(false)}
        >
          <div
            className="w-full max-w-5xl max-h-[88vh] rounded-xl border flex flex-col overflow-hidden"
            style={{
              borderColor: 'var(--border-strong)',
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--text-primary)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="px-5 py-3 border-b flex items-center justify-between gap-4"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-elevated)',
              }}
            >
              <div>
                <h2 className="text-sm font-semibold font-display">
                  Browse &amp; Filter Model Catalog
                </h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Filter discovered models across providers by keyword or family prefix and batch-add benchmark targets.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close model catalog modal"
                onClick={() => setExpandedModalOpen(false)}
                className="p-1.5 rounded border cursor-pointer"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-6 overflow-y-auto">
              <div
                className="rounded-lg border p-4"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-elevated)',
                }}
              >
                {renderCatalogSection(true)}
              </div>
              <div
                className="rounded-lg border p-4"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-elevated)',
                }}
              >
                {renderTargetsSection(true)}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
