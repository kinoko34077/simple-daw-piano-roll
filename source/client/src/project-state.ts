import { useEffect, useRef, useState } from "react";
import { legacyGeometry, storedProjectResponse, validateForSave, type Project } from "./project";
import { PROJECT_STORAGE_KEY, readProject, downloadProjectBackup,
  canLockProject, withProjectWriteLock, encodeProject, newRecoveryKey, stagePending,
  clearPending, readOwnPending, listPending, isRecoveryKey, pendingStillExists, type PendingSave } from "./api";

type Kind = "gesture" | "text" | "bpm" | "bpm-slider";
type Edit = { kind: Kind; before: Project };
type Update = Project | ((p: Project) => Project);
const empty = (): Project => ({ bpm: 120, notes: [], strokes: [], texts: [] });
const read = () => {
  try {
    const next = readProject();
    const legacy = legacyGeometry(next.project);
    const pending = readOwnPending();
    // Restore automatically only a same-tab pending edit based on exactly
    // the canonical version still present. Never replay a divergent draft.
    if (pending && pending.raw !== next.raw && pending.base === next.raw) {
      try {
        const p = storedProjectResponse.parse(JSON.parse(pending.raw)).project;
        return { ...next, project: validateForSave(p, legacy), saved: next.project, pending, legacy, error: false };
      } catch { /* keep invalid/conflicting drafts separate */ }
    }
    return { ...next, saved: next.project, pending: null, legacy, error: false };
  } catch {
    const project = empty();
    return { project, saved: project, pending: null, updatedAt: null, raw: null, legacy: new Map<string,string>(), error: true };
  }
};
const readProjectRaw=()=>{try{return localStorage.getItem(PROJECT_STORAGE_KEY);}catch{return undefined;}};
const same = (a: Project,b: Project) => a === b ||
  (a.bpm === b.bpm && a.notes === b.notes && a.strokes === b.strokes && a.texts === b.texts);
// At the transaction boundary, a move out and back or an unchanged
// input is not an edit. Stored strokes are immutable; their points
// are shared until a stroke is replaced.
const sameItems = <T extends object>(a: T[], b: T[]) => a === b ||
  (a.length === b.length && a.every((item,i) => {
    const other = b[i];
    return item === other || (other !== undefined &&
      (Object.keys(item) as (keyof T)[]).every(k => item[k] === other[k]));
  }));
const sameContent = (a: Project, b: Project) => same(a,b) ||
  (a.bpm === b.bpm && sameItems(a.notes,b.notes) && sameItems(a.texts,b.texts) && sameItems(a.strokes,b.strokes));
