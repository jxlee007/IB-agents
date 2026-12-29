import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getDashboardSummary, getCurrentUser } from '../services/api';
import { SkeletonCardGrid } from '../components/Skeleton';
import notify from '../services/notify';
import { 
  Users, 
  IndianRupee, 
  Clock, 
  AlertTriangle, 
  Receipt, 
  CheckCircle, 
  RefreshCw,
  PlusCircle,
  ArrowUpRight
} from 'lucide-react';

export default function Dashboard() {
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [countdown, setCountdown] = useState(60);
  const user = getCurrentUser();

  const loadSummary = async (showToast = false) => {
    setLoading(true);
    const res = await getDashboardSummary();
    setLoading(false);
    if (res.success && res.data) {
      setSummary(res.data);
      if (showToast) {
        notify.info('Dashboard metrics updated from database.');
      }
    } else {
      notify.error(res.message || res.error || 'Failed to retrieve live reporting summary.');
    }
  };

  useEffect(() => {
    loadSummary(false);
    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          loadSummary(false);
          return 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col gap-5">
      {/* Welcome Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5 border-b border-[var(--border-subtle)]">
        <div>
          <h1 className="font-display text-3xl sm:text-[34px] font-semibold text-[var(--ink-primary)] tracking-tight leading-tight">
            Subscription Operations
          </h1>
          <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-500 mt-1">
            Real-time PostgreSQL recurring billing metrics and lifecycle monitoring
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            aria-live="off"
            className="flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] text-sm font-medium bg-[var(--surface-card)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-secondary)] shadow-theme-control w-full sm:w-auto whitespace-nowrap select-none cursor-default tabular-nums"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[var(--accent-primary)]' : 'text-[var(--ink-muted)]'}`} />
            <span>{loading ? 'Refreshing...' : `Live sync in ${countdown}s`}</span>
          </div>
          {user?.role === 'admin' && (
            <Link
              to="/subscriptions"
              className="flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] text-sm font-medium btn-theme-primary rounded-[var(--radius-pill)] shadow-theme-control transition w-full sm:w-auto"
            >
              <PlusCircle className="w-4 h-4" />
              <span>New Subscription</span>
            </Link>
          )}
        </div>
      </div>

      {/* KPI Cards Grid */}
      {loading && !summary ? (
        <SkeletonCardGrid count={4} />
      ) : (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        {/* Active Subscriptions */}
        <div className="bg-[var(--surface-card)] p-5 rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] shadow-theme-control flex flex-col justify-between transition-colors">
          <div className="flex items-center justify-between text-neutral-600 dark:text-neutral-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Active Subscriptions</span>
            <div className="w-9 h-9 rounded-[var(--radius-inner)] bg-[var(--surface-sage-tint)] dark:bg-[var(--surface-sage-tint)] text-black dark:text-[var(--accent-primary)] flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-3xl font-extrabold text-[var(--ink-primary)] truncate">
              {loading ? '...' : summary?.active_subscriptions ?? 0}
            </div>
            <div className="text-xs text-emerald-600 dark:text-emerald-400 font-medium mt-1 flex items-center gap-1">
              <span>● Live database count</span>
            </div>
          </div>
        </div>

        {/* Total Revenue */}
        <div className="bg-[var(--surface-card)] p-5 rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] shadow-theme-control flex flex-col justify-between transition-colors">
          <div className="flex items-center justify-between text-neutral-600 dark:text-neutral-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Total Collected Revenue</span>
            <div className="w-9 h-9 rounded-[var(--radius-inner)] bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <IndianRupee className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl sm:text-3xl font-extrabold text-[var(--ink-primary)] truncate">
              {loading ? '...' : `₹${Number(summary?.total_revenue || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
            </div>
            <div className="text-xs text-neutral-600 dark:text-neutral-500 font-medium mt-1">
              Settled payments in PostgreSQL
            </div>
          </div>
        </div>

        {/* Outstanding Receivables */}
        <div className="bg-[var(--surface-card)] p-5 rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] shadow-theme-control flex flex-col justify-between transition-colors">
          <div className="flex items-center justify-between text-neutral-600 dark:text-neutral-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Outstanding Amount</span>
            <div className="w-9 h-9 rounded-[var(--radius-inner)] bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Clock className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl sm:text-3xl font-extrabold text-[var(--ink-primary)] truncate">
              {loading ? '...' : `₹${Number(summary?.outstanding_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
            </div>
            <div className="text-xs text-amber-700 dark:text-amber-400 font-medium mt-1">
              Confirmed awaiting payment
            </div>
          </div>
        </div>

        {/* Overdue Invoices */}
        <div className="bg-[var(--surface-card)] p-5 rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] shadow-theme-control flex flex-col justify-between transition-colors">
          <div className="flex items-center justify-between text-neutral-600 dark:text-neutral-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Overdue Invoices</span>
            <div className="w-9 h-9 rounded-[var(--radius-inner)] bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-3xl font-extrabold text-rose-600 dark:text-rose-400 truncate">
              {loading ? '...' : summary?.overdue_invoices ?? 0}
            </div>
            <div className="text-xs text-neutral-600 dark:text-neutral-500 font-medium mt-1">
              Past due date requiring action
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Operational Breakdown & Quick Navigation */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Invoice Pipeline Status */}
        <div className="bg-[var(--surface-card)] p-5 sm:p-6 rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] shadow-theme-control space-y-4 transition-colors">
          <h2 className="text-base font-bold text-[var(--ink-primary)]">Invoice Billing Pipeline</h2>
          <div className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-[var(--radius-inner)] bg-[var(--surface-muted)] border-2 border-black/20 dark:border-[#404040]">
              <span className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 uppercase">Draft Invoices</span>
              <span className="text-sm font-bold text-[var(--ink-primary)]">{summary?.draft_invoices ?? 0}</span>
            </div>
            <div className="flex items-center justify-between p-3 rounded-[var(--radius-inner)] bg-amber-50/70 dark:bg-amber-950/30 border-2 border-amber-100 dark:border-amber-900/50">
              <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 uppercase">Confirmed (Pending)</span>
              <span className="text-sm font-bold text-amber-900 dark:text-amber-200">{summary?.confirmed_invoices ?? 0}</span>
            </div>
            <div className="flex items-center justify-between p-3 rounded-[var(--radius-inner)] bg-emerald-50/70 dark:bg-emerald-950/30 border-2 border-emerald-100 dark:border-emerald-900/50">
              <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 uppercase">Paid & Reconciled</span>
              <span className="text-sm font-bold text-emerald-900 dark:text-emerald-200">{summary?.paid_invoices ?? 0}</span>
            </div>
          </div>
        </div>

        {/* 3-Click Navigation Shortcuts */}
        <div className="lg:col-span-2 bg-[var(--surface-card)] p-5 sm:p-6 rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] shadow-theme-control space-y-4 transition-colors">
          <h2 className="text-base font-bold text-[var(--ink-primary)]">Core Workflow Actions (3-Click Navigation)</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Link
              to="/products"
              className="flex items-start gap-3 p-4 rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] hover:border-indigo-400 dark:hover:border-[var(--accent-primary)] hover:bg-[var(--surface-sage-tint)] dark:hover:bg-indigo-950/30 transition group min-h-[44px]"
            >
              <div className="w-9 h-9 rounded-[var(--radius-inner)] bg-[var(--surface-sage-tint)] dark:bg-[var(--surface-sage-tint)] group-hover:bg-[var(--brand-primary)] text-[var(--ink-inverse)] border-[var(--border-control)] text-black dark:text-[var(--accent-primary)] group-hover:text-white flex items-center justify-center shrink-0 transition">
                <ArrowUpRight className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-[var(--ink-primary)] truncate">Manage Catalog & Plans</div>
                <div className="text-xs text-neutral-600 dark:text-neutral-500 mt-0.5 line-clamp-2">Define products, billing periods, and pricing</div>
              </div>
            </Link>

            <Link
              to="/subscriptions"
              className="flex items-start gap-3 p-4 rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] hover:border-indigo-400 dark:hover:border-[var(--accent-primary)] hover:bg-[var(--surface-sage-tint)] dark:hover:bg-indigo-950/30 transition group min-h-[44px]"
            >
              <div className="w-9 h-9 rounded-[var(--radius-inner)] bg-[var(--surface-sage-tint)] dark:bg-[var(--surface-sage-tint)] group-hover:bg-[var(--brand-primary)] text-[var(--ink-inverse)] border-[var(--border-control)] text-black dark:text-[var(--accent-primary)] group-hover:text-white flex items-center justify-center shrink-0 transition">
                <ArrowUpRight className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-[var(--ink-primary)] truncate">Subscription Lifecycle</div>
                <div className="text-xs text-neutral-600 dark:text-neutral-500 mt-0.5 line-clamp-2">Transition Draft → Confirmed → Active → Closed</div>
              </div>
            </Link>

            <Link
              to="/invoices"
              className="flex items-start gap-3 p-4 rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] hover:border-indigo-400 dark:hover:border-[var(--accent-primary)] hover:bg-[var(--surface-sage-tint)] dark:hover:bg-indigo-950/30 transition group min-h-[44px]"
            >
              <div className="w-9 h-9 rounded-[var(--radius-inner)] bg-[var(--surface-sage-tint)] dark:bg-[var(--surface-sage-tint)] group-hover:bg-[var(--brand-primary)] text-[var(--ink-inverse)] border-[var(--border-control)] text-black dark:text-[var(--accent-primary)] group-hover:text-white flex items-center justify-center shrink-0 transition">
                <ArrowUpRight className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-[var(--ink-primary)] truncate">Recurring Invoicing & Tax</div>
                <div className="text-xs text-neutral-600 dark:text-neutral-500 mt-0.5 line-clamp-2">Generate period invoices with double-billing guard</div>
              </div>
            </Link>

            <Link
              to="/payments"
              className="flex items-start gap-3 p-4 rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] hover:border-indigo-400 dark:hover:border-[var(--accent-primary)] hover:bg-[var(--surface-sage-tint)] dark:hover:bg-indigo-950/30 transition group min-h-[44px]"
            >
              <div className="w-9 h-9 rounded-[var(--radius-inner)] bg-[var(--surface-sage-tint)] dark:bg-[var(--surface-sage-tint)] group-hover:bg-[var(--brand-primary)] text-[var(--ink-inverse)] border-[var(--border-control)] text-black dark:text-[var(--accent-primary)] group-hover:text-white flex items-center justify-center shrink-0 transition">
                <ArrowUpRight className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-[var(--ink-primary)] truncate">Payment Collection</div>
                <div className="text-xs text-neutral-600 dark:text-neutral-500 mt-0.5 line-clamp-2">Record payments against confirmed invoices</div>
              </div>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
