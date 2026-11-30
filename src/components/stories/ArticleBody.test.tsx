import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@/test/dom";
import { ArticleBody } from "./ArticleBody";

afterEach(cleanup);

describe("ArticleBody", () => {
  it("renders headings, lists, quotes and code", () => {
    const { container } = render(<ArticleBody content={"# Big\n\n## Medium\n\n### Small\n\n- a\n- b\n\n1. x\n2. y\n\n> quoted\n\n```\ncode here\n```\n\n---"} />);
    for (const sel of ["h1", "h2", "h3", "ul li", "ol li", "blockquote", "pre code", "hr"]) expect(container.querySelector(sel), sel).toBeTruthy();
  });
  it("shows an image with its caption, lazily", () => {
    const { container } = render(<ArticleBody content="![A founder at work](https://img.example/a.png)" />);
    const img = container.querySelector("img")!; expect(img.getAttribute("loading")).toBe("lazy"); expect(screen.getByText("A founder at work").tagName).toBe("FIGCAPTION");
  });
  it("drops images that are not https", () => { const { container } = render(<ArticleBody content="![x](http://img.example/a.png) ![y](javascript:alert(1))" />); expect(container.querySelector("img")).toBeNull(); });
  it("opens links safely and drops unsafe ones", () => {
    const { container } = render(<ArticleBody content="[good](https://a.io) and [bad](javascript:alert(1))" />);
    const a = container.querySelector("a")!; expect(a.getAttribute("href")).toBe("https://a.io"); expect(a.getAttribute("rel")).toContain("noopener"); expect(container.querySelectorAll("a")).toHaveLength(1); expect(container.textContent).toContain("bad");
  });
  it("does not run raw HTML", () => {
    const { container } = render(<ArticleBody content={'hello <script>window.__pwned=1</script><img src=x onerror="window.__pwned=1"><iframe src="https://evil.example"></iframe>'} />);
    expect(container.querySelector("script")).toBeNull(); expect(container.querySelector("iframe")).toBeNull(); expect(container.querySelector("img")).toBeNull();
  });
  it("embeds a supported video in a sandboxed frame, and explains an unsupported one", () => {
    const { container } = render(<ArticleBody content={"::video https://youtu.be/dQw4w9WgXcQ\n\n::video https://evil.example/v"} />);
    const f = container.querySelector("iframe")!; expect(f.getAttribute("src")).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"); expect(f.getAttribute("sandbox")).toContain("allow-scripts"); expect(f.getAttribute("loading")).toBe("lazy");
    expect(screen.getByText(/isn't supported/)).toBeTruthy();
  });
  it("keeps the line breaks of stories written before the editor existed", () => {
    const { container } = render(<ArticleBody content={"line one\nline two\n\n<b>not html</b>"} format="plain" />);
    expect(container.textContent).toContain("<b>not html</b>"); expect(container.querySelector("b")).toBeNull(); expect((container.firstChild as HTMLElement).className).toContain("whitespace-pre-wrap");
  });
});
