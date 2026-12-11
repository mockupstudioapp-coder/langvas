"use client";

import { applyChanges, newId, undoEntry, type Change, type HistoryEntry, type HistorySource } from "@/contract/changes";
import type { Design } from "@/contract/design";
import { withPrintVersions, type PrintVersionInput } from "@/design-space/export/print-res";
import { addFormatPage } from "@/design-space/image-layout/formats";

export interface Selection {
  pageId: string;
  layerId: string;
}

export interface EditorState {
  design: Design;
  history: HistoryEntry[];
  /** Ids von Einträgen, die per globalem Undo zurückgenommen wurden (für Redo). */
  redoStack: string[];
  selection: Selection | null;
  editing: Selection | null;
  activePageId: string;
  dismissed: string[];
  toast: string | null;
}

export type EditorAction =
  | { type: "commit"; label: string; source?: HistorySource; changes: Change[] }
  /** Layout, das der Archetyp nach einer Textänderung nachzieht: gehört zum selben Verlaufsschritt. */
  | { type: "amend"; id: string; note: string; changes: Change[] }
  | { type: "undoEntry"; id: string }
  | { type: "undoLast" }
  | { type: "redo" }
  | { type: "select"; selection: Selection | null }
  | { type: "edit"; selection: Selection | null }
  | { type: "activatePage"; pageId: string }
  | { type: "dismiss"; key: string }
  | { type: "toast"; message: string | null }
  | { type: "reset"; design: Design }
  | { type: "load"; design: Design; history: HistoryEntry[]; dismissed?: string[] }
  /** Struktur-Änderung (z. B. neue Ebene): Verlauf bleibt, Schritt selbst ist nicht einzeln rücknehmbar. */
  | { type: "replaceDesign"; design: Design; selection?: Selection }
  /** Druckfassungen eintragen: ändert nur, was gedruckt wird, darum ohne Verlaufsschritt. */
  | { type: "printVersions"; versions: Record<string, PrintVersionInput> }
  /** Abgeleitetes Format (z. B. Story) als neue Seite anhängen und öffnen. */
  | { type: "addFormat"; derived: Design; format: Design["pages"][number]["format"] };

export function initialState(design: Design, history: HistoryEntry[] = [], dismissed: string[] = []): EditorState {
  return {
    design,
    history,
    redoStack: [],
    selection: null,
    editing: null,
    activePageId: design.pages[0].id,
    dismissed,
    toast: null,
  };
}

export function reducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case "commit": {
      const changes = action.changes.filter((c) => JSON.stringify(c.before) !== JSON.stringify(c.after));
      if (!changes.length) return state;
      const entry: HistoryEntry = {
        id: newId("h"),
        label: action.label,
        source: action.source ?? "user",
        at: Date.now(),
        changes,
        undone: false,
      };
      return { ...state, design: applyChanges(state.design, changes), history: [...state.history, entry], redoStack: [] };
    }
    case "amend": {
      const last = state.history[state.history.length - 1];
      if (!last || last.id !== action.id || last.undone) return state;
      const changes = action.changes.filter((c) => JSON.stringify(c.before) !== JSON.stringify(c.after));
      if (!changes.length) return state;
      const entry: HistoryEntry = { ...last, label: `${last.label} · ${action.note}`, changes: [...last.changes, ...changes] };
      return { ...state, design: applyChanges(state.design, changes), history: [...state.history.slice(0, -1), entry] };
    }
    case "undoEntry": {
      const r = undoEntry(state.design, state.history, action.id);
      return {
        ...state,
        design: r.design,
        history: r.history,
        toast: r.skipped.length ? "Teilweise rückgängig: spätere Änderungen an denselben Feldern bleiben." : null,
      };
    }
    case "undoLast": {
      const last = [...state.history].reverse().find((h) => !h.undone);
      if (!last) return state;
      const r = undoEntry(state.design, state.history, last.id);
      return { ...state, design: r.design, history: r.history, redoStack: [...state.redoStack, last.id] };
    }
    case "redo": {
      const id = state.redoStack[state.redoStack.length - 1];
      if (!id) return state;
      const entry = state.history.find((h) => h.id === id)!;
      return {
        ...state,
        design: applyChanges(state.design, entry.changes),
        history: state.history.map((h) => (h.id === id ? { ...h, undone: false } : h)),
        redoStack: state.redoStack.slice(0, -1),
      };
    }
    case "select":
      return {
        ...state,
        selection: action.selection,
        editing: null,
        activePageId: action.selection?.pageId ?? state.activePageId,
      };
    case "edit":
      return { ...state, editing: action.selection, selection: action.selection ?? state.selection };
    case "activatePage":
      return { ...state, activePageId: action.pageId };
    case "dismiss":
      return { ...state, dismissed: [...state.dismissed, action.key] };
    case "toast":
      return { ...state, toast: action.message };
    case "reset":
      return initialState(action.design);
    case "load":
      return initialState(action.design, action.history, action.dismissed);
    case "replaceDesign":
      return { ...state, design: action.design, selection: action.selection ?? state.selection, redoStack: [] };
    case "printVersions":
      return { ...state, design: withPrintVersions(state.design, action.versions) };
    case "addFormat": {
      const { design, pageId } = addFormatPage(state.design, action.derived, action.format);
      return { ...state, design, activePageId: pageId, selection: null, editing: null, redoStack: [] };
    }
  }
}
