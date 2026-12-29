import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export default function AlertBanner({ type = 'error', message, onClose }) {
  if (!message) return null;

  const styles = {
    error: {
      backgroundColor: 'var(--danger-bg)',
      borderColor: 'var(--danger-border)',
      color: 'var(--danger-fg)',
    },
    success: {
      backgroundColor: 'var(--surface-sage-tint)',
      borderColor: 'var(--brand-primary)',
      color: 'var(--ink-primary)',
    },
    info: {
      backgroundColor: 'var(--surface-muted)',
      borderColor: 'var(--border-control)',
      color: 'var(--ink-primary)',
    },
  };

  const icons = {
    error: <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />,
    success: <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />,
    info: <Info className="w-5 h-5 shrink-0 mt-0.5" />,
  };

  return (
    <div
      style={{
        ...(styles[type] || styles.error),
        borderWidth: 'var(--border-width)',
        borderStyle: 'solid',
        borderRadius: 'var(--radius-inner)',
      }}
      className="flex items-start gap-3 p-3.5 mb-4"
    >
      {icons[type]}
      <div className="flex-1 text-sm font-medium leading-relaxed break-words min-w-0">
        {message}
      </div>
      {onClose && (
        <button
          onClick={onClose}
          className="min-h-[36px] min-w-[36px] -my-1.5 -mr-1.5 flex items-center justify-center opacity-70 hover:opacity-100 transition"
          aria-label="Dismiss message"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
