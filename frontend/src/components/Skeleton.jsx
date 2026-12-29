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

export function AgentPageSkeleton() {
  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-6 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:h-[calc(100vh-4rem)]" aria-busy="true" aria-label="Loading IB Sales Agent">
      <div className="lg:col-span-4 card-theme p-6 flex flex-col items-center justify-center gap-6">
        <SkeletonBlock className="h-3 w-28" />
        <SkeletonBlock className="h-14 w-56 rounded-[var(--radius-pill)]" />
        <SkeletonBlock className="h-12 w-full max-w-xs rounded-[var(--radius-pill)]" />
        <SkeletonBlock className="h-9 w-36 rounded-[var(--radius-pill)]" />
      </div>
      <div className="lg:col-span-8 card-theme p-5 flex flex-col gap-4">
        <div className="flex-1 space-y-4">
          <div className="flex justify-end"><SkeletonBlock className="h-12 w-56 rounded-2xl" /></div>
          <div className="flex justify-start"><SkeletonBlock className="h-20 w-72 rounded-2xl" /></div>
        </div>
        <div className="flex gap-2">
          <SkeletonBlock className="h-11 flex-1 rounded-[var(--radius-pill)]" />
          <SkeletonBlock className="h-11 w-24 rounded-[var(--radius-pill)]" />
        </div>
      </div>
    </div>
  );
}

export function TablePageSkeleton({ rows = 6, cols = 6 }) {
  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col gap-5" aria-busy="true" aria-label="Loading page">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
        <div className="space-y-2">
          <SkeletonBlock className="h-8 w-52" />
          <SkeletonBlock className="h-3.5 w-72" />
        </div>
        <SkeletonBlock className="h-10 w-36 rounded-[var(--radius-pill)]" />
      </div>
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <SkeletonBlock key={i} className="h-8 w-20 rounded-[var(--radius-pill)]" />
        ))}
      </div>
      <div className="rounded-[var(--radius-inner)] overflow-hidden" style={{ backgroundColor: 'var(--surface-card)', border: '1px solid var(--border-subtle)' }}>
        <SkeletonTableRows rows={rows} cols={cols} />
      </div>
    </div>
  );
}

export function CatalogPageSkeleton() {
  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col gap-5" aria-busy="true" aria-label="Loading catalog">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
        <div className="space-y-2">
          <SkeletonBlock className="h-8 w-48" />
          <SkeletonBlock className="h-3.5 w-64" />
        </div>
        <SkeletonBlock className="h-10 w-44 rounded-[var(--radius-pill)]" />
      </div>
      <SkeletonCardGrid count={6} colsClass="grid-cols-1 md:grid-cols-2 lg:grid-cols-3" />
    </div>
  );
}

export function PaymentsPageSkeleton() {
  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col gap-5" aria-busy="true" aria-label="Loading payments">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
        <div className="space-y-2">
          <SkeletonBlock className="h-8 w-52" />
          <SkeletonBlock className="h-3.5 w-64" />
        </div>
        <SkeletonBlock className="h-10 w-52 rounded-[var(--radius-pill)]" />
      </div>
      <SkeletonBlock className="h-10 w-full max-w-md rounded-[var(--radius-pill)]" />
      <div className="rounded-[var(--radius-inner)] overflow-hidden" style={{ backgroundColor: 'var(--surface-card)', border: '1px solid var(--border-subtle)' }}>
        <SkeletonTableRows rows={5} cols={5} />
      </div>
    </div>
  );
}

export function AuditPageSkeleton() {
  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col gap-5" aria-busy="true" aria-label="Loading audit flags">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
        <div className="space-y-2">
          <SkeletonBlock className="h-3 w-36" />
          <SkeletonBlock className="h-8 w-44" />
        </div>
        <div className="flex items-center gap-2">
          <SkeletonBlock className="h-10 w-36 rounded-[var(--radius-pill)]" />
          <SkeletonBlock className="h-10 w-44 rounded-[var(--radius-pill)]" />
        </div>
      </div>
      <SkeletonFlagList count={4} />
    </div>
  );
}

export function AuthPageSkeleton() {
  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center p-4" aria-busy="true" aria-label="Loading">
      <div className="card-theme w-full max-w-md p-6 sm:p-8 space-y-5">
        <div className="space-y-2">
          <SkeletonBlock className="h-7 w-44" />
          <SkeletonBlock className="h-3.5 w-60" />
        </div>
        <SkeletonBlock className="h-11 w-full rounded-[var(--radius-pill)]" />
        <SkeletonBlock className="h-11 w-full rounded-[var(--radius-pill)]" />
        <SkeletonBlock className="h-11 w-full rounded-[var(--radius-pill)]" />
      </div>
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6" aria-busy="true" aria-label="Loading dashboard">
      <div className="space-y-2 pb-5" style={{ borderBottom: 'var(--border-width) solid var(--border-subtle)' }}>
        <SkeletonBlock className="h-3 w-28" />
        <SkeletonBlock className="h-8 w-56" />
      </div>
      <SkeletonCardGrid count={4} />
    </div>
  );
}

export function PageSkeleton({ path = '' }) {
  const p = path || (typeof window !== 'undefined' ? window.location.pathname : '/');
  if (p.startsWith('/ib-agent')) return <AgentPageSkeleton />;
  if (p.startsWith('/subscriptions')) return <TablePageSkeleton rows={6} cols={5} />;
  if (p.startsWith('/invoices')) return <TablePageSkeleton rows={6} cols={7} />;
  if (p.startsWith('/products')) return <CatalogPageSkeleton />;
  if (p.startsWith('/payments')) return <PaymentsPageSkeleton />;
  if (p.startsWith('/audit')) return <AuditPageSkeleton />;
  if (p.startsWith('/login') || p.startsWith('/register')) return <AuthPageSkeleton />;
  return <DashboardSkeleton />;
}
