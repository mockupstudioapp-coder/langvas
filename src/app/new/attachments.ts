"use client";

import { useState } from "react";
import { MAX_REFS, type RefImage } from "@/design-space/image-layout/probe-shared";
import type { BriefingDocument } from "@/design-space/briefing/sources";

/**
 * Anhänge im Eingabefeld, wie im Chat: Bilder und Links werden zu Referenzen
 * (bis zu zehn), Word, PDF oder Text wird als Briefing-Dokument gelesen.
 */

export type Attachment = { key: string; status: "loading" | "ready" | "error"; label: string; ref?: RefImage; error?: string; preview?: string };
export type AttachedDocument = BriefingDocument & { chars: number };

const DOC_RE = /\.(docx|pdf|txt|md)$/i;

export const isLink = (t: string) => /^https?:\/\/\S+$/i.test(t.trim());
export const isDocFile = (f: File) => DOC_RE.test(f.name);

/** Bild im Browser verkleinern (lange Seite 1600 px, JPEG), damit der Upload klein bleibt. */
export async function shrinkFile(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.88);
}

export function useAttachments() {
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [doc, setDoc] = useState<AttachedDocument | null>(null);
  const [docState, setDocState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [error, setError] = useState<string | null>(null);

  const slotsLeft = MAX_REFS - attachments.length;

  async function attach(kind: "file" | "link", item: File | string) {
    if (attachments.length >= MAX_REFS) return setError(`Höchstens ${MAX_REFS} Referenzen`);
    setError(null);
    const key = crypto.randomUUID();
    const label = typeof item === "string" ? item.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60) : item.name;
    setAttachments((prev) => [...prev, { key, status: "loading", label }]);
    try {
      const body = kind === "file" ? { dataUrl: await shrinkFile(item as File), name: (item as File).name } : { url: (item as string).trim() };
      const res = await fetch("/api/refs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => ({}))) as RefImage & { error?: string };
      if (!res.ok || !json.src) throw new Error(json.error ?? `HTTP ${res.status}`);
      setAttachments((prev) => prev.map((a) => (a.key === key ? { ...a, status: "ready", ref: { src: json.src, width: json.width, height: json.height, source: json.source }, preview: json.src } : a)));
    } catch (e) {
      setAttachments((prev) => prev.map((a) => (a.key === key ? { ...a, status: "error", error: e instanceof Error ? e.message : String(e) } : a)));
    }
  }

  async function attachDocument(file: File | undefined) {
    if (!file) return;
    setDocState({ busy: true, error: null });
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/briefing/extract", { method: "POST", body: form });
      const data = await res.json().catch(() => ({ error: "Die Datei ließ sich nicht lesen." }));
      if (!res.ok) throw new Error(data.error ?? "Die Datei ließ sich nicht lesen.");
      setDoc({ name: data.name, text: data.text, truncated: data.truncated, chars: data.chars });
      setDocState({ busy: false, error: null });
    } catch (e) {
      setDocState({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Bilder werden Referenzen, Dokumente das Briefing-Dokument; anderes wird ignoriert. */
  function attachFiles(files: FileList | File[]) {
    const list = [...files];
    const docFile = list.find(isDocFile);
    if (docFile) void attachDocument(docFile);
    list.filter((f) => f.type.startsWith("image/")).slice(0, Math.max(0, slotsLeft)).forEach((f) => void attach("file", f));
  }

  /** Eingefügte Bilder und Links werden Anhänge; true, wenn das Einfügen damit erledigt ist. */
  function paste(e: React.ClipboardEvent): boolean {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/") || isDocFile(f));
    if (files.length) {
      e.preventDefault();
      attachFiles(files);
      return true;
    }
    const text = e.clipboardData.getData("text");
    if (isLink(text)) {
      e.preventDefault();
      void attach("link", text);
      return true;
    }
    return false;
  }

  function drop(e: React.DragEvent) {
    e.preventDefault();
    if (e.dataTransfer.files.length) return attachFiles(e.dataTransfer.files);
    const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text");
    if (isLink(text)) void attach("link", text);
  }

  /** Fertige Referenzen wieder anhängen (z. B. „Bearbeiten“ nach einem Lauf). */
  function restore(refs: RefImage[], document?: BriefingDocument) {
    setAttachments(refs.map((r) => ({ key: crypto.randomUUID(), status: "ready", label: r.source ?? "Referenz", ref: r, preview: r.src })));
    setDoc(document ? { ...document, chars: document.text.length } : null);
  }

  return {
    attachments,
    refs: attachments.filter((a) => a.status === "ready" && a.ref).map((a) => a.ref!),
    loading: attachments.some((a) => a.status === "loading") || docState.busy,
    slotsLeft,
    doc,
    docState,
    error: error ?? docState.error,
    attach,
    attachDocument,
    attachFiles,
    paste,
    drop,
    restore,
    remove: (key: string) => setAttachments((prev) => prev.filter((a) => a.key !== key)),
    clearDoc: () => setDoc(null),
  };
}
