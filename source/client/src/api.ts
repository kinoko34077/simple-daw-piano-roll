import exported from '../../../data/project-data.json';
import { projectResponse, storedProjectResponse, validateForSave, type Project } from './project';

export const PROJECT_STORAGE_KEY = 'simple-daw-piano-roll:project:v1';
export function readProject() {
  const raw = localStorage.getItem(PROJECT_STORAGE_KEY);
  const { project, updatedAt } = raw === null
    ? projectResponse.parse({ project: exported.project, updatedAt: exported.projectUpdatedAt })
    : storedProjectResponse.parse(JSON.parse(raw));
  return { project, updatedAt, raw };
}
// Browser-native exclusion, scoped to this project's canonical storage key.
// An unavailable API preserves the older synchronous save path. Rejection of
// an available API is NOT a reason to bypass the lock.
export const PROJECT_WRITE_LOCK = PROJECT_STORAGE_KEY + ":write";
const RECOVERY_PREFIX = PROJECT_STORAGE_KEY + ":pending:";
const RECOVERY_POINTER = PROJECT_STORAGE_KEY + ":pending-current";
export type PendingSave = { key: string; encoded: string; base: string | null; raw: string };
export const canLockProject = () => typeof navigator.locks?.request === "function";
export function withProjectWriteLock(write: (commit: typeof writeProject) => void): Promise<void> | void {
  const run = () => write(writeProject);
  if (canLockProject()) return navigator.locks.request(PROJECT_WRITE_LOCK, run);
  run();
}
export function encodeProject(project: Project, legacy: ReadonlyMap<string,string>): string {
  return JSON.stringify({ project: validateForSave(project, legacy), updatedAt: new Date().toISOString() });
}
// Caller owns the write lock when supported. Compare and write are synchronous
// inside it; no await or event-loop yield between the two.
function writeProject(raw: string, expectedRaw: string | null): string {
  if (localStorage.getItem(PROJECT_STORAGE_KEY) !== expectedRaw)
    throw new Error("別のタブで保存データが変更されました。再読み込み前に現在の編集をバックアップできます。");
  // A crash after a completed canonical write can leave an identical
  // journal behind. Before superseding that canonical value, remove only
  // exact duplicates; divergent and still-pending values remain intact.
  if (expectedRaw !== null) {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key?.startsWith(RECOVERY_PREFIX)) continue;
      const encoded = localStorage.getItem(key);
      if (encoded === null) continue;
      try {
        const p = JSON.parse(encoded);
        if (p.raw === expectedRaw) clearPending({ key, encoded, base: p.base, raw: p.raw });
      } catch { /* preserve unrecognized data */ }
    }
  }
  localStorage.setItem(PROJECT_STORAGE_KEY, raw);
  if (localStorage.getItem(PROJECT_STORAGE_KEY) !== raw)
    throw new Error("保存の競合が発生しました。現在の編集をバックアップしてください。");
  return raw;
}
export function newRecoveryKey(): string {
  return RECOVERY_PREFIX + (typeof crypto.randomUUID === "function" ? crypto.randomUUID() :
    Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
}
function decodePending(key: string, encoded: string): PendingSave | null {
  if (!key.startsWith(RECOVERY_PREFIX)) return null;
  try {
    const p = JSON.parse(encoded);
    if ((p.base !== null && typeof p.base !== "string") || typeof p.raw !== "string") return null;
    storedProjectResponse.parse(JSON.parse(p.raw));
    return { key, encoded, base: p.base, raw: p.raw };
  } catch { return null; }
}
export function stagePending(key: string, base: string | null, raw: string): PendingSave {
  const encoded = JSON.stringify({ base, raw });
  localStorage.setItem(key, encoded);
  // Pointer is only a hint for same-tab reload; the durable copy is local.
  try { sessionStorage.setItem(RECOVERY_POINTER, key); } catch { /* recovery remains in the menu */ }
  return { key, encoded, base, raw };
}
export function clearPending(p: PendingSave | null) {
  if (!p) return;
  try {
    if (localStorage.getItem(p.key) === p.encoded) localStorage.removeItem(p.key);
    if (sessionStorage.getItem(RECOVERY_POINTER) === p.key) sessionStorage.removeItem(RECOVERY_POINTER);
  } catch { /* an already committed copy can be safely ignored on next read */ }
}
export function readOwnPending(): PendingSave | null {
  try {
    // A new tab can inherit sessionStorage from an opener. Do not replay
    // the opener's draft just because that new tab was created.
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav && nav.type !== "reload" && nav.type !== "back_forward") {
      sessionStorage.removeItem(RECOVERY_POINTER);
      return null;
    }
    const key = sessionStorage.getItem(RECOVERY_POINTER);
    if (!key) return null;
    const raw = localStorage.getItem(key);
    return raw === null ? null : decodePending(key, raw);
  } catch { return null; }
}
export function listPending(): PendingSave[] {
  try {
    const current = localStorage.getItem(PROJECT_STORAGE_KEY);
    const pending: PendingSave[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(RECOVERY_PREFIX)) continue;
      const encoded = localStorage.getItem(key);
      const draft = encoded === null ? null : decodePending(key, encoded);
      if (draft && draft.raw !== current) pending.push(draft);
    }
    return pending;
  } catch { return []; }
}
export function pendingStillExists(p: PendingSave): boolean {
  try { return localStorage.getItem(p.key) === p.encoded; } catch { return false; }
}
export function isRecoveryKey(key: string | null): boolean {
  return key === null || key.startsWith(RECOVERY_PREFIX);
}

export function readStoredRaw(): string | null {
  try { return localStorage.getItem(PROJECT_STORAGE_KEY); } catch { return null; }
}
export function downloadProjectBackup(raw: string) {
  const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = "pianoroll-backup.json"; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
