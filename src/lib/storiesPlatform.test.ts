import { describe, expect, it } from "vitest";
import { STORY_CATEGORIES, normaliseTags, parseVideoUrl, plainText, publishProblems, REQUIRED_TO_PUBLISH, safeHref, splitBody, validateDraft } from "@/lib/stories";
import { applyFormat, imageMarkdown, insertBlock, insertLink, videoMarkdown } from "@/lib/storyEditor";

const body = "We started in a garage with three people and no plan. This is what we learned about hiring, pricing and saying no.";
const ok = { title: "Scaling the team", content: body, category: "career-guidance", cover_url: "https://img.example/c.png" };

describe("categories", () => {
  it("has the twelve agreed categories in order, ending with Other", () => {
    expect(STORY_CATEGORIES).toHaveLength(12);
    expect(STORY_CATEGORIES[0].label).toBe("Startup Journey"); expect(STORY_CATEGORIES[11].label).toBe("Other");
  });
});

describe("drafts and publishing rules", () => {
  it("a draft only needs a title", () => { expect(validateDraft({ title: "x", content: "" , category: "" })).toBeNull(); expect(validateDraft({ title: "  ", content: "", category: "" })).not.toBeNull(); });
  it("a draft refuses an insecure cover or reference link", () => {
    expect(validateDraft({ ...ok, cover_url: "http://x.io/a.png" })).toMatch(/https/);
    expect(validateDraft({ ...ok, refs: [{ title: "x", url: "javascript:alert(1)" }] })).toMatch(/https/);
  });
  it("an incomplete story is not publishable and says why", () => {
    const p = publishProblems({ title: "Hi", content: "short", category: "", cover_url: null });
    expect(p.join(" ")).toMatch(/title of at least 5/); expect(p.join(" ")).toMatch(/at least 50/); expect(p.join(" ")).toMatch(/category/);
  });
  it("a complete story has no blocking problems; a missing cover is only advice", () => {
    expect(publishProblems(ok)).toEqual([]);
    expect(REQUIRED_TO_PUBLISH({ ...ok, cover_url: null })).toEqual([]);
    expect(publishProblems({ ...ok, cover_url: null })[0]).toMatch(/cover/);
  });
  it("tags are tidied, de-duplicated and capped at eight", () => {
    expect(normaliseTags("#Hiring, hiring ,  Team\nSaaS!!")).toEqual(["hiring", "team", "saas"]);
    expect(normaliseTags("a,b,c,d,e,f,g,h,i,j")).toHaveLength(8);
  });
});

describe("video embeds: only three providers, only their embed addresses", () => {
  it("understands YouTube in its usual shapes", () => {
    for (const u of ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ", "https://www.youtube.com/embed/dQw4w9WgXcQ", "https://m.youtube.com/shorts/dQw4w9WgXcQ"]) {
      expect(parseVideoUrl(u)).toEqual({ provider: "YouTube", src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" });
    }
  });
  it("understands Vimeo and Loom", () => {
    expect(parseVideoUrl("https://vimeo.com/123456789")?.src).toBe("https://player.vimeo.com/video/123456789");
    expect(parseVideoUrl("https://www.loom.com/share/0123456789abcdef0123456789abcdef")?.src).toBe("https://www.loom.com/embed/0123456789abcdef0123456789abcdef");
  });
  it("refuses everything else", () => {
    for (const u of ["http://youtu.be/dQw4w9WgXcQ", "https://evil.example/watch?v=dQw4w9WgXcQ", "javascript:alert(1)", "https://youtube.com.evil.io/watch?v=dQw4w9WgXcQ", "not a url", "https://www.youtube.com/watch?v=%3Cscript%3E"]) expect(parseVideoUrl(u)).toBeNull();
  });
  it("splits an article into text and video blocks, ignoring ::video inside a code fence", () => {
    const segs = splitBody("Intro\n\n::video https://youtu.be/dQw4w9WgXcQ\n\nOutro\n```\n::video https://youtu.be/dQw4w9WgXcQ\n```");
    expect(segs.map((s) => s.type)).toEqual(["md", "video", "md"]);
    expect(splitBody("::video https://evil.example/x")[0].type).toBe("badvideo");
  });
});

describe("safety and plain text", () => {
  it("links are https or mailto only", () => { expect(safeHref("https://a.io")).toBe("https://a.io"); expect(safeHref("mailto:a@b.io")).toBeTruthy(); expect(safeHref("javascript:alert(1)")).toBeUndefined(); expect(safeHref("http://a.io")).toBeUndefined(); expect(safeHref("data:text/html,x")).toBeUndefined(); });
  it("strips markdown for excerpts", () => expect(plainText("# Title\n\n**bold** and [a link](https://x.io) ![cap](https://i.io/a.png)\n\n::video https://youtu.be/dQw4w9WgXcQ")).toBe("Title bold and a link cap"));
});

describe("editor toolbar", () => {
  it("makes a heading and takes it off again", () => {
    const a = applyFormat("My heading", 0, 10, "h2"); expect(a.text).toBe("## My heading");
    expect(applyFormat(a.text, 0, a.text.length, "h2").text).toBe("My heading");
  });
  it("switching heading level replaces, not stacks", () => expect(applyFormat("## Hello", 0, 8, "h3").text).toBe("### Hello"));
  it("bold wraps the selection, and un-wraps it", () => {
    const a = applyFormat("say hello now", 4, 9, "bold"); expect(a.text).toBe("say **hello** now");
    expect(applyFormat(a.text, a.start, a.end, "bold").text).toBe("say hello now");
  });
  it("bold with nothing selected leaves a placeholder selected", () => { const a = applyFormat("", 0, 0, "bold"); expect(a.text).toBe("**bold text**"); expect(a.text.slice(a.start, a.end)).toBe("bold text"); });
  it("lists number each selected line", () => { expect(applyFormat("one\ntwo\nthree", 0, 13, "ol").text).toBe("1. one\n2. two\n3. three"); expect(applyFormat("one\ntwo", 0, 7, "ul").text).toBe("- one\n- two"); });
  it("quote, code block and divider", () => {
    expect(applyFormat("wise words", 0, 10, "quote").text).toBe("> wise words");
    expect(applyFormat("x = 1", 0, 5, "code").text).toContain("```\nx = 1\n```");
    expect(applyFormat("above", 5, 5, "divider").text).toContain("\n\n---\n\n");
  });
  it("blocks go on their own lines and a link keeps the selected words", () => {
    expect(insertBlock("before after", 6, 6, "![cap](https://i.io/a.png)").text).toBe("before\n\n![cap](https://i.io/a.png)\n\nafter");
    expect(insertLink("read this now", 5, 9, "https://x.io").text).toBe("read [this](https://x.io) now");
    expect(imageMarkdown("https://i.io/a.png", "A [nice]\nphoto")).toBe("![A  nice  photo](https://i.io/a.png)");
    expect(videoMarkdown(" https://youtu.be/dQw4w9WgXcQ ")).toBe("::video https://youtu.be/dQw4w9WgXcQ");
  });
});
