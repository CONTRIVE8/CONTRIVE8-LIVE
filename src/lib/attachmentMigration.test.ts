import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ALLOWED_MIME_TYPES } from "./messageAttachments";

const migration = readFileSync(
  resolve(__dirname, "../../supabase/migrations/20260921090000_message_attachments.sql"),
  "utf8",
);

describe("attachments migration stays in sync with the client rules", () => {
  const block = migration.slice(migration.indexOf("allowed_mime_types = ARRAY["), migration.indexOf("WHERE id = 'attachments'"));
  const sqlMimes = Array.from(block.matchAll(/'([^']+)'/g)).map((m) => m[1]);

  it("the bucket's allowed MIME types are exactly the client's allowed types", () => {
    expect([...sqlMimes].sort()).toEqual([...ALLOWED_MIME_TYPES].sort());
  });

  it("the bucket enforces a size cap equal to the largest per-kind limit (video, 50 MB)", () => {
    expect(migration).toMatch(/file_size_limit\s*=\s*52428800/);
  });

  it("never allows scriptable or executable types", () => {
    for (const bad of ["svg", "html", "javascript", "x-msdownload", "zip"]) {
      expect(sqlMimes.some((m) => m.includes(bad)), bad).toBe(false);
    }
  });
});
