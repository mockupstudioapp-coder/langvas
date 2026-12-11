/** Für Client und Server: welche Dateien als Briefing-Dokument gehen. */
export const ACCEPT = ".docx,.pdf,.txt,.md";
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // Vercel nimmt pro Anfrage höchstens 4,5 MB an
export const MAX_DOC_CHARS = 20_000;
