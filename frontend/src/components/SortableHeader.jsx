import React from 'react';
import { ArrowUpDown, ArrowUp, ArrowDown } from 'lucide-react';

export default function SortableHeader({ label, columnKey, sortKey, sortDir, onSort, align = 'left', className = '' }) {
  const active = sortKey === columnKey;
  const Icon = active ? (sortDir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
  const alignCls = align === 'right' ? 'justify-end text-right' : align === 'center' ? 'justify-center text-center' : 'justify-start text-left';

  return (
    <button
      type="button"
      onClick={() => onSort(columnKey)}
      aria-label={`Sort by ${label}`}
      className={`inline-flex items-center gap-1 w-full uppercase font-semibold tracking-wider hover:text-[var(--ink-primary)] transition cursor-pointer select-none ${alignCls} ${
        active ? 'text-[var(--ink-primary)]' : ''
      } ${className}`}
    >
      <span className="truncate">{label}</span>
      <Icon className={`w-3 h-3 shrink-0 ${active ? 'text-[var(--accent-primary)]' : 'opacity-50'}`} />
    </button>
  );
}
