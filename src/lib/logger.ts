/**
 * Console output that exists only while developing. In production nothing is printed, so error objects (which can carry
 * table names, queries or tokens from the backend) never end up in a visitor's console or in screenshots they share.
 * Failures that matter must be reported through the error-monitoring hook (see src/lib/errorReporting.ts), not the console.
 */
import { reportError } from "@/lib/errorReporting";

const dev = () => !!import.meta.env?.DEV;
export function devError(message: string, error?: unknown): void {
  if (dev()) console.error(message, error);
  reportError(error ?? new Error(message), { message });
}
export function devWarn(message: string, detail?: unknown): void {
  if (dev()) console.warn(message, detail);
}
