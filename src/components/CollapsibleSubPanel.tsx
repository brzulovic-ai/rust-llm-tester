import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

interface CollapsibleSubPanelProps {
  title: React.ReactNode;
  headerRight?: React.ReactNode;
  defaultOpen?: boolean;
  className?: string;
  bodyClassName?: string;
  style?: React.CSSProperties;
  titleText?: string;
  children: React.ReactNode;
}

export const CollapsibleSubPanel: React.FC<CollapsibleSubPanelProps> = ({
  title,
  headerRight,
  defaultOpen = true,
  className = '',
  bodyClassName = 'space-y-2.5 pt-2.5',
  style,
  titleText,
  children,
}) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const label = typeof title === 'string' ? title : titleText ?? 'section';

  const toggleOpen = () => setIsOpen((prev) => !prev);

  return (
    <div
      data-collapsed={!isOpen ? 'true' : 'false'}
      className={`rounded-lg border p-3 ${className}`.trim()}
      style={{
        borderColor: 'var(--border-subtle)',
        backgroundColor: 'var(--bg-elevated)',
        ...style,
      }}
    >
      <div
        onDoubleClick={toggleOpen}
        title="Double-click to hide or show"
        className="flex flex-wrap items-center justify-between gap-2 select-none cursor-pointer"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={toggleOpen}
            onDoubleClick={(e) => e.stopPropagation()}
            aria-expanded={isOpen}
            aria-label={`Toggle ${label}`}
            className="p-0.5 rounded hover:opacity-80 cursor-pointer shrink-0"
            style={{ color: 'var(--text-muted)' }}
          >
            {isOpen ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
          <div className="min-w-0">{title}</div>
        </div>

        {headerRight && (
          <div
            onDoubleClick={(e) => e.stopPropagation()}
            className="flex items-center gap-1.5 shrink-0"
          >
            {headerRight}
          </div>
        )}
      </div>

      {isOpen && <div className={bodyClassName}>{children}</div>}
    </div>
  );
};
