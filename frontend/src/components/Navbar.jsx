import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getCurrentUser, getAuthToken, logoutUser } from '../services/api';
import { useTheme } from '../utils/theme';
import notify from '../services/notify';
import {
  LayoutDashboard,
  Package,
  Repeat,
  Receipt,
  CreditCard,
  LogOut,
  LogIn,
  UserPlus,
  Menu,
  X,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Sun,
  Moon,
} from 'lucide-react';

export default function Navbar({ user: propUser, onLogout: propOnLogout }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const user = propUser !== undefined ? propUser : getCurrentUser();
  const token = getAuthToken();
  const isAuthenticated = Boolean(user || token);
  const { isDark, toggleTheme } = useTheme();

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  useEffect(() => {
    document.body.style.overflow = mobileMenuOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileMenuOpen]);

  const handleLogout = async () => {
    await logoutUser();
    if (propOnLogout) propOnLogout();
    notify.info('Logged out successfully.');
    setMobileMenuOpen(false);
    navigate('/login');
  };

  const isCustomer = user?.role === 'customer';

  const navLinks = [
    { name: 'Dashboard', path: '/', icon: LayoutDashboard, roles: ['admin', 'staff'] },
    { name: 'Products', path: '/products', icon: Package, roles: ['admin', 'staff'] },
    { name: isCustomer ? 'My Subscriptions' : 'Subscriptions', path: '/subscriptions', icon: Repeat, roles: ['admin', 'staff', 'customer'] },
    { name: isCustomer ? 'My Invoices' : 'Invoices', path: '/invoices', icon: Receipt, roles: ['admin', 'staff', 'customer'] },
    { name: 'Payments', path: '/payments', icon: CreditCard, roles: ['admin', 'staff'] },
    { name: 'IB Sales Agent', path: '/ib-agent', icon: Sparkles, roles: ['customer'] },
    { name: 'Audit', path: '/audit', icon: ShieldAlert, roles: ['admin', 'staff'] },
  ];

  const visibleLinks = navLinks.filter(
    (item) => !user || item.roles.includes(user.role || 'customer')
  );

  return (
    <header
      className="sticky top-0 z-40 transition-colors duration-150"
      style={{
        backgroundColor: 'var(--bg-canvas)',
        borderBottom: 'var(--border-width) solid var(--border-subtle)',
      }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16 gap-3">
          {/* Terracotta 5-bar waveform brand mark + Source Serif 4 wordmark */}
          <Link to="/" className="flex items-center gap-2.5 shrink-0 whitespace-nowrap min-h-[40px]">
            <span className="brand-mark" aria-hidden="true">
              <span style={{ height: '8px' }} />
              <span style={{ height: '15px' }} />
              <span style={{ height: '22px' }} />
              <span style={{ height: '14px' }} />
              <span style={{ height: '9px' }} />
            </span>
            <span className="font-display text-[20px] font-bold tracking-tight text-[var(--ink-primary)] whitespace-nowrap">
              IB Agents
            </span>
          </Link>

          {/* Desktop Navigation — single-line, zero overlap (collapses to drawer below lg / 1024px) */}
          <nav className="hidden lg:flex items-center gap-1 min-w-0">
            {isAuthenticated &&
              visibleLinks.map((item) => {
                const Icon = item.icon;
                const isActive = location.pathname === item.path;
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    className={`inline-flex items-center gap-1.5 px-2.5 lg:px-3 h-9 text-xs font-semibold whitespace-nowrap shrink-0 transition ${
                      isActive ? 'btn-theme-primary' : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-pill-hover)] rounded-[var(--radius-pill)]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{item.name}</span>
                  </Link>
                );
              })}
          </nav>

          {/* Desktop Actions */}
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <button
              onClick={toggleTheme}
              className="btn-theme-secondary h-9 w-9 p-0"
              title={isDark ? 'Switch to light mode (i.html theme)' : 'Switch to AMOLED dark mode (neo-brutalist)'}
              aria-label="Toggle theme"
            >
              {isDark ? (
                <Sun className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
              ) : (
                <Moon className="w-4 h-4" style={{ color: 'var(--ink-primary)' }} />
              )}
            </button>

            {isAuthenticated && user ? (
              <div
                className="flex items-center gap-2.5 pl-2.5 shrink-0"
                style={{ borderLeft: '1px solid var(--border-subtle)' }}
              >
                <div className="text-right hidden lg:block">
                  <div className="text-xs font-semibold text-[var(--ink-primary)] truncate max-w-[130px]">
                    {user.full_name || user.email}
                  </div>
                  <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                    <ShieldCheck className="w-3 h-3 inline" />
                    {user.role}
                  </div>
                </div>
                <button
                  onClick={handleLogout}
                  className="btn-theme-danger h-9 w-9 p-0"
                  title="Logout"
                  aria-label="Logout"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link to="/login" className="btn-theme-secondary h-9 px-3.5">
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Login</span>
                </Link>
                <Link to="/register" className="btn-theme-primary h-9 px-3.5">
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Register</span>
                </Link>
              </div>
            )}
          </div>

          {/* Mobile & Tablet Controls */}
          <div className="lg:hidden flex items-center gap-2 shrink-0">
            <button
              onClick={toggleTheme}
              className="btn-theme-secondary h-10 w-10 p-0"
              aria-label="Toggle color theme"
            >
              {isDark ? (
                <Sun className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="btn-theme-primary h-10 w-10 p-0"
              aria-label="Open navigation drawer"
            >
              <Menu className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Mobile & Tablet Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex justify-end" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-black/65"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />

          <div
            className="relative w-full max-w-xs h-full flex flex-col justify-between z-10 overflow-y-auto"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderLeft: 'var(--border-width) solid var(--border-subtle)',
            }}
          >
            <div>
              <div
                className="flex items-center justify-between p-4"
                style={{ borderBottom: 'var(--border-width) solid var(--border-subtle)' }}
              >
                <div className="flex items-center gap-2">
                  <span className="brand-mark" aria-hidden="true">
                    <span style={{ height: '7px' }} />
                    <span style={{ height: '14px' }} />
                    <span style={{ height: '20px' }} />
                    <span style={{ height: '13px' }} />
                    <span style={{ height: '8px' }} />
                  </span>
                  <span className="font-display font-bold text-[var(--ink-primary)] text-base">
                    IB Agents
                  </span>
                </div>
                <button
                  onClick={() => setMobileMenuOpen(false)}
                  className="btn-theme-secondary h-9 w-9 p-0"
                  aria-label="Close navigation drawer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {isAuthenticated && user && (
                <div
                  className="p-4"
                  style={{
                    backgroundColor: 'var(--surface-muted)',
                    borderBottom: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="text-sm font-semibold text-[var(--ink-primary)] truncate">
                    {user.full_name || user.email}
                  </div>
                  <div className="inline-flex items-center gap-1 text-xs font-bold uppercase mt-0.5 tracking-wider text-[var(--accent-primary)]">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{user.role}</span>
                  </div>
                </div>
              )}

              <nav className="p-4 space-y-2">
                {isAuthenticated ? (
                  visibleLinks.map((item) => {
                    const Icon = item.icon;
                    const isActive = location.pathname === item.path;
                    return (
                      <Link
                        key={item.path}
                        to={item.path}
                        onClick={() => setMobileMenuOpen(false)}
                        className={`w-full justify-start px-4 py-3 text-sm ${
                          isActive ? 'btn-theme-primary' : 'btn-theme-secondary'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.name}</span>
                      </Link>
                    );
                  })
                ) : (
                  <div className="space-y-2 pt-2">
                    <Link to="/login" onClick={() => setMobileMenuOpen(false)} className="btn-theme-secondary w-full py-3">
                      <LogIn className="w-4 h-4" />
                      <span>Sign In</span>
                    </Link>
                    <Link to="/register" onClick={() => setMobileMenuOpen(false)} className="btn-theme-primary w-full py-3">
                      <UserPlus className="w-4 h-4" />
                      <span>Register Account</span>
                    </Link>
                  </div>
                )}
              </nav>
            </div>

            {isAuthenticated && (
              <div className="p-4" style={{ borderTop: 'var(--border-width) solid var(--border-subtle)' }}>
                <button onClick={handleLogout} className="btn-theme-danger w-full py-3">
                  <LogOut className="w-4 h-4" />
                  <span>Logout</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
