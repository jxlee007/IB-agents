import React, { useEffect, useState } from 'react';
import { ShieldAlert, Database, Play, CheckCircle2, XCircle, RefreshCw, Eye, X } from 'lucide-react';
import {
  getCurrentUser,
  getAuditFlags,
  runAuditScan,
  updateAuditFlag,
  getDbTables,
  getDbTableRows,
} from '../services/api';
import notify from '../services/notify';
import { SkeletonFlagList, SkeletonTableRows } from '../components/Skeleton';

const SEVERITY_BADGE = {
  critical: { backgroundColor: 'var(--danger-bg)', color: 'var(--danger-fg)', borderColor: 'var(--danger-border)' },
  high: { backgroundColor: 'var(--accent-primary)', color: '#ffffff', borderColor: 'var(--accent-primary)' },
  medium: { backgroundColor: 'var(--surface-sage-tint)', color: 'var(--ink-primary)', borderColor: 'var(--border-control)' },
  low: { backgroundColor: 'var(--surface-muted)', color: 'var(--ink-secondary)', borderColor: 'var(--border-subtle)' },
};

export default function AuditFlagsPage() {
  const user = getCurrentUser();
  const isAdmin = user?.role === 'admin';

  const [activeTab, setActiveTab] = useState('flags');

  // Audit Flags state
  const [flags, setFlags] = useState([]);
  const [statusFilter, setStatusFilter] = useState('open');
  const [loadingFlags, setLoadingFlags] = useState(true);
  const [scanning, setScanning] = useState(false);

  // Resolution / Reason Modals
  const [actionModal, setActionModal] = useState(null); // { flag, targetStatus }
  const [reasonText, setReasonText] = useState('');
  const [submittingReason, setSubmittingReason] = useState(false);
  const [detailFlag, setDetailFlag] = useState(null);

  // Admin DB Viewer state
  const [tables, setTables] = useState([]);
  const [selectedTable, setSelectedTable] = useState('products');
  const [tableData, setTableData] = useState({ columns: [], rows: [], total: 0 });
  const [searchTerm, setSearchTerm] = useState('');
  const [loadingDb, setLoadingDb] = useState(false);

  const loadFlags = async (filter = statusFilter) => {
    setLoadingFlags(true);
    const res = await getAuditFlags(filter === 'all' ? '' : filter);
    setLoadingFlags(false);
    if (res.success) setFlags(res.data || []);
    else notify.error(res.error || 'Failed to load audit flags.');
  };

  const loadTables = async () => {
    if (!isAdmin) return;
    const res = await getDbTables();
    if (res.success && Array.isArray(res.data)) {
      setTables(res.data);
      if (res.data.length > 0 && !res.data.some((t) => t.name === selectedTable)) {
        setSelectedTable(res.data[0].name);
      }
    } else {
      notify.error(res.error || 'Failed to load DB table list.');
    }
  };

  const loadTableRows = async (tableName) => {
    if (!isAdmin || !tableName) return;
    setLoadingDb(true);
    const res = await getDbTableRows(tableName, 50, 0);
    setLoadingDb(false);
    if (res.success && res.data) {
      setTableData(res.data);
    } else {
      notify.error(res.error || `Could not read table ${tableName}.`);
    }
  };

  useEffect(() => {
    if (activeTab === 'flags') loadFlags(statusFilter);
  }, [activeTab, statusFilter]);

  useEffect(() => {
    if (activeTab === 'db' && isAdmin) {
      loadTables();
      loadTableRows(selectedTable);
    }
  }, [activeTab, selectedTable, isAdmin]);

  const handleRunScan = async () => {
    setScanning(true);
    const res = await runAuditScan();
    setScanning(false);
    if (res.success && res.data) {
      notify.success(`Audit complete: ${res.data.new_flags_created} new flag(s), ${res.data.open_flags_total} open.`);
      loadFlags(statusFilter);
    } else {
      notify.error(res.error || 'Audit scan failed.');
    }
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setActionModal(null);
        setDetailFlag(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const openActionModal = (flag, targetStatus) => {
    setReasonText('');
    setActionModal({ flag, targetStatus });
  };

  const handleConfirmAction = async (e) => {
    e.preventDefault();
    if (!actionModal) return;
    const cleaned = reasonText.trim();
    if (!cleaned) {
      notify.error('Please enter a reason before continuing.');
      return;
    }
    setSubmittingReason(true);
    const res = await updateAuditFlag(actionModal.flag.id, actionModal.targetStatus, cleaned);
    setSubmittingReason(false);
    if (res.success) {
      notify.success(`Flag #${actionModal.flag.id} marked ${actionModal.targetStatus}.`);
      setActionModal(null);
      setReasonText('');
      loadFlags(statusFilter);
    } else {
      notify.error(res.error || 'Could not update flag.');
    }
  };

  const filteredRows = (tableData.rows || []).filter((row) => {
    if (!searchTerm.trim()) return true;
    const needle = searchTerm.toLowerCase();
    return Object.values(row).some((val) => String(val ?? '').toLowerCase().includes(needle));
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
      {/* Header + 2-Tab Switcher */}
      <div
        className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5"
        style={{ borderBottom: 'var(--border-width) solid var(--border-subtle)' }}
      >
        <div>
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.11em] text-[var(--ink-muted)] mb-1">
            {activeTab === 'db' ? 'PostgreSQL · Read Only (Admin)' : 'Maker-Checker · Admin & Staff'}
          </p>
          <h1 className="font-display text-3xl sm:text-[38px] font-semibold tracking-tight leading-none text-[var(--ink-primary)]">
            {activeTab === 'db' ? 'Database viewer' : 'Audit Flags'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {activeTab === 'flags' && (
            <button onClick={handleRunScan} disabled={scanning} className="btn-theme-sage h-9 px-4">
              <Play className="w-3.5 h-3.5" />
              <span>{scanning ? 'Scanning...' : 'Run Audit Scan'}</span>
            </button>
          )}

          {/* Grouped segmented switch: shown only when Admin has both Audit Flags & DB Viewer */}
          {isAdmin && (
          <div
            role="tablist"
            aria-label="Audit and Database switch"
            className="inline-flex flex-wrap items-center p-1 gap-1 max-w-full"
            style={{
              backgroundColor: 'var(--surface-muted)',
              border: '1px solid var(--border-control)',
              borderRadius: 'var(--radius-pill)',
            }}
          >
            <button
              role="tab"
              aria-selected={activeTab === 'flags'}
              onClick={() => setActiveTab('flags')}
              className={`inline-flex items-center gap-1.5 h-8 px-4 text-xs font-semibold transition whitespace-nowrap ${
                activeTab === 'flags'
                  ? 'btn-theme-primary shadow-none'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
              style={{ borderRadius: 'var(--radius-pill)' }}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Audit Flags</span>
            </button>

            <button
              role="tab"
              aria-selected={activeTab === 'db'}
              onClick={() => setActiveTab('db')}
              className={`inline-flex items-center gap-1.5 h-8 px-4 text-xs font-semibold transition whitespace-nowrap ${
                activeTab === 'db'
                  ? 'btn-theme-primary shadow-none'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
              style={{ borderRadius: 'var(--radius-pill)' }}
            >
              <Database className="w-3.5 h-3.5" />
              <span>DB Viewer</span>
            </button>
          </div>
          )}
        </div>
      </div>

      {/* TAB 1: AUDIT FLAGS */}
      {activeTab === 'flags' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {['open', 'resolved', 'dismissed', 'all'].map((tab) => (
              <button
                key={tab}
                onClick={() => setStatusFilter(tab)}
                className={
                  statusFilter === tab
                    ? 'btn-theme-primary h-8 px-4 capitalize'
                    : 'btn-theme-secondary h-8 px-4 capitalize'
                }
              >
                {tab}
              </button>
            ))}
          </div>

          {loadingFlags ? (
            <SkeletonFlagList count={3} />
          ) : flags.length === 0 ? (
            <div className="card-brutal-flat p-8 text-center text-sm text-[var(--ink-secondary)]">
              No {statusFilter === 'all' ? '' : `${statusFilter} `}audit flags found.
            </div>
          ) : (
            <div className="space-y-3">
              {flags.map((flag) => (
                <div key={flag.id} className="card-theme p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        style={{
                          ...(SEVERITY_BADGE[flag.severity] || SEVERITY_BADGE.low),
                          borderWidth: '1px',
                          borderStyle: 'solid',
                          borderRadius: 'var(--radius-pill)',
                        }}
                        className="px-2.5 py-0.5 text-[10.5px] font-bold uppercase"
                      >
                        {flag.severity}
                      </span>
                      <span
                        className="px-2 py-0.5 text-[10.5px] font-mono font-semibold"
                        style={{
                          backgroundColor: 'var(--surface-muted)',
                          border: '1px solid var(--border-subtle)',
                          borderRadius: 'var(--radius-bubble)',
                          color: 'var(--ink-primary)',
                        }}
                      >
                        {flag.rule_code}
                      </span>
                      <span className="text-xs font-mono text-[var(--ink-muted)]">
                        {flag.entity_type} #{flag.entity_id}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-[var(--ink-primary)] break-words">
                      {flag.summary}
                    </p>
                  </div>

                  {flag.status === 'open' ? (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button onClick={() => openActionModal(flag, 'resolved')} className="btn-theme-sage h-9 px-3.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Resolve</span>
                      </button>
                      <button onClick={() => openActionModal(flag, 'dismissed')} className="btn-theme-secondary h-9 px-3.5">
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Dismiss</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span
                        className="px-3 py-1 text-xs font-semibold uppercase"
                        style={{
                          backgroundColor: flag.status === 'resolved' ? 'var(--surface-sage-tint)' : 'var(--surface-muted)',
                          color: 'var(--ink-primary)',
                          border: '1px solid var(--border-control)',
                          borderRadius: 'var(--radius-pill)',
                        }}
                      >
                        {flag.status}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDetailFlag(flag)}
                        className="btn-theme-secondary h-8 px-3 text-xs whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View Reason</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ADMIN-ONLY READ-ONLY DB VIEWER (inspired by i.html dbView) */}
      {activeTab === 'db' && isAdmin && (
        <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-6 items-start">
          {/* Sidebar Table List */}
          <nav className="flex flex-row md:flex-col flex-wrap gap-1" aria-label="Database tables">
            {tables.map((t) => {
              const active = t.name === selectedTable;
              return (
                <button
                  key={t.name}
                  onClick={() => {
                    setSelectedTable(t.name);
                    setSearchTerm('');
                  }}
                  className={`flex items-center justify-between gap-3 px-3.5 py-2 text-[13px] font-medium transition ${
                    active ? 'btn-theme-primary' : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-pill-hover)] rounded-[var(--radius-pill)]'
                  }`}
                >
                  <span className="truncate">{t.name}</span>
                  <span className="text-xs tabular-nums opacity-80">{t.count}</span>
                </button>
              );
            })}
          </nav>

          {/* Table Card */}
          <section className="card-theme p-5 sm:p-6 min-w-0">
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-lg font-bold text-[var(--ink-primary)] tracking-tight">{selectedTable}</h2>
              <button
                onClick={() => {
                  loadTables();
                  loadTableRows(selectedTable);
                }}
                className="btn-theme-secondary h-8 px-3.5 text-xs"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh</span>
              </button>
            </div>

            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search this table"
              aria-label="Search this table"
              className="input-theme max-w-sm h-10 mb-4"
            />

            <div
              className="w-full overflow-x-auto"
              style={{
                border: 'var(--border-width) solid var(--border-subtle)',
                borderRadius: 'var(--radius-inner)',
                backgroundColor: 'var(--bg-canvas)',
              }}
            >
              <table className="w-full border-collapse text-left text-[13px] tabular-nums">
                <thead style={{ backgroundColor: 'var(--surface-sage-tint)' }}>
                  <tr>
                    {(tableData.columns || []).map((col) => (
                      <th
                        key={col}
                        className="px-3.5 py-2.5 text-xs font-semibold text-[var(--ink-primary)] whitespace-nowrap"
                        style={{ borderBottom: '1px solid var(--border-subtle)' }}
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {loadingDb ? (
                    <tr>
                      <td colSpan={Math.max(tableData.columns.length, 1)} className="p-0">
                        <SkeletonTableRows rows={5} cols={Math.min(Math.max(tableData.columns.length, 4), 6)} />
                      </td>
                    </tr>
                  ) : filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={Math.max(tableData.columns.length, 1)} className="px-3.5 py-6 text-center text-[var(--ink-muted)]">
                        No matching rows.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row, idx) => (
                      <tr key={idx}>
                        {tableData.columns.map((col) => (
                          <td
                            key={col}
                            className="px-3.5 py-2.5 text-[var(--ink-secondary)] whitespace-nowrap"
                            style={{ borderBottom: '1px solid var(--border-subtle)' }}
                          >
                            {row[col] ?? '—'}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between mt-4 text-xs text-[var(--ink-secondary)] tabular-nums">
              <span>
                Showing {filteredRows.length} of {tableData.total} row(s)
              </span>
              <span className="text-[var(--ink-muted)]">
                Sensitive columns (passwords, reset tokens) are excluded.
              </span>
            </div>
          </section>
        </div>
      )}
      {/* Modal: Resolve / Dismiss Reason Input */}
      {actionModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${actionModal.targetStatus === 'resolved' ? 'Resolve' : 'Dismiss'} audit flag`}
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setActionModal(null)}
        >
          <div
            className="card-theme w-full max-w-lg p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.11em] text-[var(--ink-muted)]">
                  Human Verification · Flag #{actionModal.flag.id}
                </p>
                <h3 className="font-display text-2xl font-semibold text-[var(--ink-primary)] mt-0.5">
                  {actionModal.targetStatus === 'resolved' ? 'Resolve case' : 'Dismiss / cancel case'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActionModal(null)}
                aria-label="Close modal"
                className="btn-theme-secondary h-8 w-8 p-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div
              className="p-3 text-xs text-[var(--ink-secondary)]"
              style={{
                backgroundColor: 'var(--surface-muted)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-inner)',
              }}
            >
              <span className="font-mono font-semibold text-[var(--ink-primary)]">{actionModal.flag.rule_code}</span>
              {' · '}
              <span>{actionModal.flag.summary}</span>
            </div>

            <form onSubmit={handleConfirmAction} className="space-y-4">
              <div>
                <label htmlFor="audit-reason-input" className="block text-xs font-semibold uppercase tracking-wider text-[var(--ink-primary)] mb-1.5">
                  Reason (what happened &amp; how it was handled)
                </label>
                <textarea
                  id="audit-reason-input"
                  required
                  rows={4}
                  value={reasonText}
                  onChange={(e) => setReasonText(e.target.value)}
                  placeholder="Describe the root cause and the action taken (visible to admin, staff, and the affected customer)."
                  className="input-theme w-full h-auto py-2.5 resize-y"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setActionModal(null)}
                  className="btn-theme-secondary h-10 px-4"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingReason || !reasonText.trim()}
                  className={actionModal.targetStatus === 'resolved' ? 'btn-theme-sage h-10 px-5' : 'btn-theme-primary h-10 px-5'}
                >
                  {submittingReason
                    ? 'Saving...'
                    : actionModal.targetStatus === 'resolved'
                    ? 'Confirm Resolve'
                    : 'Confirm Dismiss'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: View Resolution / Dismissal Reason */}
      {detailFlag && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Resolution details for flag #${detailFlag.id}`}
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setDetailFlag(null)}
        >
          <div
            className="card-theme w-full max-w-lg p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-3" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.11em] text-[var(--ink-muted)]">
                  Audit Flag #{detailFlag.id} · {detailFlag.entity_type} #{detailFlag.entity_id}
                </p>
                <h3 className="font-display text-2xl font-semibold text-[var(--ink-primary)] mt-0.5 uppercase">
                  {detailFlag.status}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailFlag(null)}
                aria-label="Close modal"
                className="btn-theme-secondary h-8 w-8 p-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <div className="text-xs font-semibold uppercase text-[var(--ink-muted)] mb-1">Issue Summary</div>
                <p className="text-[var(--ink-primary)]">{detailFlag.summary}</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="font-semibold uppercase text-[var(--ink-muted)] mb-0.5">
                    {detailFlag.status === 'resolved' ? 'Resolved By' : 'Dismissed By'}
                  </div>
                  <div className="text-[var(--ink-primary)] font-medium">
                    {detailFlag.resolved_by_name || (detailFlag.resolved_by ? `User #${detailFlag.resolved_by}` : '—')}
                  </div>
                  {detailFlag.resolved_by_email && (
                    <div className="text-[var(--ink-muted)]">{detailFlag.resolved_by_email}</div>
                  )}
                </div>
                <div>
                  <div className="font-semibold uppercase text-[var(--ink-muted)] mb-0.5">Timestamp</div>
                  <div className="text-[var(--ink-primary)] font-mono">
                    {detailFlag.resolved_at ? new Date(detailFlag.resolved_at).toLocaleString() : '—'}
                  </div>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold uppercase text-[var(--ink-muted)] mb-1">Reason / Notes</div>
                <div
                  className="p-3.5 text-sm text-[var(--ink-primary)] whitespace-pre-wrap break-words"
                  style={{
                    backgroundColor: 'var(--surface-muted)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-inner)',
                  }}
                >
                  {detailFlag.resolution_reason || 'No reason was recorded for this case.'}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button type="button" onClick={() => setDetailFlag(null)} className="btn-theme-primary h-9 px-5">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
