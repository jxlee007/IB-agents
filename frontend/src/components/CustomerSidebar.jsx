import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Receipt, Sparkles, Repeat, Sun, Moon, LogOut, X, SquarePen, MessageSquare, Mic, History } from 'lucide-react';
import SegmentedTabs from './SegmentedTabs';
import { getAgentSessions, logoutUser } from '../services/api';
import { useTheme } from '../utils/theme';
import notify from '../services/notify';

const CUSTOMER_LINKS = [
  { name: 'IB Sales Agent', path: '/ib-agent', icon: Sparkles },
  { name: 'My Subscriptions', path: '/subscriptions', icon: Repeat },
  { name: 'My Invoices', path: '/invoices', icon: Receipt },
];

export default function CustomerSidebar({ user, onLogout }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [hoverOpen, setHoverOpen] = useState(false);
  const [agentMode, setAgentMode] = useState('text'); // 'text' | 'voice'
  const [sessions, setSessions] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const location = useLocation();
  const navigate = useNavigate();
  const { isDark, toggleTheme } = useTheme();

  const loadSessions = async () => {
    try {
      const res = await getAgentSessions();
      if (res.success && Array.isArray(res.data)) {
        setSessions(res.data);
      }
    } catch {
      // keep sidebar quiet on transient failure
    }
  };

  useEffect(() => {
    loadSessions();
    const onSessionsUpdated = () => loadSessions();
    const onActiveSession = (e) => setActiveSessionId(e.detail ?? null);
    window.addEventListener('ib:sessions-updated', onSessionsUpdated);
    window.addEventListener('ib:active-session', onActiveSession);
    return () => {
      window.removeEventListener('ib:sessions-updated', onSessionsUpdated);
      window.removeEventListener('ib:active-session', onActiveSession);
    };
  }, []);

  useEffect(() => {
    if (hoverOpen || drawerOpen) {
      loadSessions();
    }
  }, [hoverOpen, drawerOpen]);

  useEffect(() => {
    setDrawerOpen(false);
    setHoverOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
        setHoverOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleAgentModeChange = (nextMode) => {
    setAgentMode(nextMode);
    window.dispatchEvent(new CustomEvent('ib:agent-view-mode', { detail: nextMode }));
  };

  const handleLogout = async () => {
    await logoutUser();
    if (onLogout) onLogout();
    notify.info('Logged out successfully.');
    setDrawerOpen(false);
    setHoverOpen(false);
    navigate('/login');
  };

  const handleNewChat = () => {
    setDrawerOpen(false);
    setHoverOpen(false);
    if (location.pathname !== '/ib-agent') {
      navigate('/ib-agent');
      setTimeout(() => window.dispatchEvent(new Event('ib:new-chat')), 80);
    } else {
      window.dispatchEvent(new Event('ib:new-chat'));
    }
  };

  const handleSelectSession = (id) => {
    setDrawerOpen(false);
    setHoverOpen(false);
    setActiveSessionId(id);
    if (location.pathname !== '/ib-agent') {
      navigate('/ib-agent');
      setTimeout(() => window.dispatchEvent(new CustomEvent('ib:select-session', { detail: id })), 80);
    } else {
      window.dispatchEvent(new CustomEvent('ib:select-session', { detail: id }));
    }
  };

  const menuContent = (
    <div className="flex flex-col flex-1 justify-between pt-4 min-h-0 select-none overflow-hidden">
      <div className="flex flex-col flex-1 min-h-0 space-y-4 overflow-hidden">
        <button
          type="button"
          onClick={handleNewChat}
          className="btn-theme-secondary w-full h-10 shrink-0 justify-start px-3.5 gap-2.5 text-sm font-semibold"
        >
          <SquarePen className="w-4 h-4 shrink-0" />
          <span>New session</span>
        </button>

        <nav className="space-y-1.5 shrink-0" aria-label="Customer navigation">
          {CUSTOMER_LINKS.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                className={`flex items-center gap-2.5 w-full h-10 px-3.5 text-sm font-semibold transition ${
                  active
                    ? 'btn-theme-primary shadow-none justify-start'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-pill-hover)] rounded-[var(--radius-pill)]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.name}</span>
              </Link>
            );
          })}
        </nav>

        <div
          className="flex flex-col flex-1 min-h-0 pt-3 overflow-hidden"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1.5 px-2 pb-2 text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--ink-muted)] shrink-0">
            <History className="w-3 h-3" />
            <span>Session history</span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-1">
            {sessions.length === 0 ? (
              <div className="px-2 py-2 text-xs text-[var(--ink-muted)]">No saved sessions yet.</div>
            ) : (
              sessions.map((s) => {
                const isActive = activeSessionId === s.id && location.pathname === '/ib-agent';
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleSelectSession(s.id)}
                    title={s.title || `Session #${s.id}`}
                    className={`w-full text-left px-3 py-2 text-xs font-medium rounded-[var(--radius-inner)] truncate transition cursor-pointer ${
                      isActive
                        ? 'text-[var(--ink-primary)] font-semibold'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-pill-hover)]'
                    }`}
                    style={isActive ? { backgroundColor: 'var(--surface-sage-tint)' } : undefined}
                  >
                    {s.title || `Session #${s.id}`}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>

      <div
        className="pt-4 px-1 shrink-0"
        style={{ borderTop: '1px solid var(--border-subtle)' }}
      >
        <div className="text-xs font-semibold text-[var(--ink-primary)] truncate">
          {user?.full_name || user?.email}
        </div>
        <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
          Customer
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Top-Left Logo Trigger (hover opens menu on desktop; click toggles drawer on mobile) */}
      <div
        className="fixed top-0 left-0 z-40"
        onMouseEnter={() => setHoverOpen(true)}
        onMouseLeave={() => setHoverOpen(false)}
      >
        {/* Always-visible minimal logo in top-left corner */}
        <div className="px-4 py-3.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
            className="flex items-center gap-2 whitespace-nowrap cursor-pointer bg-transparent border-0 p-0"
          >
            <Receipt
              className="w-5 h-5 shrink-0"
              style={{ color: 'var(--accent-primary)' }}
              aria-hidden="true"
            />
            <span className="font-display text-[20px] font-bold tracking-tight text-[var(--ink-primary)]">
              IB Agents
            </span>
          </button>
        </div>

        {/* Desktop hover-revealed collapsible sidebar menu */}
        <aside
          className={`hidden md:flex flex-col fixed top-0 left-0 h-screen w-64 px-4 pb-4 pt-3.5 transition-all duration-200 ease-out ${
            hoverOpen
              ? 'opacity-100 translate-x-0 pointer-events-auto'
              : 'opacity-0 -translate-x-3 pointer-events-none'
          }`}
          style={{
            backgroundColor: 'var(--surface-card)',
            borderRight: 'var(--border-width) solid var(--border-subtle)',
            boxShadow: 'var(--shadow-card)',
          }}
        >
          <div className="flex items-center gap-2 px-1 pb-2">
            <Receipt
              className="w-5 h-5 shrink-0"
              style={{ color: 'var(--accent-primary)' }}
              aria-hidden="true"
            />
            <span className="font-display text-[20px] font-bold tracking-tight text-[var(--ink-primary)]">
              IB Agents
            </span>
          </div>
          {menuContent}
        </aside>
      </div>

      {/* Top-Right Floating Corner Controls (Text/Voice switch + Theme + Logout) */}
      <div className="fixed top-3.5 right-4 z-30 flex items-center gap-2">
        {location.pathname === '/ib-agent' && (
          <SegmentedTabs
            ariaLabel="Agent view mode"
            activeTab={agentMode}
            onChange={handleAgentModeChange}
            tabs={[
              { id: 'text', label: 'Text', icon: MessageSquare },
              { id: 'voice', label: 'Voice', icon: Mic },
            ]}
          />
        )}
        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle theme"
          title={isDark ? 'Switch to light mode' : 'Switch to AMOLED dark mode'}
          className="btn-theme-secondary h-9 w-9 p-0 shadow-theme-control"
        >
          {isDark ? (
            <Sun className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
          ) : (
            <Moon className="w-4 h-4" />
          )}
        </button>
        <button
          type="button"
          onClick={handleLogout}
          aria-label="Logout"
          title="Logout"
          className="btn-theme-danger h-9 px-3.5 gap-1.5 text-xs shadow-theme-control"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Logout</span>
        </button>
      </div>

      {/* Mobile Slide-Out Sidebar Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex" role="dialog" aria-modal="true" aria-label="Customer menu">
          <div className="fixed inset-0 bg-black/60" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
          <aside
            className="relative w-64 max-w-[82vw] h-full z-10 flex flex-col p-4"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderRight: 'var(--border-width) solid var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <Receipt
                  className="w-5 h-5 shrink-0"
                  style={{ color: 'var(--accent-primary)' }}
                  aria-hidden="true"
                />
                <span className="font-display text-[20px] font-bold tracking-tight text-[var(--ink-primary)]">
                  IB Agents
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close sidebar"
                className="btn-theme-secondary h-8 w-8 p-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {menuContent}
          </aside>
        </div>
      )}
    </>
  );
}
