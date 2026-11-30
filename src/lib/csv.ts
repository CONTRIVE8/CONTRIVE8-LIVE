// CSV building for the admin exports. Pure functions (no React, no network) so they can be unit tested.
//
// Spreadsheet programs run text that starts with = + - @ (or a tab / carriage return) as a formula. A member could set their
// name to =HYPERLINK(...) and have it run on an admin's machine, so every text cell that starts that way is prefixed with a
// single quote, which makes Excel, Sheets and LibreOffice show it as plain text.

const FORMULA_START = /^[=+\-@\t\r]/;

export function neutralizeFormula(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

/** One CSV cell: formula-safe, quoted when it holds a comma, quote or line break. null / undefined become an empty cell. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text: string;
  if (typeof value === "string") text = value;
  else if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";   // numbers are never formulas
  else if (typeof value === "boolean") return value ? "true" : "false";
  else if (value instanceof Date) text = value.toISOString();
  else text = JSON.stringify(value);
  text = neutralizeFormula(text);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvLine(cells: readonly unknown[]): string {
  return cells.map(csvCell).join(",");
}

/** Builds the whole file text: a header row, then the rows. Lines end with CRLF (what Excel expects). */
export function toCsv(columns: readonly string[], rows: readonly (readonly unknown[])[]): string {
  return [csvLine(columns), ...rows.map(csvLine)].join("\r\n") + "\r\n";
}

/** A file name that is safe on every system, e.g. `users-2026-10-25.csv`. */
export function exportFileName(dataset: string, now: Date = new Date()): string {
  const day = now.toISOString().slice(0, 10);
  return `${dataset.replace(/[^a-z0-9_-]/gi, "_")}-${day}.csv`;
}

/** Hands the text to the browser as a download. The BOM makes Excel read UTF-8 names correctly. */
export function downloadCsv(fileName: string, parts: string[]): void {
  const blob = new Blob(["﻿", ...parts], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
