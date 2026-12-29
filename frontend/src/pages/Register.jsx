import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { registerUser } from '../services/api';
import notify from '../services/notify';
import { User, Mail, Lock, Check, X, Shield, ArrowRight } from 'lucide-react';

export default function Register() {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('customer');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  // Dynamic Password Policy Checks (8+ chars, upper, lower, special)
  const checks = {
    length: password.length >= 8,
    uppercase: /[A-Z]/.test(password),
    lowercase: /[a-z]/.test(password),
    special: /[^A-Za-z0-9]/.test(password),
  };
  const isPasswordValid = Object.values(checks).every(Boolean);

  const handleSubmit = async (e) => {
    e.preventDefault();

    // Layer 1 Client Validation
    if (!fullName.trim()) {
      notify.error('Please provide your full legal or business name.');
      return;
    }
    if (!email.trim() || !/\S+@\S+\.\S+/.test(email)) {
      notify.error('Please provide a valid email address.');
      return;
    }
    if (!isPasswordValid) {
      notify.error('Password does not meet all required security policy criteria.');
      return;
    }

    setLoading(true);
    const res = await registerUser({
      full_name: fullName,
      email,
      password,
      role,
    });
    setLoading(false);

    if (res.success) {
      notify.success('Account created successfully! Redirecting to login...');
      setTimeout(() => navigate('/login'), 1200);
    } else {
      const errMsg = res.message || res.error || 'Registration failed.';
      notify.error(errMsg);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[var(--surface-card)] border-2 border-[var(--border-subtle)] rounded-[var(--radius-inner)] shadow-theme-control p-5 sm:p-8 transition-colors">
        <div className="text-center mb-6">
          <div className="w-12 h-12 bg-[var(--surface-sage-tint)] dark:bg-[var(--surface-sage-tint)] border-2 border-black dark:border-[var(--accent-primary)] rounded-[var(--radius-inner)] flex items-center justify-center text-black dark:text-[var(--accent-primary)] mx-auto mb-3">
            <Shield className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-[var(--ink-primary)] tracking-tight">Create Account</h1>
          <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-500 mt-1">
            Register your IB Agents portal membership
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase tracking-wider mb-1.5">
                Full Name / Company
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-neutral-500 dark:text-neutral-600 absolute left-3.5 top-3.5" />
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Apex Technologies"
                  className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] text-base sm:text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 transition"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase tracking-wider mb-1.5">
                Account Role
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="w-full px-3.5 py-2.5 min-h-[44px] text-base sm:text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 transition font-medium"
              >
                <option value="customer">Customer (Portal)</option>
                <option value="staff">Staff (Operational)</option>
                <option value="admin">Admin (Director)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase tracking-wider mb-1.5">
              Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-neutral-500 dark:text-neutral-600 absolute left-3.5 top-3.5" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="billing@apex.com"
                className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] text-base sm:text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 transition"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase tracking-wider mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-neutral-500 dark:text-neutral-600 absolute left-3.5 top-3.5" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Create a strong password"
                className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] text-base sm:text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 transition"
              />
            </div>

            {/* Layer 1 Real-Time Password Policy Feedback */}
            <div className="mt-2.5 p-3.5 bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] space-y-1.5 text-xs">
              <div className="font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Password Security Requirements:
              </div>
              <div className={`flex items-center gap-1.5 ${checks.length ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-neutral-600 dark:text-neutral-500'}`}>
                {checks.length ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" /> : <X className="w-3.5 h-3.5 text-neutral-500 shrink-0" />}
                <span>At least 8 characters</span>
              </div>
              <div className={`flex items-center gap-1.5 ${checks.uppercase ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-neutral-600 dark:text-neutral-500'}`}>
                {checks.uppercase ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" /> : <X className="w-3.5 h-3.5 text-neutral-500 shrink-0" />}
                <span>At least one uppercase letter (A-Z)</span>
              </div>
              <div className={`flex items-center gap-1.5 ${checks.lowercase ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-neutral-600 dark:text-neutral-500'}`}>
                {checks.lowercase ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" /> : <X className="w-3.5 h-3.5 text-neutral-500 shrink-0" />}
                <span>At least one lowercase letter (a-z)</span>
              </div>
              <div className={`flex items-center gap-1.5 ${checks.special ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-neutral-600 dark:text-neutral-500'}`}>
                {checks.special ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" /> : <X className="w-3.5 h-3.5 text-neutral-500 shrink-0" />}
                <span>At least one special symbol (!@#$%^&*)</span>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[44px] py-2.5 px-4 btn-theme-primary font-medium text-sm rounded-[var(--radius-inner)] shadow-theme-control transition flex items-center justify-center gap-2 disabled:opacity-50 mt-4"
          >
            <span>{loading ? 'Creating Account...' : 'Complete Registration'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-neutral-600 dark:text-neutral-500">
          Already have an account?{' '}
          <Link to="/login" className="text-black dark:text-[var(--accent-primary)] hover:text-black dark:hover:text-indigo-300 font-semibold underline min-h-[44px] inline-flex items-center">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
