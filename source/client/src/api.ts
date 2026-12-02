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
export function writeProject(project: Project, expectedRaw: string | null, legacy: ReadonlyMap<string,string>): string {
  // Optimistic guard against stale tabs; never overwrite an observed newer value.
  // localStorage itself does not implement an atomic compare-and-set.
  if (localStorage.getItem(PROJECT_STORAGE_KEY) !== expectedRaw)
    throw new Error("別のタブで保存データが変更されました。再読み込み前に現在の編集をバックアップできます。");
  const raw = JSON.stringify({ project: validateForSave(project, legacy), updatedAt: new Date().toISOString() });
  localStorage.setItem(PROJECT_STORAGE_KEY, raw);
  if (localStorage.getItem(PROJECT_STORAGE_KEY) !== raw)
    throw new Error("保存の競合が発生しました。現在の編集をバックアップしてください。");
  return raw;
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
