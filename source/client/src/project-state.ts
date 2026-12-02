import { useEffect, useRef, useState } from "react";
import { legacyGeometry, type Project } from "./project";
import { PROJECT_STORAGE_KEY, readProject, writeProject, downloadProjectBackup } from "./api";

type Kind = "gesture" | "text" | "bpm" | "bpm-slider";
type Edit = { kind: Kind; before: Project };
type Update = Project | ((p: Project) => Project);
const empty = (): Project => ({ bpm: 120, notes: [], strokes: [], texts: [] });
const read = () => {
  try { const next = readProject(); return { ...next, legacy: legacyGeometry(next.project), error: false }; }
  catch { return { project: empty(), updatedAt: null, raw: null, legacy: new Map<string,string>(), error: true }; }
};
const same = (a: Project,b: Project) => a === b ||
  (a.bpm === b.bpm && a.notes === b.notes && a.strokes === b.strokes && a.texts === b.texts);
export function useProjectState() {
  const [initial] = useState(read);
  const [project, render] = useState(initial.project);
  const [loadError, setLoadError] = useState(initial.error);
  const [saveState, setSaveState] = useState(initial.updatedAt ? "読み込み完了" : "新規プロジェクト");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [histState, setHistState] = useState({canUndo:false,canRedo:false});
  const projectRef = useRef(project);
  const committedRef = useRef(project);
  const savedRef = useRef(project);
  const rawRef = useRef(initial.raw);
  const legacyRef = useRef(initial.legacy);
  const loaded = useRef(!initial.error);
  const active = useRef<Edit | null>(null);
  const history = useRef<{past:Project[];future:Project[]}>({past:[],future:[]});

  const publish = (p: Project) => { projectRef.current = p; render(p); };
  const sync = () => setHistState({canUndo:history.current.past.length>0,canRedo:history.current.future.length>0});
  const save = (p: Project) => {
    if (!loaded.current || p === savedRef.current) return;
    try {
      rawRef.current = writeProject(p, rawRef.current, legacyRef.current);
      savedRef.current = p;
      setSaveState("端末内に保存済み");
      setSaveError(null);
    } catch (e) {
      setSaveState("保存に失敗しました");
      setSaveError(e instanceof Error ? e.message : "保存領域を確認してください。");
    }
  };
  const record = (before: Project, after: Project) => {
    if (same(before,after)) { publish(before); return; }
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
    publish(next);
    if (!active.current) record(before,next);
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
    committedRef.current=next.project; savedRef.current=next.project;
    history.current={past:[],future:[]}; publish(next.project); sync();
    setLoadError(false); setSaveError(null); setSaveState("読み込み完了");
  };
  useEffect(() => {
    const onHide = () => {
      const edit=active.current;
      if (edit && edit.kind!=="gesture" && edit.kind!=="bpm-slider") finishEdit(edit.kind,true);
      // Unfinished pointer edits and clean/stale tabs never write on close.
    };
    const onStorage = (e: StorageEvent) => {
      if ((e.key===PROJECT_STORAGE_KEY || e.key===null) && readProjectRaw()!==rawRef.current && loaded.current) {
        setSaveError("別のタブで保存データが変更されました。必要なら現在の編集をバックアップし、再読み込みしてください。");
        setSaveState("別タブで更新あり");
      }
    };
    const readProjectRaw=()=>{try{return localStorage.getItem(PROJECT_STORAGE_KEY);}catch{return null;}};
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (committedRef.current !== savedRef.current) { e.preventDefault(); e.returnValue=""; }
    };
    window.addEventListener("pagehide",onHide);
    window.addEventListener("storage",onStorage);
    window.addEventListener("beforeunload",beforeUnload);
    return ()=>{window.removeEventListener("pagehide",onHide);window.removeEventListener("storage",onStorage);window.removeEventListener("beforeunload",beforeUnload);};
  }, []);
  return { project, projectRef, setProject, beginEdit, finishEdit, undoProject, redoProject, histState, loadError, reload,
    saveState, saveError, retrySave:()=>save(committedRef.current),
    backup:()=>downloadProjectBackup(JSON.stringify({project:projectRef.current,updatedAt:new Date().toISOString()})) };
}
