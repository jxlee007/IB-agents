/**
 * Centralized API client service.
 * Handles pure in-memory JWT access token storage, httpOnly cookie session hydration,
 * standardized response envelope unwrapping, and 3-layer validation error formatting.
 * 
 * ZERO tokens or user objects stored in localStorage or sessionStorage.
 */
import notify from './notify';

const BASE_URL = '';

// Pure runtime in-memory state — completely purged on browser tab close/hard navigation
let inMemoryAccessToken = null;
let currentUser = null;
let refreshInFlight = null;

const NO_REFRESH_ENDPOINTS = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/refresh',
  '/api/auth/logout',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
]);

async function silentRefreshToken() {
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      credentials: 'include',
    })
      .then(async (res) => {
        const result = await res.json().catch(() => null);
        const token = result?.data?.access_token;
        const user = result?.data?.user;
        if (res.ok && token) {
          setAuthToken(token, user);
          return token;
        }
        clearAuth();
        return null;
      })
      .catch(() => null)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

export function setAuthToken(token, user = null) {
  inMemoryAccessToken = token;
  if (user) {
    currentUser = user;
  }
}

export function getAuthToken() {
  return inMemoryAccessToken;
}

export function getCurrentUser() {
  return currentUser;
}

export function clearAuth() {
  inMemoryAccessToken = null;
  currentUser = null;
}

/**
 * Standard HTTP request wrapper with credentials, Bearer auth injection,
 * and automatic single-flight silent 401 -> /api/auth/refresh -> retry.
 */
export async function apiRequest(endpoint, options = {}) {
  const { _isRetry = false, ...fetchOptions } = options;
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    ...fetchOptions.headers,
  };

  if (inMemoryAccessToken) {
    headers['Authorization'] = `Bearer ${inMemoryAccessToken}`;
  }

  const config = {
    ...fetchOptions,
    headers,
    credentials: 'include', // Automatically passes httpOnly cookies across requests
  };

  try {
    const response = await fetch(`${BASE_URL}${endpoint}`, config);

    // Silent refresh & single retry on 401 (skip auth endpoints & already-retried requests)
    if (
      response.status === 401 &&
      !_isRetry &&
      !NO_REFRESH_ENDPOINTS.has(endpoint.split('?')[0])
    ) {
      const freshToken = await silentRefreshToken();
      if (freshToken) {
        return await apiRequest(endpoint, { ...fetchOptions, _isRetry: true });
      }
    }

    const result = await response.json().catch(() => null);

    if (!response.ok) {
      const errorMessage =
        result?.message ||
        result?.detail ||
        result?.error ||
        `Request failed with status ${response.status}`;
      return {
        success: false,
        data: null,
        error: errorMessage,
        message: errorMessage,
        status: response.status,
      };
    }

    return {
      success: result?.success ?? true,
      data: result?.data ?? result,
      error: result?.error ?? null,
      message: result?.message ?? null,
      status: response.status,
    };
  } catch (err) {
    notify.error('Network error. Please try again.');
    return {
      success: false,
      data: null,
      error: 'Network connection failed. Please ensure the backend server is running locally.',
      message: 'Network error. Please try again.',
      status: 0,
    };
  }
}

// ── Health ──────────────────────────────────────────────────────────────────
export async function getHealthStatus() {
  return await apiRequest('/api/health');
}

// ── Auth & Session Hydration ────────────────────────────────────────────────
export async function loginUser(email, password) {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  if (res.success && res.data?.access_token) {
    setAuthToken(res.data.access_token, res.data.user);
  }
  return res;
}

