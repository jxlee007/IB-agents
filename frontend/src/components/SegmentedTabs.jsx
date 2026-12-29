import React from 'react';

export default function SegmentedTabs({ tabs, activeTab, onChange, ariaLabel = 'View switcher' }) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="inline-flex flex-wrap items-center p-1 gap-1 max-w-full"
      style={{
        backgroundColor: 'var(--surface-muted)',
        border: '1px solid var(--border-control)',
        borderRadius: 'var(--radius-pill)',
      }}
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`inline-flex items-center gap-1.5 h-8 px-4 text-xs font-semibold transition whitespace-nowrap ${
              active
                ? 'btn-theme-primary shadow-none'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
            style={{ borderRadius: 'var(--radius-pill)' }}
          >
            {Icon && <Icon className="w-3.5 h-3.5" />}
            <span>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}
