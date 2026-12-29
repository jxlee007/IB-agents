import React from 'react';

export function SkeletonBlock({ className = 'h-4 w-full' }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-[var(--radius-inner)] ${className}`}
      style={{ backgroundColor: 'var(--surface-empty)' }}
    />
  );
}

export function SkeletonCardGrid({ count = 4, colsClass = 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4' }) {
  return (
    <div className={`grid ${colsClass} gap-4 sm:gap-5`} aria-busy="true" aria-label="Loading content">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="card-theme p-5 space-y-3">
          <SkeletonBlock className="h-3 w-24" />
          <SkeletonBlock className="h-8 w-32" />
          <SkeletonBlock className="h-3 w-20" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTableRows({ rows = 5, cols = 6 }) {
  return (
    <div className="divide-y divide-[var(--border-subtle)]" aria-busy="true" aria-label="Loading rows">
      {Array.from({ length: rows }).map((_, rIdx) => (
        <div key={rIdx} className="flex items-center gap-4 px-5 py-4">
          {Array.from({ length: cols }).map((__, cIdx) => (
            <SkeletonBlock
              key={cIdx}
              className={`h-4 ${cIdx === 0 ? 'w-20 shrink-0' : 'flex-1'}`}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export function SkeletonFlagList({ count = 3 }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading audit flags">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="card-theme p-5 space-y-3">
          <div className="flex items-center gap-2">
            <SkeletonBlock className="h-5 w-16 rounded-[var(--radius-pill)]" />
            <SkeletonBlock className="h-5 w-40" />
            <SkeletonBlock className="h-4 w-24" />
          </div>
          <SkeletonBlock className="h-4 w-3/4" />
        </div>
      ))}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      <div className="space-y-2 pb-5" style={{ borderBottom: 'var(--border-width) solid var(--border-subtle)' }}>
        <SkeletonBlock className="h-3 w-28" />
        <SkeletonBlock className="h-8 w-56" />
      </div>
      <SkeletonCardGrid count={4} />
    </div>
  );
}