export async function registerUser(payload) {
  return await apiRequest('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/**
 * Hydrates in-memory access token on page reload via httpOnly refresh cookie.
 * Does not read or write to Web Storage.
 */
export async function restoreSession() {
  const res = await apiRequest('/api/auth/refresh', {
    method: 'POST',
  });
  if (res.success && res.data?.access_token) {
    setAuthToken(res.data.access_token, res.data.user);
    return res.data.user;
  }
  clearAuth();
  return null;
}

export async function logoutUser() {
  await apiRequest('/api/auth/logout', { method: 'POST' });
  clearAuth();
}

// ── Dashboard (Read-Only Aggregate View) ────────────────────────────────────
export async function getDashboardSummary() {
  return await apiRequest('/api/dashboard/summary');
}

// ── Products & Plans ────────────────────────────────────────────────────────
export async function getProducts() {
  return await apiRequest('/api/products');
}

export async function createProduct(payload) {
  return await apiRequest('/api/products', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getPlans() {
  return await apiRequest('/api/plans');
}

export async function createPlan(payload) {
  return await apiRequest('/api/plans', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// ── Subscriptions ───────────────────────────────────────────────────────────
export async function getSubscriptions(status = '') {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  return await apiRequest(`/api/subscriptions${query}`);
}

export async function createSubscription(payload) {
  return await apiRequest('/api/subscriptions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateSubscriptionStatus(id, newStatus) {
  return await apiRequest(`/api/subscriptions/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: newStatus }),
  });
}

// ── Invoices ────────────────────────────────────────────────────────────────
export async function getInvoices(overdueOnly = false, status = '') {
  const params = new URLSearchParams();
  if (overdueOnly) params.append('overdue_only', 'true');
  if (status) params.append('status', status);
  const query = params.toString() ? `?${params.toString()}` : '';
  return await apiRequest(`/api/invoices${query}`);
}

export async function generateInvoice(payload) {
  return await apiRequest('/api/invoices', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateInvoiceStatus(id, newStatus) {
  return await apiRequest(`/api/invoices/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: newStatus }),
  });
}

export async function payInvoice(id) {
  return await apiRequest(`/api/invoices/${id}/pay`, {
    method: 'POST',
  });
}

export async function cancelMySubscription(id) {
  return await apiRequest(`/api/subscriptions/${id}/cancel`, {
    method: 'POST',
  });
}

export async function downloadInvoicePdf(id, region = '', isPaid = false) {
  const query = region ? `?region=${encodeURIComponent(region)}` : '';
  const url = `${BASE_URL}/api/invoices/${id}/pdf${query}`;

  const fetchWithToken = (tok) => {
    const headers = {};
    if (tok) headers['Authorization'] = `Bearer ${tok}`;
    return fetch(url, { headers, credentials: 'include' });
  };

  let token = getAuthToken();
  if (!token) {
    token = await silentRefreshToken();
  }
  let response = await fetchWithToken(token);
  if (response.status === 401) {
    const newToken = await silentRefreshToken();
    if (newToken) {
      response = await fetchWithToken(newToken);
    }
  }
  if (!response.ok) {
    throw new Error(`Could not download PDF (${response.status}).`);
  }
  const blob = await response.blob();
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = `${isPaid ? 'receipt' : 'invoice'}-${id}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(blobUrl);
}

// ── Payments ────────────────────────────────────────────────────────────────
export async function getPayments() {
  return await apiRequest('/api/payments');
}

export async function createPayment(payload) {
  return await apiRequest('/api/payments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getOutstandingInvoices() {
  return await apiRequest('/api/payments/outstanding');
}

// ── Password Reset ──────────────────────────────────────────────────────────
export async function requestPasswordReset(email) {
  return await apiRequest('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function completePasswordReset(token, new_password) {
  return await apiRequest('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, new_password }),
  });
}

// ── Discounts ───────────────────────────────────────────────────────────────
export async function getDiscounts() {
  return await apiRequest('/api/discounts');
}

export async function createDiscount(payload) {
  return await apiRequest('/api/discounts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteDiscount(id) {
  return await apiRequest(`/api/discounts/${id}`, {
    method: 'DELETE',
  });
}

// ── Variants ────────────────────────────────────────────────────────────────
export async function getProductVariants(productId) {
  return await apiRequest(`/api/products/${productId}/variants`);
}

export async function createProductVariant(productId, payload) {
  return await apiRequest('/api/products/variants', {
    method: 'POST',
    body: JSON.stringify({ ...payload, product_id: productId }),
  });
}

// ── Quotation Templates ─────────────────────────────────────────────────────
export async function getQuotationTemplates() {
  return await apiRequest('/api/quotation-templates');
}

export async function createQuotationTemplate(payload) {
  return await apiRequest('/api/quotation-templates', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function instantiateQuotationTemplate(templateId) {
  return await apiRequest(`/api/quotation-templates/${templateId}/instantiate`, {
    method: 'POST',
  });
}

// ── IB Agent (Selling Agent) ────────────────────────────────────────────────
export async function getAgentSessions() {
  return await apiRequest('/api/agent/sessions');
}

export async function createAgentSession(payload = {}) {
  return await apiRequest('/api/agent/sessions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getAgentMessages(sessionId) {
  return await apiRequest(`/api/agent/sessions/${sessionId}/messages`);
}

export async function sendAgentMessage(message, sessionId = null) {
  return await apiRequest('/api/agent/chat', {
    method: 'POST',
    body: JSON.stringify({ message, session_id: sessionId }),
  });
}

// ── Audit Agent (Maker-Checker, admin/staff) ────────────────────────────────
export async function getAuditFlags(status = '') {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  return await apiRequest(`/api/audit/flags${query}`);
}

export async function runAuditScan() {
  return await apiRequest('/api/audit/run', {
    method: 'POST',
  });
}

export async function updateAuditFlag(id, status, reason = '') {
  return await apiRequest(`/api/audit/flags/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status, reason: reason || undefined }),
  });
}

export async function getMyAuditFlags() {
  return await apiRequest('/api/audit/my-flags');
}

// ── Admin-Only Read-Only DB Viewer ──────────────────────────────────────────
export async function getDbTables() {
  return await apiRequest('/api/audit/db/tables');
}

export async function getDbTableRows(tableName, limit = 50, offset = 0) {
  return await apiRequest(
    `/api/audit/db/tables/${encodeURIComponent(tableName)}?limit=${limit}&offset=${offset}`
  );
}
