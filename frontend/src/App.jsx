import React, { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import Navbar from './components/Navbar';
import CustomerSidebar from './components/CustomerSidebar';
import { PageSkeleton } from './components/Skeleton';
import { restoreSession, getCurrentUser } from './services/api';
import notify from './services/notify';
import { useTheme } from './utils/theme';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const ProductsPage = lazy(() => import('./pages/ProductsPage'));
const SubscriptionsPage = lazy(() => import('./pages/SubscriptionsPage'));
const InvoicesPage = lazy(() => import('./pages/InvoicesPage'));
const PaymentsPage = lazy(() => import('./pages/PaymentsPage'));
const IBAgentPage = lazy(() => import('./pages/IBAgentPage'));
const AuditFlagsPage = lazy(() => import('./pages/AuditFlagsPage'));

function ProtectedRoute({ user, children }) {
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return children;
}

function PublicOnlyRoute({ user, children }) {
  if (user) {
    const dest = user?.role === 'admin' || user?.role === 'staff' ? '/' : '/ib-agent';
    return <Navigate to={dest} replace />;
  }
  return children;
}

export default function App() {
  const [currentUser, setCurrentUser] = useState(null);
  const [sessionHydrated, setSessionHydrated] = useState(false);
  const { isDark } = useTheme();
  const [isMdUp, setIsMdUp] = useState(
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );

  useEffect(() => {
    const handleResize = () => setIsMdUp(window.innerWidth >= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const handleOffline = () => {
      notify.warning('You are offline. Changes will not be saved.', {
        toastId: 'offline-status',
      });
    };
    const handleOnline = () => {
      notify.info('Back online.', {
        toastId: 'online-status',
      });
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  useEffect(() => {
    // Silent hydration from httpOnly cookie on page load / browser refresh
    restoreSession()
      .then((user) => {
        setCurrentUser(user);
      })
      .catch(() => {
        setCurrentUser(null);
      })
      .finally(() => {
        setSessionHydrated(true);
      });
  }, []);

  const handleAuthSuccess = (user) => {
    setCurrentUser(user || getCurrentUser());
  };

  const handleLogout = () => {
    setCurrentUser(null);
  };

  const isCustomer = currentUser?.role === 'customer';

  return (
    <BrowserRouter>
      <div
        className={`font-sans bg-[var(--bg-canvas)] text-[var(--ink-primary)] ${
          isCustomer ? 'h-screen flex overflow-hidden' : 'min-h-screen flex flex-col'
        }`}
      >
        {isCustomer ? (
          <CustomerSidebar user={currentUser} onLogout={handleLogout} />
        ) : (
          <Navbar user={currentUser} onLogout={handleLogout} />
        )}
        <ToastContainer
          position={isMdUp ? 'bottom-left' : 'bottom-center'}
          theme={isDark ? 'dark' : 'light'}
          newestOnTop
          closeOnClick
          pauseOnHover
        />
        <main
          className={`flex-1 min-w-0 w-full overflow-x-hidden ${
            isCustomer ? 'h-screen overflow-y-auto' : 'max-w-full'
          }`}
        >
          {sessionHydrated ? (
            <Suspense fallback={<PageSkeleton />}>
            <Routes>
              {/* Public-only routes: logged in users are redirected to / */}
              <Route
                path="/login"
                element={
                  <PublicOnlyRoute user={currentUser}>
                    <Login onAuthSuccess={handleAuthSuccess} />
                  </PublicOnlyRoute>
                }
              />
              <Route
                path="/register"
                element={
                  <PublicOnlyRoute user={currentUser}>
                    <Register />
                  </PublicOnlyRoute>
                }
              />

              {/* Protected routes: unauthenticated visitors bounced to /login */}
              <Route
                path="/"
                element={
                  <ProtectedRoute user={currentUser}>
                    {currentUser?.role === 'admin' || currentUser?.role === 'staff' ? (
                      <Dashboard />
                    ) : (
                      <Navigate to="/ib-agent" replace />
                    )}
                  </ProtectedRoute>
                }
              />
              <Route
                path="/products"
                element={
                  <ProtectedRoute user={currentUser}>
                    {currentUser?.role === 'admin' || currentUser?.role === 'staff' ? (
                      <ProductsPage />
                    ) : (
                      <Navigate to="/ib-agent" replace />
                    )}
                  </ProtectedRoute>
                }
              />
              <Route
                path="/subscriptions"
                element={
                  <ProtectedRoute user={currentUser}>
                    <div className={isCustomer ? 'pt-14 md:h-screen md:overflow-hidden flex flex-col' : ''}>
                      <SubscriptionsPage />
                    </div>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/invoices"
                element={
                  <ProtectedRoute user={currentUser}>
                    <div className={isCustomer ? 'pt-14 md:h-screen md:overflow-hidden flex flex-col' : ''}>
                      <InvoicesPage />
                    </div>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/payments"
                element={
                  <ProtectedRoute user={currentUser}>
                    {currentUser?.role === 'admin' || currentUser?.role === 'staff' ? (
                      <PaymentsPage />
                    ) : (
                      <Navigate to="/ib-agent" replace />
                    )}
                  </ProtectedRoute>
                }
              />
              <Route
                path="/ib-agent"
                element={
                  <ProtectedRoute user={currentUser}>
                    {currentUser?.role === 'customer' ? (
                      <IBAgentPage />
                    ) : (
                      <Navigate to="/" replace />
                    )}
                  </ProtectedRoute>
                }
              />
              <Route
                path="/audit"
                element={
                  <ProtectedRoute user={currentUser}>
                    {currentUser?.role === 'admin' || currentUser?.role === 'staff' ? (
                      <AuditFlagsPage />
                    ) : (
                      <Navigate to="/ib-agent" replace />
                    )}
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </Suspense>
          ) : (
            <PageSkeleton />
          )}
        </main>
        {!isCustomer && (
          <footer className="bg-[var(--surface-card)] border-t border-[var(--border-subtle)] py-3.5 px-4 text-center text-xs font-medium text-[var(--ink-muted)] transition-colors">
            IB Agents · Subscription &amp; Billing Platform · Local PostgreSQL
          </footer>
        )}
      </div>
    </BrowserRouter>
  );
}