export function useProjectState() {
  const [initial] = useState(read);
  const [project, render] = useState(initial.project);
  const [loadError, setLoadError] = useState(initial.error);
  const [saveState, setSaveState] = useState(initial.updatedAt ? "読み込み完了" : "新規プロジェクト");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [histState, setHistState] = useState({canUndo:false,canRedo:false});
  const projectRef = useRef(project);
  const committedRef = useRef(project);
  const savedRef = useRef(initial.saved);
  const rawRef = useRef(initial.raw);
  const legacyRef = useRef(initial.legacy);
  const loaded = useRef(!initial.error);
  const staged = useRef<PendingSave | null>(null);
  const recovered = useRef<PendingSave | null>(initial.pending);
  const saving = useRef(false);
  const prepared = useRef<{ project: Project; raw: string } | null>(null);
  const [recoveries, setRecoveries] = useState(listPending);
  const refreshRecoveries = () => setRecoveries(listPending().filter(d => d.key !== staged.current?.key && d.key !== recovered.current?.key));
  const atomicSave = canLockProject();
  const active = useRef<Edit | null>(null);
  const history = useRef<{past:Project[];future:Project[]}>({past:[],future:[]});

  const publish = (p: Project) => { projectRef.current = p; render(p); };
  const sync = () => setHistState({canUndo:history.current.past.length>0,canRedo:history.current.future.length>0});
  const save = (p: Project) => {
    if (!loaded.current) return;
    const fail = (e: unknown) => {
      setSaveState("保存に失敗しました");
      setSaveError(e instanceof Error ? e.message : "保存領域を確認してください。");
      refreshRecoveries();
    };
    if (p === savedRef.current) {
      // Undo back to the actually persisted state cancels a queued draft.
      clearPending(staged.current); staged.current = null; prepared.current = null;
      // An explicitly selected recovery is not deleted on cancellation.
      recovered.current = null;
      refreshRecoveries();
      if (!saving.current && readProjectRaw() === rawRef.current) {
        setSaveState("端末内に保存済み"); setSaveError(null);
      }
      return;
    }
    try {
      const raw = encodeProject(p, legacyRef.current);
      prepared.current = { project: p, raw };
      if (atomicSave) {
        // A lock request is asynchronous, so stage the committed edit before
        // yielding. A quota failure here must not block a viable normal save.
        try {
          const previous = staged.current;
          staged.current = stagePending(newRecoveryKey(), rawRef.current, raw);
          clearPending(previous);
        }
        catch { setSaveError("保存待ちデータの退避に失敗しました。完了まで画面を閉じないでください。"); }
      }
    } catch (e) { prepared.current = null; fail(e); return; }
    if (saving.current) return;
    saving.current = true;
    setSaveState("保存中");
    const commit = (writeProject: (raw: string, expectedRaw: string | null) => string) => {
      try {
        // Coalesce edits made while waiting for the same lock. Use the
        // current committed state, never a stale closure or pointer draft.
        const latest = committedRef.current;
        if (latest === savedRef.current) {
          if (readProjectRaw() === rawRef.current) {
            setSaveState("端末内に保存済み"); setSaveError(null);
          }
          return;
        }
        const ready = prepared.current;
        if (!ready || ready.project !== latest) throw new Error("保存待ちデータを再確認してください。");
        rawRef.current = writeProject(ready.raw, rawRef.current);
        savedRef.current = latest;
        prepared.current = null;
        clearPending(staged.current); staged.current = null;
        clearPending(recovered.current); recovered.current = null;
        setSaveState("端末内に保存済み");
        setSaveError(null);
      } catch (e) { fail(e); }
      finally { saving.current = false; refreshRecoveries(); }
    };
    try {
      const result = withProjectWriteLock(commit);
      if (result) void result.catch(e => { saving.current = false; fail(e); });
    } catch (e) { saving.current = false; fail(e); }
  };
  const record = (before: Project, after: Project) => {
    if (sameContent(before,after)) {
      if (projectRef.current !== before) publish(before);
      return;
    }
    if (projectRef.current !== after) publish(after);
    history.current.past.push(before);
    if (history.current.past.length > 100) history.current.past.shift();
    history.current.future = [];
    committedRef.current = after;
    sync(); save(after);
  };
  const finishEdit = (kind: Kind, commit = true) => {
    const edit = active.current;
    if (!edit || edit.kind !== kind) return;
    active.current = null;
    if (commit) record(edit.before, projectRef.current);
    else publish(edit.before);
  };
  const beginEdit = (kind: Kind) => {
    const previous = active.current;
    if (previous?.kind === kind) return;
    if (previous) finishEdit(previous.kind, previous.kind !== "gesture");
    active.current = {kind,before:projectRef.current};
  };
  const setProject = (update: Update) => {
    if (!loaded.current) return;
    const before=projectRef.current, next=typeof update==="function" ? update(before) : update;
    if (same(before,next)) return;
    if (active.current) publish(next);
    else record(before,next);
  };
  const settle = () => {
    const edit=active.current;
    if (edit) finishEdit(edit.kind,edit.kind!=="gesture");
  };
  const undoProject = () => {
    settle();
    const prev=history.current.past.pop();
    if (!prev) { sync(); return null; }
    history.current.future.push(committedRef.current);
    committedRef.current=prev; publish(prev); sync(); save(prev); return prev;
  };
  const redoProject = () => {
    settle();
    const next=history.current.future.pop();
    if (!next) { sync(); return null; }
    history.current.past.push(committedRef.current);
    committedRef.current=next; publish(next); sync(); save(next); return next;
  };
  const reload = () => {
    const next=read();
    if (next.error) { setLoadError(true); return; }
    active.current=null; loaded.current=true; rawRef.current=next.raw; legacyRef.current=next.legacy;
    committedRef.current=next.project; savedRef.current=next.saved;
    recovered.current=next.pending;
    history.current={past:[],future:[]}; publish(next.project); sync();
    setLoadError(false); setSaveError(null); setSaveState("読み込み完了");
    if (next.pending) save(next.project);
    refreshRecoveries();
  };
  const canRestore = (d: PendingSave) => loaded.current && !active.current && !saving.current &&
    committedRef.current === savedRef.current && d.base === rawRef.current &&
    d.base === readProjectRaw();
  const restorePending = (d: PendingSave) => {
    if (!canRestore(d) || !pendingStillExists(d)) { refreshRecoveries(); return; }
    try {
      const p = storedProjectResponse.parse(JSON.parse(d.raw)).project;
      const restored = validateForSave(p, legacyRef.current);
      // Recovery is an explicit, undoable edit; the original draft survives
      // until the canonical save actually succeeds.
      recovered.current = d;
      setProject(restored);
    } catch (e) { setSaveError(e instanceof Error ? e.message : "退避データを復元できません。"); }
  };
  useEffect(() => {
    if (initial.pending) save(committedRef.current);
    const onHide = () => {
      const edit=active.current;
      if (edit && edit.kind!=="gesture" && edit.kind!=="bpm-slider") finishEdit(edit.kind,true);
      // Unfinished pointer edits and clean/stale tabs never write on close.
    };
    const onStorage = (e: StorageEvent) => {
      if (isRecoveryKey(e.key) || e.key===PROJECT_STORAGE_KEY) refreshRecoveries();
      if ((e.key===PROJECT_STORAGE_KEY || e.key===null) && readProjectRaw()!==rawRef.current && loaded.current) {
        setSaveError("別のタブで保存データが変更されました。必要なら現在の編集をバックアップし、再読み込みしてください。");
        setSaveState("別タブで更新あり");
      }
    };
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (committedRef.current !== savedRef.current) { e.preventDefault(); e.returnValue=""; }
    };
    window.addEventListener("pagehide",onHide);
    window.addEventListener("storage",onStorage);
    window.addEventListener("beforeunload",beforeUnload);
    return ()=>{window.removeEventListener("pagehide",onHide);window.removeEventListener("storage",onStorage);window.removeEventListener("beforeunload",beforeUnload);};
  }, []);
  return { project, projectRef, setProject, beginEdit, finishEdit, undoProject, redoProject, histState, loadError, reload,
    saveState, saveError, atomicSave, recoveries, canRestore, restorePending, retrySave:()=>save(committedRef.current),
    backup:()=>downloadProjectBackup(JSON.stringify({project:projectRef.current,updatedAt:new Date().toISOString()})) };
}
