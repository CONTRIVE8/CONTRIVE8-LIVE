import { describe, expect, it } from "vitest";
import { csvCell, csvLine, exportFileName, neutralizeFormula, toCsv } from "./csv";

describe("csvCell", () => {
  it("leaves plain text alone", () => expect(csvCell("Ada Lovelace")).toBe("Ada Lovelace"));
  it("empty for null / undefined", () => { expect(csvCell(null)).toBe(""); expect(csvCell(undefined)).toBe(""); });
  it("quotes commas, quotes and line breaks, doubling inner quotes", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
  });
  it("numbers and booleans are written as they are", () => {
    expect(csvCell(42)).toBe("42");
    expect(csvCell(-3)).toBe("-3");        // a number is not a formula even though it starts with -
    expect(csvCell(true)).toBe("true");
    expect(csvCell(Number.NaN)).toBe("");
  });
  it("dates become ISO text", () => expect(csvCell(new Date("2026-01-02T03:04:05Z"))).toBe("2026-01-02T03:04:05.000Z"));
  it("objects become JSON (and are quoted)", () => expect(csvCell({ a: 1 })).toBe('"{""a"":1}"'));
});

describe("formula injection", () => {
  it.each(["=SUM(A1)", "+1+1", "-2+3", "@cmd", "\tTAB", "\rCR"])("neutralises %j", (v) => {
    expect(neutralizeFormula(v).startsWith("'")).toBe(true);
    expect(csvCell(v).replace(/^"/, "").startsWith("'")).toBe(true);
  });
  it("a hyperlink formula is shown as text", () => expect(csvCell('=HYPERLINK("http://x","y")')).toBe(`"'=HYPERLINK(""http://x"",""y"")"`));
  it("does not touch text that merely contains those characters", () => expect(csvCell("a=b")).toBe("a=b"));
  it("ISO timestamps starting with a digit are untouched", () => expect(csvCell("2026-10-25T00:00:00Z")).toBe("2026-10-25T00:00:00Z"));
});

describe("toCsv", () => {
  it("writes a header, rows, CRLF endings and a final newline", () => {
    expect(toCsv(["id", "name"], [[1, "A"], [2, "B,C"]])).toBe('id,name\r\n1,A\r\n2,"B,C"\r\n');
  });
  it("an empty dataset still has its header", () => expect(toCsv(["id", "name"], [])).toBe("id,name\r\n"));
  it("csvLine joins cells", () => expect(csvLine(["a", null, 3])).toBe("a,,3"));
});

describe("exportFileName", () => {
  it("is dated and safe", () => expect(exportFileName("activity log/../x", new Date("2026-10-25T10:00:00Z"))).toBe("activity_log____x-2026-10-25.csv"));
});
