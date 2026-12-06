import type { ReactNode } from 'react';

interface PanelSwitcherProps<T extends { id: number }> {
  snapshots: T[];
  activeId: number;
  ariaLabel: string;
  onSelect: (id: number) => void;
  renderLabel: (snap: T) => ReactNode;
}

export function PanelSwitcher<T extends { id: number }>({
  snapshots,
  activeId,
  ariaLabel,
  onSelect,
  renderLabel,
}: PanelSwitcherProps<T>) {
  if (snapshots.length <= 1) return null;
  const activeIdx = snapshots.findIndex((s) => s.id === activeId);

  return (
    <div className="panel-switcher-row">
      <div className="filter-strip" role="tablist" aria-label={ariaLabel} style={{ flex: 1 }}>
        {snapshots.map((snap) => (
          <button
            key={snap.id}
            type="button"
            role="tab"
            aria-selected={snap.id === activeId}
            className={`chip ${snap.id === activeId ? 'active' : ''}`}
            onClick={() => onSelect(snap.id)}
          >
            {renderLabel(snap)}
          </button>
        ))}
      </div>

      <div className="panel-nav-arrows">
        <button
          type="button"
          className="panel-arrow-btn"
          aria-label="Papan sebelumnya"
          title="Papan sebelumnya (←)"
          disabled={activeIdx <= 0}
          onClick={() => {
            const prev = snapshots[activeIdx - 1];
            if (prev) onSelect(prev.id);
          }}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
        <button
          type="button"
          className="panel-arrow-btn"
          aria-label="Papan berikutnya"
          title="Papan berikutnya (→)"
          disabled={activeIdx < 0 || activeIdx >= snapshots.length - 1}
          onClick={() => {
            const next = snapshots[activeIdx + 1];
            if (next) onSelect(next.id);
          }}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
      </div>
    </div>
  );
}
