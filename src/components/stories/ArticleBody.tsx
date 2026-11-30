import { memo, useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";
import { isHttps, safeHref, splitBody } from "@/lib/stories";

/**
 * The text of a story. Stories written before the editor existed are plain text and keep their line breaks; new ones are Markdown.
 * Nothing in the text can run code: raw HTML is not rendered, links are https / mailto only, images are https only, and video comes
 * only from YouTube, Vimeo and Loom through their own embed addresses.
 */
export const ArticleBody = memo(function ArticleBody({ content, format = "markdown", className }: { content: string; format?: "plain" | "markdown"; className?: string }) {
  const segs = useMemo(() => (format === "plain" ? null : splitBody(content)), [content, format]);
  if (format === "plain") return <div className={cn("whitespace-pre-wrap break-words text-base leading-relaxed text-foreground/90", className)}>{content}</div>;
  return (
    <div className={cn("prose prose-base dark:prose-invert max-w-none break-words prose-headings:font-display prose-headings:tracking-tight prose-a:text-primary prose-blockquote:border-primary/60 prose-blockquote:text-foreground/80 prose-pre:border prose-pre:bg-muted prose-pre:text-foreground prose-code:before:content-none prose-code:after:content-none prose-img:rounded-md prose-hr:border-border", className)}>
      {(segs ?? []).map((s, i) => {
        if (s.type === "video") {
          return (
            <figure key={i} className="not-prose my-6">
              <div className="relative aspect-video w-full overflow-hidden rounded-md border bg-black">
                <iframe src={s.embed.src} title={`${s.embed.provider} video`} loading="lazy" className="absolute inset-0 h-full w-full" allowFullScreen
                  allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen" referrerPolicy="strict-origin-when-cross-origin"
                  sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox" />
              </div>
            </figure>
          );
        }
        if (s.type === "badvideo") return <p key={i} className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">This video link isn't supported. Use a YouTube, Vimeo or Loom link.</p>;
        return (
          <ReactMarkdown key={i} remarkPlugins={[remarkGfm]} skipHtml
            urlTransform={(u) => (safeHref(u) ?? "")}
            components={{
              a: ({ node: _n, href, children }) => { const h = safeHref(href); return h ? <a href={h} target="_blank" rel="noopener noreferrer nofollow ugc">{children}</a> : <span>{children}</span>; },
              img: ({ node: _n, src, alt }) => {
                const ok = typeof src === "string" && isHttps(src);
                if (!ok) return null;
                return (
                  <figure className="not-prose my-6">
                    <img src={src} alt={alt || ""} loading="lazy" decoding="async" className="mx-auto max-h-[32rem] w-auto max-w-full rounded-md border" />
                    {alt ? <figcaption className="mt-2 text-center text-sm text-muted-foreground">{alt}</figcaption> : null}
                  </figure>
                );
              },
              // an image becomes a <figure>, which may not sit inside a <p>
              p: ({ node, children }) => (node?.children?.some((c) => (c as { tagName?: string }).tagName === "img") ? <div>{children}</div> : <p>{children}</p>),
              table: ({ node: _n, ...p }) => <div className="my-4 overflow-x-auto"><table {...p} /></div>,
            }}
          >{s.text}</ReactMarkdown>
        );
      })}
    </div>
  );
});
