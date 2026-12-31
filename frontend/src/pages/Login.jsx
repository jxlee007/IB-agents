import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { loginUser, requestPasswordReset } from '../services/api';
import notify from '../services/notify';
import { Lock, Mail, ArrowRight, KeyRound, X } from 'lucide-react';

export default function Login({ onAuthSuccess }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [demoRegion, setDemoRegion] = useState('IN');
  const [loading, setLoading] = useState(false);

  const DEMO_CUSTOMER_BY_REGION = {
    IN: { email: 'aarav.in@demo.local', password: 'Demo@1234' },
    US: { email: 'alex.us@demo.local', password: 'Demo@1234' },
    EU: { email: 'lukas.eu@demo.local', password: 'Demo@1234' },
  };
  const [showResetModal, setShowResetModal] = useState(false);

  React.useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && showResetModal) {
        setShowResetModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showResetModal]);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const navigate = useNavigate();

  // Layer 1 Client-Side Quick Form Validation
  const validateForm = () => {
    if (!email.trim()) {
      notify.error('Please provide your registered account email.');
      return false;
    }
    if (!/\S+@\S+\.\S+/.test(email)) {
      notify.error('Please enter a valid email address (e.g., name@company.com).');
      return false;
    }
    if (!password) {
      notify.error('Please enter your account password.');
      return false;
    }
    return true;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!validateForm()) return;

    setLoading(true);
    const res = await loginUser(email, password);
    setLoading(false);

    if (res.success) {
      notify.success('Logged in successfully.');
      if (onAuthSuccess) onAuthSuccess(res.data?.user);
      const role = res.data?.user?.role;
      navigate(role === 'admin' || role === 'staff' ? '/' : '/ib-agent');
    } else {
      const errMsg = res.message || res.error || 'Authentication failed. Please verify your credentials.';
      notify.error(errMsg);
    }
  };

  const handlePasswordReset = async (e) => {
    e.preventDefault();
    if (!resetEmail.trim() || !/\S+@\S+\.\S+/.test(resetEmail)) {
      notify.error('Please enter a valid email address for password reset.');
      return;
    }

    setResetLoading(true);
    const res = await requestPasswordReset(resetEmail.trim());
    setResetLoading(false);

    notify.fromApiResponse(
      res,
      'If an account exists with this email address, a password reset link has been dispatched.'
    );
    setShowResetModal(false);
    setResetEmail('');
  };

  const fillCredentials = (demoEmail, demoPassword) => {
    setEmail(demoEmail);
    setPassword(demoPassword);
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[var(--surface-card)] border-2 border-[var(--border-subtle)] rounded-[var(--radius-inner)] shadow-theme-control p-5 sm:p-8 transition-colors">
        <div className="text-center mb-6">
          <div className="w-12 h-12 bg-[var(--surface-sage-tint)] dark:bg-[var(--surface-sage-tint)] border-2 border-black dark:border-[var(--accent-primary)] rounded-[var(--radius-inner)] flex items-center justify-center text-black dark:text-[var(--accent-primary)] mx-auto mb-3">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[var(--ink-primary)] tracking-tight">Sign in to IB Agents</h1>
          <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-500 mt-1">
            Access your subscriptions, invoices, and billing portal
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase tracking-wider mb-1.5">
              Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-neutral-500 dark:text-neutral-600 absolute left-3.5 top-3.5" />
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@ibauditagent.com"
                className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] text-base sm:text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--brand-primary)] transition"
              />
            </div>
          </div>

          <div>
            <div className="flex justify-between items-center mb-1.5">
              <label htmlFor="login-password" className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase tracking-wider">
                Password
              </label>
              <button
                type="button"
                onClick={() => setShowResetModal(true)}
                className="text-xs text-black dark:text-[var(--accent-primary)] hover:text-black dark:hover:text-[var(--accent-primary)] hover:underline inline-flex items-center"
              >
                Forgot Password?
              </button>
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 text-neutral-500 dark:text-neutral-600 absolute left-3.5 top-3.5" />
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] text-base sm:text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--brand-primary)] transition"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[44px] py-2.5 px-4 btn-theme-primary font-medium text-sm rounded-[var(--radius-pill)] shadow-theme-control transition flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <span>{loading ? 'Authenticating...' : 'Sign In'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        {/* Quick Demo Accounts */}
        <div className="mt-6 pt-6 border-t-2 border-black/20 dark:border-[#2e2e2e]">
          <div className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-600 uppercase tracking-wider text-center mb-2.5">
            Quick Demo Accounts (One-Click)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => fillCredentials('admin@ibauditagent.com', 'Admin@1234')}
              className="min-h-[44px] py-2 px-3 bg-[var(--surface-muted)] hover:bg-[var(--surface-sage-tint)] dark:hover:bg-slate-700 border-2 border-[var(--border-control)] hover:border-black text-neutral-800 dark:text-neutral-100 hover:text-black dark:hover:text-[var(--accent-primary)] rounded-[var(--radius-pill)] text-xs font-semibold transition text-center"
            >
              👑 Admin
            </button>
            <button
              type="button"
              onClick={() => fillCredentials('staff@ibauditagent.com', 'Staff@1234')}
              className="min-h-[44px] py-2 px-3 bg-[var(--surface-muted)] hover:bg-[var(--surface-sage-tint)] dark:hover:bg-slate-700 border-2 border-[var(--border-control)] hover:border-black text-neutral-800 dark:text-neutral-100 hover:text-black dark:hover:text-[var(--accent-primary)] rounded-[var(--radius-pill)] text-xs font-semibold transition text-center"
            >
              💼 Staff
            </button>
            <button
              type="button"
              onClick={() => {
                const creds = DEMO_CUSTOMER_BY_REGION[demoRegion] || DEMO_CUSTOMER_BY_REGION.IN;
                fillCredentials(creds.email, creds.password);
              }}
              className="min-h-[44px] py-2 px-3 bg-[var(--surface-muted)] hover:bg-[var(--surface-sage-tint)] dark:hover:bg-slate-700 border-2 border-[var(--border-control)] hover:border-black text-neutral-800 dark:text-neutral-100 hover:text-black dark:hover:text-[var(--accent-primary)] rounded-[var(--radius-pill)] text-xs font-semibold transition text-center"
            >
              🏢 Customer
            </button>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3">
            <label
              htmlFor="demo-customer-region"
              className="text-[11px] font-semibold text-[var(--ink-secondary)] uppercase tracking-wider shrink-0"
            >
              Customer Region
            </label>
            <select
              id="demo-customer-region"
              value={demoRegion}
              onChange={(e) => {
                const next = e.target.value;
                setDemoRegion(next);
                const creds = DEMO_CUSTOMER_BY_REGION[next];
                if (creds) fillCredentials(creds.email, creds.password);
              }}
              className="flex-1 min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-[var(--surface-muted)] border border-[var(--border-control)] rounded-[var(--radius-pill)] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
            >
              <option value="IN">India (IN — ₹ / GSTIN)</option>
              <option value="US">United States (US — $ / EIN)</option>
              <option value="EU">European Union (EU — € / VAT ID)</option>
            </select>
          </div>
        </div>

        <p className="mt-5 text-center text-xs text-neutral-600 dark:text-neutral-500">
          Don't have an account yet?{' '}
          <Link to="/register" className="text-black dark:text-[var(--accent-primary)] hover:text-black dark:hover:text-[var(--accent-primary)] font-semibold underline min-h-[44px] inline-flex items-center">
            Register new account
          </Link>
        </p>
      </div>

      {/* Forgot Password Modal */}
      {showResetModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reset password"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          onClick={() => setShowResetModal(false)}
        >
          <div
            className="bg-[var(--surface-card)] border-2 border-[var(--border-subtle)] rounded-[var(--radius-inner)] p-6 w-full max-w-sm shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-black dark:text-[var(--accent-primary)]" />
                <h3 className="font-semibold text-[var(--ink-primary)]">Reset Password</h3>
              </div>
              <button
                type="button"
                aria-label="Close reset password modal"
                onClick={() => setShowResetModal(false)}
                className="p-1 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[var(--radius-pill)] text-neutral-500 hover:text-neutral-700 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-neutral-600 dark:text-neutral-500">
              Enter your account email to receive a password reset link.
            </p>
            <form onSubmit={handlePasswordReset} className="space-y-4">
              <input
                type="email"
                required
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                placeholder="name@ibauditagent.com"
                className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowResetModal(false)}
                  className="px-4 py-2 min-h-[44px] text-sm font-medium text-neutral-800 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-[#1a1a1a] rounded-[var(--radius-pill)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetLoading}
                  className="px-4 py-2 min-h-[44px] text-sm font-medium btn-theme-primary rounded-[var(--radius-pill)] disabled:opacity-50"
                >
                  {resetLoading ? 'Sending...' : 'Send Link'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
