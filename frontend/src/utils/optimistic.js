import notify from '../services/notify';

/**
 * Optimistic UI update helper:
 * 1) Applies local state mutation immediately (0ms perceived lag).
 * 2) Runs the real API/DB request in the background.
 * 3) Silently reconciles server response on success, or rolls back + toasts on error.
 */
export async function runOptimisticUpdate({
  applyLocal,
  request,
  onCommit,
  onRollback,
  successMessage,
  errorMessage = 'Action failed — reverted to latest saved state.',
}) {
  applyLocal();
  try {
    const res = await request();
    if (res && res.success) {
      if (onCommit) onCommit(res.data);
      if (successMessage) notify.success(successMessage);
      return res;
    }
    if (onRollback) onRollback();
    notify.error(res?.error || res?.message || errorMessage);
    return res;
  } catch {
    if (onRollback) onRollback();
    notify.error(errorMessage);
    return { success: false, error: errorMessage };
  }
}
