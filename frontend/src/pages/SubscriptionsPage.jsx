import React, { useEffect, useState } from 'react';
import { 
  getSubscriptions, 
  createSubscription, 
  updateSubscriptionStatus, 
  cancelMySubscription,
  getPlans, 
  getProducts, 
  getCurrentUser 
} from '../services/api';
import notify from '../services/notify';
import { runOptimisticUpdate } from '../utils/optimistic';
import { SkeletonTableRows } from '../components/Skeleton';
import SortableHeader from '../components/SortableHeader';
import { useSort } from '../utils/useSort';
import { Repeat, Plus, Filter, ChevronDown, ChevronUp } from 'lucide-react';

export default function SubscriptionsPage() {
  const [subscriptions, setSubscriptions] = useState([]);
  const [plans, setPlans] = useState([]);
  const [products, setProducts] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const user = getCurrentUser();
  const isCustomer = user?.role === 'customer';

  // Create Subscription Form State
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [startDate, setStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [paymentTerms, setPaymentTerms] = useState('Net 15');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [lineQuantity, setLineQuantity] = useState(1);
  const [lineUnitPrice, setLineUnitPrice] = useState('1000.00');
  const [lineTaxRate, setLineTaxRate] = useState('18.00');

  const fetchData = async () => {
    setLoading(true);
    const [subRes, planRes, prodRes] = await Promise.all([
      getSubscriptions(statusFilter),
      getPlans(),
      getProducts(),
    ]);
    setLoading(false);

    if (subRes.success) setSubscriptions(subRes.data || []);
    else notify.error(subRes.error || 'Failed to fetch subscriptions');

    if (planRes.success && planRes.data?.length > 0) {
      setPlans(planRes.data);
      if (!selectedPlanId) setSelectedPlanId(planRes.data[0].id);
    }

    if (prodRes.success && prodRes.data?.length > 0) {
      setProducts(prodRes.data);
      if (!selectedProductId) {
        setSelectedProductId(prodRes.data[0].id);
        setLineUnitPrice(prodRes.data[0].sales_price);
      }
    }
  };

  useEffect(() => {
    fetchData();
  }, [statusFilter]);

  const handleStatusTransition = async (id, nextStatus) => {
    const prevSnapshot = subscriptions;
    await runOptimisticUpdate({
      applyLocal: () =>
        setSubscriptions((prev) => prev.map((s) => (s.id === id ? { ...s, status: nextStatus } : s))),
      request: () => updateSubscriptionStatus(id, nextStatus),
      onCommit: (updated) => {
        if (updated?.id) {
          setSubscriptions((prev) => prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s)));
        }
      },
      onRollback: () => setSubscriptions(prevSnapshot),
      successMessage: `Subscription #${id} transitioned to ${nextStatus}.`,
      errorMessage: 'Failed to transition subscription status — reverted.',
    });
  };

  const handleCancelMySubscription = async (sub) => {
    const prevSnapshot = subscriptions;
    await runOptimisticUpdate({
      applyLocal: () =>
        setSubscriptions((prev) => prev.map((s) => (s.id === sub.id ? { ...s, status: 'closed' } : s))),
      request: () => cancelMySubscription(sub.id),
      onCommit: (updated) => {
        if (updated?.id) {
          setSubscriptions((prev) => prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s)));
        }
      },
      onRollback: () => setSubscriptions(prevSnapshot),
      successMessage: `Subscription ${sub.number} cancelled.`,
      errorMessage: 'Could not cancel subscription — reverted.',
    });
  };

  const handleCreateSubscription = async (e) => {
    e.preventDefault();
    if (!selectedPlanId) {
      notify.error('Please select a valid plan.');
      return;
    }

    const payload = {
      customer_id: user?.id || 3,
      plan_id: parseInt(selectedPlanId),
      start_date: startDate,
      payment_terms: paymentTerms,
      lines: [
        {
          product_id: parseInt(selectedProductId),
          quantity: parseInt(lineQuantity) || 1,
          unit_price: parseFloat(lineUnitPrice) || 0,
          tax_rate: parseFloat(lineTaxRate) || 0,
        },
      ],
    };

    const res = await createSubscription(payload);
    if (res.success) {
      notify.success(`Subscription ${res.data?.number} created in Draft.`);
      setShowCreateModal(false);
      fetchData();
    } else {
      const errMsg = res.message || res.error || 'Failed to create subscription.';
      notify.error(errMsg);
    }
  };

  const statusBadge = (status) => {
    const styles = {
      draft: 'bg-[var(--surface-empty)] text-neutral-800 dark:text-neutral-300 border-[var(--border-control)]',
      quotation: 'bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800',
      confirmed: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      active: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
      closed: 'bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    };
    return (
      <span className={`px-2.5 py-0.5 rounded-[var(--radius-pill)] text-xs font-semibold uppercase border-2 tracking-wider shrink-0 ${styles[status] || styles.draft}`}>
        {status}
      </span>
    );
  };

  const statuses = ['', 'draft', 'quotation', 'confirmed', 'active', 'closed'];
  const { sortedItems: sortedSubscriptions, sortKey: subSortKey, sortDir: subSortDir, toggleSort: toggleSubSort } = useSort(subscriptions, 'id', 'desc');

  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col gap-5 md:h-[calc(100vh-4rem)] md:overflow-hidden">
      {/* Header */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5 border-b border-[var(--border-subtle)]">
        <div>
          <h1 className="font-display text-3xl sm:text-[34px] font-semibold text-[var(--ink-primary)] tracking-tight leading-tight">
            {isCustomer ? 'My Subscriptions' : 'Subscriptions'}
          </h1>
          <p className="text-xs sm:text-sm text-[var(--ink-secondary)] mt-1">
            {isCustomer
              ? 'View and manage your active and past subscriptions'
              : 'Strict State Machine: Draft → Quotation → Confirmed → Active → Closed'}
          </p>
        </div>
        {user?.role !== 'customer' && (
          <button
            onClick={() => setShowCreateModal(true)}
            className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[44px] text-sm font-medium btn-theme-primary rounded-[var(--radius-pill)] shadow-theme-control transition w-full sm:w-auto"
          >
            <Plus className="w-4 h-4" />
            <span>New Subscription</span>
          </button>
        )}
      </div>

      {/* Filter Disclosure (< md collapsible, md+ inline) */}
      <div className="shrink-0 space-y-2">
        <div className="md:hidden">
          <button
            onClick={() => setFiltersOpen(!filtersOpen)}
            className="w-full flex items-center justify-between px-4 py-2.5 min-h-[44px] bg-[var(--surface-card)] border-2 border-[var(--border-subtle)] rounded-[var(--radius-inner)] text-sm font-medium text-neutral-800 dark:text-neutral-100 shadow-theme-control"
          >
            <span className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-black dark:text-[var(--accent-primary)]" />
              <span>Filter: {statusFilter ? statusFilter.toUpperCase() : 'ALL STATUSES'}</span>
            </span>
            {filtersOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>

        <div className={`${filtersOpen ? 'flex' : 'hidden'} md:flex flex-wrap items-center gap-2 pt-2 md:pt-0`}>
          {statuses.map((st) => (
            <button
              key={st}
              onClick={() => {
                setStatusFilter(st);
                setFiltersOpen(false);
              }}
              className={
                statusFilter === st
                  ? 'btn-theme-primary h-8 px-3.5 text-xs capitalize'
                  : 'btn-theme-secondary h-8 px-3.5 text-xs capitalize'
              }
            >
              {st ? st : 'All Statuses'}
            </button>
          ))}
        </div>
      </div>

      {/* Structured Div Grid for md (>= 768px) and lg (>= 1280px) */}
      <div className={`hidden md:flex md:flex-col flex-1 min-h-0 bg-[var(--surface-card)] rounded-[var(--radius-inner)] ${
        isCustomer ? 'border border-[var(--border-subtle)] shadow-theme-card' : 'border-2 border-[var(--border-subtle)] shadow-theme-control'
      } overflow-hidden transition-colors`}>
        <div className={`shrink-0 grid grid-cols-12 gap-4 px-5 py-3.5 bg-[var(--surface-muted)] ${
          isCustomer ? 'border-b border-[var(--border-subtle)]' : 'border-b-2 border-[var(--border-subtle)]'
        } text-xs font-semibold uppercase text-[var(--ink-muted)]`}>
          <div className="col-span-2"><SortableHeader label="Number" columnKey="number" sortKey={subSortKey} sortDir={subSortDir} onSort={toggleSubSort} /></div>
          <div className="col-span-3"><SortableHeader label="Customer" columnKey="customer_id" sortKey={subSortKey} sortDir={subSortDir} onSort={toggleSubSort} /></div>
          <div className="col-span-2"><SortableHeader label="Start Date" columnKey="start_date" sortKey={subSortKey} sortDir={subSortDir} onSort={toggleSubSort} /></div>
          <div className="col-span-2"><SortableHeader label="Lifecycle State" columnKey="status" sortKey={subSortKey} sortDir={subSortDir} onSort={toggleSubSort} /></div>
          <div className="col-span-3 text-right">{isCustomer ? 'Actions' : 'Allowed Transitions'}</div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {loading ? (
            <SkeletonTableRows rows={4} cols={5} />
          ) : sortedSubscriptions.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-[var(--ink-secondary)]">
              No {statusFilter ? `${statusFilter} ` : ''}subscriptions found.
            </div>
          ) : (
          sortedSubscriptions.map((sub) => (
            <div key={sub.id} className="grid grid-cols-12 gap-4 px-5 py-3.5 items-center hover:bg-neutral-50 dark:hover:bg-[#1a1a1a] transition">
              <div className="col-span-2 font-bold text-[var(--ink-primary)] font-mono text-xs break-all">
                {sub.number}
              </div>
              <div className="col-span-3">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[var(--ink-primary)] font-medium text-sm">
                    {sub.customer_email || `Customer #${sub.customer_id}`}
                  </span>
                  {sub.customer_region && (
                    <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase border border-[var(--border-control)] bg-[var(--surface-sage-tint)] text-[var(--ink-primary)] rounded-[var(--radius-pill)]">
                      {sub.customer_region}
                    </span>
                  )}
                </div>
                <div className="text-xs text-neutral-500 dark:text-neutral-600">{sub.payment_terms || 'Standard'}</div>
              </div>
              <div className="col-span-2 text-xs text-neutral-700 dark:text-neutral-500">{sub.start_date}</div>
              <div className="col-span-2">{statusBadge(sub.status)}</div>
              <div className="col-span-3 text-right">
                <div className="flex items-center justify-end gap-1.5 flex-wrap">
                  {isCustomer ? (
                    sub.status !== 'closed' && (
                      <button
                        onClick={() => handleCancelMySubscription(sub)}
                        className="btn-theme-danger h-8 px-3 text-xs"
                      >
                        Cancel
                      </button>
                    )
                  ) : (
                    <>
                      {sub.status === 'draft' && (
                        <button
                          onClick={() => handleStatusTransition(sub.id, 'quotation')}
                          className="px-2.5 py-1 text-xs font-medium bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-sky-800 dark:text-sky-300 border-2 border-sky-200 dark:border-sky-800 rounded-[var(--radius-pill)] transition"
                        >
                          Send Quotation
                        </button>
                      )}
                      {sub.status === 'quotation' && (
                        <button
                          onClick={() => handleStatusTransition(sub.id, 'confirmed')}
                          className="px-2.5 py-1 text-xs font-medium bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 border-2 border-amber-200 dark:border-amber-800 rounded-[var(--radius-pill)] transition"
                        >
                          Confirm
                        </button>
                      )}
                      {sub.status === 'confirmed' && (
                        <button
                          onClick={() => handleStatusTransition(sub.id, 'active')}
                          className="px-2.5 py-1 text-xs font-medium bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 border-2 border-emerald-200 dark:border-emerald-800 rounded-[var(--radius-pill)] transition"
                        >
                          Activate
                        </button>
                      )}
                      {sub.status !== 'closed' && (
                        <button
                          onClick={() => handleStatusTransition(sub.id, 'closed')}
                          className="px-2 py-1 text-xs font-medium text-neutral-600 hover:text-rose-600 dark:text-neutral-500 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-[var(--radius-pill)] transition"
                        >
                          Close
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          )))}
        </div>
      </div>

      {/* Card View below md (< 768px, phone base & sm) with Full-Width Action Buttons */}
      <div className="md:hidden space-y-3">
        {loading ? (
          <div className="bg-[var(--surface-card)] p-6 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] text-center text-sm text-[var(--ink-muted)]">
            Loading subscriptions...
          </div>
        ) : sortedSubscriptions.length === 0 ? (
          <div className="bg-[var(--surface-card)] p-6 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] text-center text-sm text-[var(--ink-secondary)]">
            No {statusFilter ? `${statusFilter} ` : ''}subscriptions found.
          </div>
        ) : (
        sortedSubscriptions.map((sub) => (
          <div key={sub.id} className={`bg-[var(--surface-card)] p-4 rounded-[var(--radius-inner)] ${
            isCustomer ? 'border border-[var(--border-subtle)] shadow-theme-card' : 'border-2 border-[var(--border-subtle)] shadow-theme-control'
          } space-y-3 transition-colors`}>
            <div className="flex justify-between items-start gap-2">
              <span className="font-mono font-bold text-xs text-[var(--ink-primary)] break-all">
                {sub.number}
              </span>
              {statusBadge(sub.status)}
            </div>
            <div className="text-xs text-neutral-600 dark:text-neutral-500 space-y-0.5">
              <div>Customer #{sub.customer_id} • Terms: {sub.payment_terms || 'Standard'}</div>
              <div>Starts: {sub.start_date}</div>
            </div>

            {/* Actions as Full-Width Buttons (min 44px touch target) */}
            <div className="pt-2 border-t-2 border-black/20 dark:border-[#2e2e2e] flex flex-col gap-2">
              {isCustomer ? (
                sub.status !== 'closed' && (
                  <button
                    onClick={() => handleCancelMySubscription(sub)}
                    className="btn-theme-danger w-full min-h-[44px]"
                  >
                    Cancel Subscription
                  </button>
                )
              ) : (
                <>
                  {sub.status === 'draft' && (
                    <button
                      onClick={() => handleStatusTransition(sub.id, 'quotation')}
                      className="w-full min-h-[44px] flex items-center justify-center px-4 py-2 text-sm font-semibold bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-sky-800 dark:text-sky-300 border-2 border-sky-200 dark:border-sky-800 rounded-[var(--radius-pill)] transition"
                    >
                      Send Quotation
                    </button>
                  )}
                  {sub.status === 'quotation' && (
                    <button
                      onClick={() => handleStatusTransition(sub.id, 'confirmed')}
                      className="w-full min-h-[44px] flex items-center justify-center px-4 py-2 text-sm font-semibold bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 border-2 border-amber-200 dark:border-amber-800 rounded-[var(--radius-pill)] transition"
                    >
                      Confirm Quotation
                    </button>
                  )}
                  {sub.status === 'confirmed' && (
                    <button
                      onClick={() => handleStatusTransition(sub.id, 'active')}
                      className="w-full min-h-[44px] flex items-center justify-center px-4 py-2 text-sm font-semibold bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 border-2 border-emerald-200 dark:border-emerald-800 rounded-[var(--radius-pill)] transition"
                    >
                      Activate Subscription
                    </button>
                  )}
                  {sub.status !== 'closed' && (
                    <button
                      onClick={() => handleStatusTransition(sub.id, 'closed')}
                      className="w-full min-h-[44px] flex items-center justify-center px-4 py-2 text-sm font-semibold text-rose-600 dark:text-rose-400 bg-rose-50/50 dark:bg-rose-950/30 border-2 border-rose-200 dark:border-rose-900/60 rounded-[var(--radius-pill)] hover:bg-rose-100 transition"
                    >
                      Close Subscription
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )))}
      </div>

      {/* Create Modal (Single column mobile, two column md+) */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-card)] rounded-[var(--radius-inner)] max-w-lg w-full p-5 sm:p-6 shadow-theme-card border-2 border-[var(--border-subtle)] my-auto space-y-4">
            <h3 className="text-lg font-bold text-[var(--ink-primary)]">Create Subscription (Draft)</h3>
            <form onSubmit={handleCreateSubscription} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                  Select Plan
                </label>
                <select
                  value={selectedPlanId}
                  onChange={(e) => setSelectedPlanId(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] font-medium"
                >
                  {plans.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.name} (₹{Number(pl.price).toLocaleString('en-IN')} / {pl.billing_period})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                    Start Date
                  </label>
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                    Payment Terms
                  </label>
                  <input
                    type="text"
                    value={paymentTerms}
                    onChange={(e) => setPaymentTerms(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)]"
                  />
                </div>
              </div>

              <div className="p-3.5 bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] space-y-3">
                <div className="text-xs font-bold text-neutral-800 dark:text-neutral-100 uppercase">
                  Subscription Line Item
                </div>
                <div>
                  <label className="block text-xs text-neutral-700 dark:text-neutral-500 mb-1">Product</label>
                  <select
                    value={selectedProductId}
                    onChange={(e) => {
                      setSelectedProductId(e.target.value);
                      const p = products.find((x) => x.id === parseInt(e.target.value));
                      if (p) setLineUnitPrice(p.sales_price);
                    }}
                    className="w-full px-3.5 py-2 min-h-[44px] text-sm bg-[var(--surface-card)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)]"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-neutral-700 dark:text-neutral-500 mb-1">Qty</label>
                    <input
                      type="number"
                      min="1"
                      value={lineQuantity}
                      onChange={(e) => setLineQuantity(e.target.value)}
                      className="w-full px-3 py-2 min-h-[44px] text-sm bg-[var(--surface-card)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-neutral-700 dark:text-neutral-500 mb-1">Price (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={lineUnitPrice}
                      onChange={(e) => setLineUnitPrice(e.target.value)}
                      className="w-full px-3 py-2 min-h-[44px] text-sm bg-[var(--surface-card)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-neutral-700 dark:text-neutral-500 mb-1">Tax (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={lineTaxRate}
                      onChange={(e) => setLineTaxRate(e.target.value)}
                      className="w-full px-3 py-2 min-h-[44px] text-sm bg-[var(--surface-card)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)]"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t-2 border-black/20 dark:border-[#2e2e2e]">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-[#1a1a1a] rounded-[var(--radius-pill)] transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] text-sm font-medium btn-theme-primary rounded-[var(--radius-pill)] shadow-theme-control transition"
                >
                  Create Subscription
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
