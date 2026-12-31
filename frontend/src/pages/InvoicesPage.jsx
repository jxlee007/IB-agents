import React, { useEffect, useState } from 'react';
import { 
  getInvoices, 
  generateInvoice, 
  updateInvoiceStatus, 
  payInvoice,
  downloadInvoicePdf,
  getSubscriptions, 
  getCurrentUser,
  getMyAuditFlags,
} from '../services/api';
import notify from '../services/notify';
import { SkeletonTableRows } from '../components/Skeleton';
import SortableHeader from '../components/SortableHeader';
import { useSort } from '../utils/useSort';
import { runOptimisticUpdate } from '../utils/optimistic';
import { getRegionMeta, formatMoney } from '../utils/region';
import { Receipt, Plus, AlertCircle, Filter, ChevronDown, ChevronUp, Lock, Download, Printer } from 'lucide-react';

export default function InvoicesPage() {
  const [invoices, setInvoices] = useState([]);
  const [activeSubscriptions, setActiveSubscriptions] = useState([]);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const user = getCurrentUser();
  const isCustomer = user?.role === 'customer';
  const [previewInvoice, setPreviewInvoice] = useState(null);
  const [myFlags, setMyFlags] = useState([]);
  const [resolutionFlag, setResolutionFlag] = useState(null);

  // Generate Invoice Form
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [selectedSubId, setSelectedSubId] = useState('');
  const [billingPeriodKey, setBillingPeriodKey] = useState('2026-11');
  const [dueDate, setDueDate] = useState(new Date().toISOString().split('T')[0]);

  const fetchData = async () => {
    setLoading(true);
    const [invRes, subRes] = await Promise.all([
      getInvoices(overdueOnly, statusFilter),
      getSubscriptions('active'),
    ]);
    setLoading(false);

    if (invRes.success) setInvoices(invRes.data || []);
    else notify.error(invRes.error || 'Failed to fetch invoices');

    if (isCustomer) {
      const flagRes = await getMyAuditFlags();
      if (flagRes.success && Array.isArray(flagRes.data)) {
        setMyFlags(flagRes.data);
      }
    }

    if (subRes.success && subRes.data?.length > 0) {
      setActiveSubscriptions(subRes.data);
      if (!selectedSubId) setSelectedSubId(subRes.data[0].id);
    }
  };

  useEffect(() => {
    fetchData();
  }, [overdueOnly, statusFilter]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setPreviewInvoice(null);
        setShowGenerateModal(false);
        setResolutionFlag(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleGenerateInvoice = async (e) => {
    e.preventDefault();
    if (!selectedSubId) {
      notify.error('Please select an active subscription.');
      return;
    }
    if (!billingPeriodKey.trim()) {
      notify.error('Billing period key (e.g., 2026-11) is required.');
      return;
    }

    const res = await generateInvoice({
      subscription_id: parseInt(selectedSubId),
      billing_period_key: billingPeriodKey.trim(),
      due_date: dueDate,
    });

    if (res.success) {
      notify.success(`Invoice #${res.data?.id} generated successfully for period ${billingPeriodKey}.`);
      setShowGenerateModal(false);
      fetchData();
    } else {
      const errMsg = res.message || res.error || 'Failed to generate invoice.';
      notify.error(errMsg);
    }
  };

  const handleStatusChange = async (id, nextStatus) => {
    const prevSnapshot = invoices;
    await runOptimisticUpdate({
      applyLocal: () =>
        setInvoices((prev) => prev.map((inv) => (inv.id === id ? { ...inv, status: nextStatus } : inv))),
      request: () => updateInvoiceStatus(id, nextStatus),
      onCommit: (updated) => {
        if (updated?.id) {
          setInvoices((prev) => prev.map((inv) => (inv.id === updated.id ? { ...inv, ...updated } : inv)));
        }
      },
      onRollback: () => setInvoices(prevSnapshot),
      successMessage: `Invoice INV-${id} updated to ${nextStatus}.`,
      errorMessage: 'Failed to update invoice status — reverted.',
    });
  };

  const handlePayInvoice = async (inv) => {
    const prevSnapshot = invoices;
    const prevPreview = previewInvoice;
    await runOptimisticUpdate({
      applyLocal: () => {
        setInvoices((prev) => prev.map((row) => (row.id === inv.id ? { ...row, status: 'paid' } : row)));
        setPreviewInvoice((cur) => (cur && cur.id === inv.id ? { ...cur, status: 'paid' } : cur));
      },
      request: () => payInvoice(inv.id),
      onCommit: (updated) => {
        if (updated?.id) {
          setInvoices((prev) => prev.map((row) => (row.id === updated.id ? { ...row, ...updated } : row)));
          setPreviewInvoice((cur) => (cur && cur.id === updated.id ? { ...cur, ...updated } : cur));
        }
      },
      onRollback: () => {
        setInvoices(prevSnapshot);
        setPreviewInvoice(prevPreview);
      },
      successMessage: `Invoice INV-${inv.id} paid — receipt ready to download or print.`,
      errorMessage: 'Payment could not be saved — reverted.',
    });
  };

  const handleDownloadPdf = async (inv) => {
    const reg = inv.customer_region || user?.region || 'IN';
    try {
      await downloadInvoicePdf(inv.id, reg, inv.status === 'paid');
    } catch (err) {
      notify.error(err?.message || 'Could not download PDF receipt.');
    }
  };

  const statusBadge = (status) => {
    const styles = {
      draft: 'bg-[var(--surface-empty)] text-neutral-800 dark:text-neutral-300 border-[var(--border-control)]',
      confirmed: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      paid: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    };
    return (
      <span className={`px-2.5 py-0.5 rounded-[var(--radius-pill)] text-xs font-semibold uppercase border-2 tracking-wider shrink-0 ${styles[status] || styles.draft}`}>
        {status}
      </span>
    );
  };

  const statuses = ['', 'draft', 'confirmed', 'paid'];
  const { sortedItems: sortedInvoices, sortKey: invSortKey, sortDir: invSortDir, toggleSort: toggleInvSort } = useSort(invoices, 'id', 'desc');

  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col gap-5 md:h-[calc(100vh-4rem)] md:overflow-hidden">
      {/* Header */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5 border-b border-[var(--border-subtle)]">
        <div>
          <h1 className="font-display text-3xl sm:text-[34px] font-semibold text-[var(--ink-primary)] tracking-tight leading-tight">
            {isCustomer ? 'My Invoices' : 'Recurring Invoices'}
          </h1>
          <p className="text-xs sm:text-sm text-[var(--ink-secondary)] mt-1">
            {isCustomer
              ? 'View your invoices, billing periods, and payment status'
              : 'Period billing generation with automated tax calculations and double-billing defense'}
          </p>
        </div>
        {user?.role !== 'customer' && (
          <button
            onClick={() => setShowGenerateModal(true)}
            className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[44px] text-sm font-medium btn-theme-primary rounded-[var(--radius-pill)] shadow-theme-control transition w-full sm:w-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Generate Period Invoice</span>
          </button>
        )}
      </div>

      {/* Filter Disclosure (< md collapsible, md+ inline) */}
      <div className="shrink-0 space-y-2">
        <div className="md:hidden flex flex-col gap-2">
          <button
            onClick={() => setFiltersOpen(!filtersOpen)}
            className="w-full flex items-center justify-between px-4 py-2.5 min-h-[44px] bg-[var(--surface-card)] border-2 border-[var(--border-subtle)] rounded-[var(--radius-inner)] text-sm font-medium text-neutral-800 dark:text-neutral-100 shadow-theme-control"
          >
            <span className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-black dark:text-[var(--accent-primary)]" />
              <span>Filter: {statusFilter ? statusFilter.toUpperCase() : 'ALL INVOICES'}</span>
            </span>
            {filtersOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>

        <div className={`${filtersOpen ? 'flex' : 'hidden'} md:flex flex-wrap items-center justify-between gap-3 pt-2 md:pt-0`}>
          <div className="flex flex-wrap items-center gap-2">
            {statuses.map((st) => (
              <button
                key={st}
                onClick={() => {
                  setStatusFilter(st);
                  setOverdueOnly(false);
                  setFiltersOpen(false);
                }}
                className={
                  !overdueOnly && statusFilter === st
                    ? 'btn-theme-primary h-8 px-3.5 text-xs capitalize'
                    : 'btn-theme-secondary h-8 px-3.5 text-xs capitalize'
                }
              >
                {st || 'All'}
              </button>
            ))}
          </div>

          <button
            onClick={() => setOverdueOnly(!overdueOnly)}
            className={`flex items-center justify-center gap-1.5 h-8 px-3.5 rounded-[var(--radius-pill)] text-xs font-semibold transition border ${
              overdueOnly
                ? 'bg-rose-600 text-white border-rose-600'
                : 'bg-[var(--surface-card)] border-rose-300 dark:border-rose-900 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
            }`}
          >
            <AlertCircle className="w-4 h-4" />
            <span>Show Overdue Invoices</span>
          </button>
        </div>
      </div>

      {/* Structured Div Grid for md (>= 768px) and lg (>= 1280px) */}
      <div className={`hidden md:flex md:flex-col flex-1 min-h-0 bg-[var(--surface-card)] rounded-[var(--radius-inner)] ${
        isCustomer ? 'border border-[var(--border-subtle)] shadow-theme-card' : 'border-2 border-[var(--border-subtle)] shadow-theme-control'
      } overflow-hidden transition-colors`}>
        <div className={`shrink-0 grid grid-cols-7 gap-4 px-5 py-3.5 bg-[var(--surface-muted)] ${
          isCustomer ? 'border-b border-[var(--border-subtle)]' : 'border-b-2 border-[var(--border-subtle)]'
        } text-xs font-semibold uppercase text-[var(--ink-muted)]`}>
          <div><SortableHeader label="Invoice #" columnKey="id" sortKey={invSortKey} sortDir={invSortDir} onSort={toggleInvSort} /></div>
          <div><SortableHeader label="Period" columnKey="billing_period_key" sortKey={invSortKey} sortDir={invSortDir} onSort={toggleInvSort} /></div>
          <div><SortableHeader label="Net & Tax" columnKey="subtotal" sortKey={invSortKey} sortDir={invSortDir} onSort={toggleInvSort} /></div>
          <div className="text-right"><SortableHeader label="Total" columnKey="total" sortKey={invSortKey} sortDir={invSortDir} onSort={toggleInvSort} align="right" /></div>
          <div className="text-center"><SortableHeader label="Due" columnKey="due_date" sortKey={invSortKey} sortDir={invSortDir} onSort={toggleInvSort} align="center" /></div>
          <div className="text-center"><SortableHeader label="Status" columnKey="status" sortKey={invSortKey} sortDir={invSortDir} onSort={toggleInvSort} align="center" /></div>
          <div className="text-right">{isCustomer ? 'Actions' : 'Transitions'}</div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {loading ? (
            <SkeletonTableRows rows={4} cols={6} />
          ) : sortedInvoices.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-[var(--ink-secondary)]">
              No {overdueOnly ? 'overdue ' : statusFilter ? `${statusFilter} ` : ''}invoices found.
            </div>
          ) : (
          sortedInvoices.map((inv) => {
            const linkedFlag = myFlags.find((f) => f.entity_type === 'invoice' && f.entity_id === inv.id && f.resolution_reason);
            const rowRegion = inv.customer_region || user?.region || 'IN';
            return (
            <div
              key={inv.id}
              onClick={() => isCustomer && setPreviewInvoice(inv)}
              className={`grid grid-cols-7 gap-4 px-5 py-3.5 items-center hover:bg-neutral-50 dark:hover:bg-[#1a1a1a] transition ${
                isCustomer ? 'cursor-pointer' : ''
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-bold font-mono text-xs text-[var(--ink-primary)]">INV-{inv.id}</span>
                  {!isCustomer && inv.customer_region && (
                    <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase border border-[var(--border-control)] bg-[var(--surface-sage-tint)] text-[var(--ink-primary)] rounded-[var(--radius-pill)]">
                      {inv.customer_region}
                    </span>
                  )}
                </div>
                {!isCustomer && inv.customer_email && (
                  <div className="text-[11px] text-[var(--ink-muted)] truncate">{inv.customer_email}</div>
                )}
              </div>
              <div className="font-medium text-neutral-800 dark:text-neutral-100">
                <span className="px-2 py-0.5 rounded-[var(--radius-inner)] bg-[var(--surface-empty)] text-xs font-mono">
                  {inv.billing_period_key}
                </span>
              </div>
              <div className="text-xs text-neutral-600 dark:text-neutral-500 tabular-nums">
                <div>Net: {formatMoney(inv.subtotal, rowRegion)}</div>
                <div>Tax: {formatMoney(inv.tax_amount, rowRegion)}</div>
              </div>
              <div className="text-right font-extrabold text-[var(--ink-primary)] text-base tabular-nums">
                {formatMoney(inv.total, rowRegion)}
              </div>
              <div className="text-center text-xs text-neutral-700 dark:text-neutral-500 whitespace-nowrap tabular-nums">{inv.due_date || 'N/A'}</div>
              <div className="text-center">{statusBadge(inv.status)}</div>
              <div className="text-right" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-end gap-1.5 flex-wrap">
                  {isCustomer ? (
                    <>
                      {linkedFlag && (
                        <button
                          onClick={() => setResolutionFlag(linkedFlag)}
                          className="btn-theme-sage h-8 px-2.5 text-xs whitespace-nowrap"
                        >
                          Resolution
                        </button>
                      )}
                      <button
                        onClick={() => setPreviewInvoice(inv)}
                        className="btn-theme-secondary h-8 px-3 text-xs whitespace-nowrap"
                      >
                        View
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => setPreviewInvoice(inv)}
                        className="btn-theme-secondary h-7 px-2.5 text-xs whitespace-nowrap"
                      >
                        {inv.status === 'paid' ? 'Receipt' : 'View'}
                      </button>
                      {inv.status === 'draft' && (
                        <button
                          onClick={() => handleStatusChange(inv.id, 'confirmed')}
                          className="px-2.5 py-1 text-xs font-medium bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 border-2 border-amber-200 dark:border-amber-800 rounded-[var(--radius-pill)] transition"
                        >
                          Confirm
                        </button>
                      )}
                      {inv.status === 'confirmed' && (
                        <button
                          onClick={() => handleStatusChange(inv.id, 'paid')}
                          className="px-2.5 py-1 text-xs font-medium bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 border-2 border-emerald-200 dark:border-emerald-800 rounded-[var(--radius-pill)] transition"
                        >
                          Mark Paid
                        </button>
                      )}
                      {inv.status === 'paid' && (
                        <span
                          title="Transaction completed"
                          aria-label="Transaction completed"
                          className="inline-flex items-center justify-center w-8 h-8 rounded-[var(--radius-pill)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-empty)] transition cursor-default"
                        >
                          <Lock className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
            );
          }))}
        </div>
      </div>

      {/* Card View below md (< 768px, phone base & sm) with Full-Width Action Buttons */}
      <div className="md:hidden space-y-3">
        {loading ? (
          <div className="bg-[var(--surface-card)] p-6 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] text-center text-sm text-[var(--ink-muted)]">
            Loading invoices...
          </div>
        ) : sortedInvoices.length === 0 ? (
          <div className="bg-[var(--surface-card)] p-6 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] text-center text-sm text-[var(--ink-secondary)]">
            No {overdueOnly ? 'overdue ' : statusFilter ? `${statusFilter} ` : ''}invoices found.
          </div>
        ) : (
        sortedInvoices.map((inv) => {
          const linkedFlag = myFlags.find((f) => f.entity_type === 'invoice' && f.entity_id === inv.id && f.resolution_reason);
          return (
          <div key={inv.id} className={`bg-[var(--surface-card)] p-4 rounded-[var(--radius-inner)] ${
            isCustomer ? 'border border-[var(--border-subtle)] shadow-theme-card' : 'border-2 border-[var(--border-subtle)] shadow-theme-control'
          } space-y-3 transition-colors`}>
            <div className="flex justify-between items-start gap-2">
              <div>
                <span className="font-mono font-bold text-xs text-[var(--ink-primary)]">INV-{inv.id}</span>
                <span className="text-xs ml-2 px-2 py-0.5 rounded-[var(--radius-inner)] bg-[var(--surface-empty)] font-mono text-neutral-800 dark:text-neutral-300">
                  {inv.billing_period_key}
                </span>
              </div>
              {statusBadge(inv.status)}
            </div>

            <div className="flex justify-between items-baseline pt-1">
              <span className="text-xs text-neutral-600 dark:text-neutral-500">Total with Tax</span>
              <span className="text-lg font-extrabold text-[var(--ink-primary)]">
                ₹{Number(inv.total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </span>
            </div>

            <div className="text-xs text-neutral-500 dark:text-neutral-600 flex justify-between">
              <span>Net: ₹{Number(inv.subtotal).toLocaleString('en-IN')}</span>
              <span>Due: {inv.due_date || 'N/A'}</span>
            </div>

            {/* Actions as Full-Width Buttons */}
            {(isCustomer || inv.status === 'draft' || inv.status === 'confirmed') && (
              <div className="pt-2 border-t-2 border-black/20 dark:border-[#2e2e2e] flex flex-col gap-2">
                {isCustomer ? (
                  <>
                    {linkedFlag && (
                      <button
                        onClick={() => setResolutionFlag(linkedFlag)}
                        className="btn-theme-sage w-full min-h-[44px]"
                      >
                        View Resolution Note
                      </button>
                    )}
                    <button
                      onClick={() => setPreviewInvoice(inv)}
                      className="btn-theme-secondary w-full min-h-[44px]"
                    >
                      View Invoice Preview
                    </button>
                  </>
                ) : (
                  <>
                    {inv.status === 'draft' && (
                      <button
                        onClick={() => handleStatusChange(inv.id, 'confirmed')}
                        className="w-full min-h-[44px] flex items-center justify-center px-4 py-2 text-sm font-semibold bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 border-2 border-amber-200 dark:border-amber-800 rounded-[var(--radius-pill)] transition"
                      >
                        Confirm Invoice
                      </button>
                    )}
                    {inv.status === 'confirmed' && (
                      <button
                        onClick={() => handleStatusChange(inv.id, 'paid')}
                        className="w-full min-h-[44px] flex items-center justify-center px-4 py-2 text-sm font-semibold bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 border-2 border-emerald-200 dark:border-emerald-800 rounded-[var(--radius-pill)] transition"
                      >
                        Mark Paid & Reconciled
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          );
        }))}
      </div>

      {/* Generate Invoice Modal (Single column mobile, two column md+) */}
      {showGenerateModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-card)] rounded-[var(--radius-inner)] max-w-lg w-full p-5 sm:p-6 shadow-theme-card border-2 border-[var(--border-subtle)] my-auto space-y-4">
            <h3 className="text-lg font-bold text-[var(--ink-primary)]">Generate Periodic Invoice</h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-500">
              Generates snapshot invoice from active subscription lines. Double-billing for the same period is blocked at DB level.
            </p>
            <form onSubmit={handleGenerateInvoice} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                  Active Subscription
                </label>
                <select
                  value={selectedSubId}
                  onChange={(e) => setSelectedSubId(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] font-medium"
                >
                  {activeSubscriptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.number} (Customer #{s.customer_id})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                    Billing Period Key
                  </label>
                  <input
                    type="text"
                    required
                    value={billingPeriodKey}
                    onChange={(e) => setBillingPeriodKey(e.target.value)}
                    placeholder="e.g. 2026-11"
                    className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                    Due Date
                  </label>
                  <input
                    type="date"
                    required
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)]"
                  />
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t-2 border-black/20 dark:border-[#2e2e2e]">
                <button
                  type="button"
                  onClick={() => setShowGenerateModal(false)}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-[#1a1a1a] rounded-[var(--radius-pill)] transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] text-sm font-medium btn-theme-primary rounded-[var(--radius-pill)] shadow-theme-control transition"
                >
                  Generate Invoice
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Same-Page Customer Invoice Preview Modal */}
      {previewInvoice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Invoice preview INV-${previewInvoice.id}`}
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setPreviewInvoice(null)}
        >
          <div
            id="printable-receipt"
            className="card-theme w-full max-w-lg p-6 sm:p-8 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const reg = previewInvoice.customer_region || user?.region || 'IN';
              const meta = getRegionMeta(reg);
              const isPaid = previewInvoice.status === 'paid';
              return (
                <>
                  <div className="flex items-start justify-between gap-3 pb-4" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <div>
                      <p className="text-[10.5px] font-semibold uppercase tracking-[0.11em] text-[var(--ink-muted)]">
                        {isPaid ? 'Paid Receipt' : 'Invoice Preview'} · {meta.code} ({meta.currency})
                      </p>
                      <h3 className="font-display text-2xl font-semibold text-[var(--ink-primary)] mt-0.5">
                        INV-{previewInvoice.id}
                      </h3>
                      <p className="text-xs text-[var(--ink-secondary)] mt-1">
                        {meta.sellerTaxIdLabel}: <span className="font-mono font-semibold">{meta.sellerTaxId}</span>
                      </p>
                    </div>
                    {statusBadge(previewInvoice.status)}
                  </div>

                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <div className="text-xs text-[var(--ink-muted)]">Billing Period</div>
                      <div className="font-mono font-semibold text-[var(--ink-primary)] mt-0.5">
                        {previewInvoice.billing_period_key}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-[var(--ink-muted)]">Due Date</div>
                      <div className="font-semibold text-[var(--ink-primary)] mt-0.5">
                        {previewInvoice.due_date || 'N/A'}
                      </div>
                    </div>
                    {previewInvoice.customer_email && (
                      <div className="col-span-2">
                        <div className="text-xs text-[var(--ink-muted)]">Billed To ({meta.label})</div>
                        <div className="font-medium text-[var(--ink-primary)] mt-0.5 break-all">
                          {previewInvoice.customer_email}
                        </div>
                      </div>
                    )}
                    {previewInvoice.customer_tax_id && (
                      <div className="col-span-2">
                        <div className="text-xs text-[var(--ink-muted)]">{meta.customerTaxIdLabel}</div>
                        <div className="font-mono font-semibold text-[var(--ink-primary)] mt-0.5">
                          {previewInvoice.customer_tax_id}
                        </div>
                      </div>
                    )}
                  </div>

                  <div
                    className="p-4 space-y-2 text-sm tabular-nums"
                    style={{
                      backgroundColor: 'var(--surface-muted)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 'var(--radius-inner)',
                    }}
                  >
                    <div className="flex justify-between text-[var(--ink-secondary)]">
                      <span>Subtotal</span>
                      <span>{formatMoney(previewInvoice.subtotal, reg)}</span>
                    </div>
                    <div className="flex justify-between text-[var(--ink-secondary)]">
                      <span>Tax ({meta.taxLabel})</span>
                      <span>{formatMoney(previewInvoice.tax_amount, reg)}</span>
                    </div>
                    <div
                      className="flex justify-between pt-2 text-base font-bold text-[var(--ink-primary)]"
                      style={{ borderTop: '1px solid var(--border-subtle)' }}
                    >
                      <span>{isPaid ? 'Amount Paid' : 'Total Due'}</span>
                      <span>{formatMoney(previewInvoice.total, reg)}</span>
                    </div>
                  </div>

                  <p className="text-[11px] text-[var(--ink-muted)]">
                    {meta.note} {previewInvoice.notes || ''}
                  </p>

                  <div className="no-print flex flex-wrap justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => handleDownloadPdf(previewInvoice)}
                      className="btn-theme-secondary h-10 px-4"
                    >
                      <Download className="w-4 h-4" />
                      <span>{isPaid ? 'Download Receipt' : 'Download PDF'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="btn-theme-secondary h-10 px-4"
                    >
                      <Printer className="w-4 h-4" />
                      <span>Print</span>
                    </button>
                    {isCustomer && (previewInvoice.status === 'draft' || previewInvoice.status === 'confirmed') && (
                      <button
                        type="button"
                        onClick={() => handlePayInvoice(previewInvoice)}
                        className="btn-theme-primary h-10 px-5"
                      >
                        Pay Invoice
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPreviewInvoice(null)}
                      className="btn-theme-secondary h-10 px-4"
                    >
                      Close
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
      {/* Customer-Facing Audit Resolution Reason Modal */}
      {resolutionFlag && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Audit resolution note for invoice #${resolutionFlag.entity_id}`}
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setResolutionFlag(null)}
        >
          <div className="card-theme w-full max-w-lg p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="pb-3" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.11em] text-[var(--ink-muted)]">
                Invoice #{resolutionFlag.entity_id} · Audit Update
              </p>
              <h3 className="font-display text-2xl font-semibold text-[var(--ink-primary)] mt-0.5 uppercase">
                {resolutionFlag.status}
              </h3>
            </div>
            <div className="space-y-2 text-sm">
              <div className="text-xs font-semibold uppercase text-[var(--ink-muted)]">Issue</div>
              <p className="text-[var(--ink-primary)]">{resolutionFlag.summary}</p>
            </div>
            <div className="space-y-1.5">
              <div className="text-xs font-semibold uppercase text-[var(--ink-muted)]">Resolution Notes</div>
              <div
                className="p-3.5 text-sm text-[var(--ink-primary)] whitespace-pre-wrap"
                style={{
                  backgroundColor: 'var(--surface-muted)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-inner)',
                }}
              >
                {resolutionFlag.resolution_reason}
              </div>
            </div>
            <div className="text-xs text-[var(--ink-muted)]">
              Handled by: <strong className="text-[var(--ink-primary)]">{resolutionFlag.resolved_by_name || 'Billing Team'}</strong>
              {resolutionFlag.resolved_at ? ` · ${new Date(resolutionFlag.resolved_at).toLocaleString()}` : ''}
            </div>
            <div className="flex justify-end pt-2">
              <button type="button" onClick={() => setResolutionFlag(null)} className="btn-theme-primary h-9 px-5">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
