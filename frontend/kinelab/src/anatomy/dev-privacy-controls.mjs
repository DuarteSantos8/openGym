import { readCaptureIdentity, sameCapture } from './anatomy-session-store.mjs';

const result = status => ({ status });

/**
 * Capture-scoped visual consent ledger for the unwired development authority.
 * Lookups never return a foreign capture's identifiers.
 */
export function createDevPrivacyControls() {
  const byReceipt = new WeakMap();
  const byBase = new Map();
  const byCap = new Map();

  function remember(receipt, capture, visualConsent) {
    try {
      if (!receipt || !capture) return;
      const record = { baseId: capture.baseId, captureId: capture.captureId,
        visualConsent: visualConsent === true, erased: false };
      byReceipt.set(receipt, record);
      byBase.set(record.baseId, record);
      byCap.set(record.captureId, record);
    } catch { /* fail closed; callers treat absence as unbound */ }
  }

  function lookup(receipt) {
    try {
      if (receipt && byReceipt.has(receipt)) return { status: 'owned', record: byReceipt.get(receipt) };
      const identity = readCaptureIdentity(receipt);
      if (!identity) return { status: 'unbound' };
      const atBase = byBase.get(identity.baseId);
      const atCap = byCap.get(identity.captureId);
      if (atBase && atCap && sameCapture(atBase, identity) && sameCapture(atCap, identity)) {
        return { status: 'owned', record: atBase };
      }
      if (atBase || atCap) return { status: 'mismatch' };
      return { status: 'missing' };
    } catch {
      return { status: 'unavailable' };
    }
  }

  function status(receipt) {
    const found = lookup(receipt);
    if (found.status !== 'owned') return result(found.status);
    return { status: 'loaded', baseId: found.record.baseId, captureId: found.record.captureId,
      visualConsent: found.record.visualConsent === true };
  }

  function setConsent(receipt, visualConsent) {
    const found = lookup(receipt);
    if (found.status !== 'owned') return found.status;
    found.record.visualConsent = visualConsent === true;
    return 'ok';
  }

  function markErased(receipt) {
    const found = lookup(receipt);
    if (found.status !== 'owned') return found.status;
    found.record.visualConsent = false;
    found.record.erased = true;
    return 'ok';
  }

  return Object.freeze({ remember, lookup, status, setConsent, markErased });
}
