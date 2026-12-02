import exported from '../../../data/project-data.json';
import { projectResponse, type Project } from './project';

export const PROJECT_STORAGE_KEY = 'simple-daw-piano-roll:project:v1';

// Keep the exported project as the initial value, never overwrite it.
// A malformed stored value is an error, not permission to reset user data.
export const api = {
  async getProject(_args: Record<string, never>) {
    const raw = localStorage.getItem(PROJECT_STORAGE_KEY);
    return projectResponse.parse(raw === null
      ? { project: exported.project, updatedAt: exported.projectUpdatedAt }
      : JSON.parse(raw));
  },
  async saveProject({ project }: { project: Project }) {
    const updatedAt = new Date().toISOString();
    const value = projectResponse.parse({ project, updatedAt });
    // Atomic replacement: if serialization/storage fails, last saved value stays intact.
    localStorage.setItem(PROJECT_STORAGE_KEY, JSON.stringify(value));
    return { ok: true as const, updatedAt };
  },
};

export function readStoredRaw(): string | null {
  try { return localStorage.getItem(PROJECT_STORAGE_KEY); } catch { return null; }
}
export function downloadProjectBackup(raw: string) {
  const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = "pianoroll-backup.json"; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
