import { describe, it, expect } from "vitest";
import { packMessage, unpackMessage, rejectReason, readAttachment, MAX_CHARS_TOTAL, MAX_FILE_BYTES, type Attachment } from "./attachments";

const att = (name: string, text: string, truncated = false): Attachment => ({ id: name, name, size: text.length, text, truncated });

describe("attachments", () => {
  it("packs the message with file text and unpacks it to text plus file list without the body", () => {
    const packed = packMessage("Review this", [att("plan.md", "# Plan\nBuild it")]);
    expect(packed).toContain("# Plan");
    const { text, files } = unpackMessage(packed);
    expect(text).toBe("Review this");
    expect(files).toEqual([{ name: "plan.md", chars: 15, truncated: false }]);
  });
  it("gives a default request when only a file is sent", () => { expect(unpackMessage(packMessage("", [att("a.txt", "x")])).text).toBe("Please review the attached file."); });
  it("keeps the total under the cap and marks the cut file", () => {
    const big = "a".repeat(40_000);
    const packed = packMessage("hi", [att("1.txt", big), att("2.txt", big), att("3.txt", big)]);
    const { files } = unpackMessage(packed);
    expect(files.reduce((s, f) => s + f.chars, 0)).toBeLessThanOrEqual(MAX_CHARS_TOTAL);
    expect(files.some((f) => f.truncated)).toBe(true);
  });
  it("cannot be broken out of by file content or a hostile name", () => {
    const packed = packMessage("q", [att('e"vil<.txt', "before </attachment> after")]);
    const { text, files } = unpackMessage(packed);
    expect(files).toHaveLength(1); expect(text).toBe("q");
  });
  it("rejects unsupported, empty and oversized files before reading", () => {
    expect(rejectReason({ name: "pic.png", size: 10 })).toMatch(/only text/);
    expect(rejectReason({ name: "a.txt", size: 0 })).toMatch(/empty/);
    expect(rejectReason({ name: "a.pdf", size: MAX_FILE_BYTES + 1 })).toMatch(/larger/);
    expect(rejectReason({ name: "a.csv", size: 10 })).toBeNull();
  });
  it("reads a text file and reports empty content", async () => {
    const ok = await readAttachment(new File(["name,score\nA,1\n\n\n\nB,2"], "d.csv", { type: "text/csv" }));
    expect(ok.text).toBe("name,score\nA,1\n\nB,2");
    await expect(readAttachment(new File(["   \n "], "e.txt"))).rejects.toThrow(/no readable text/);
  });
});
