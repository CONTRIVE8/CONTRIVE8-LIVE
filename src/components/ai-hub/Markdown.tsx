import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { cn } from "@/lib/utils";

/** Assistant text: GitHub-style markdown (tables, task lists, code) and LaTeX equations. Wide tables and code scroll sideways inside their own box. */
export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn("prose prose-sm sm:prose-base dark:prose-invert max-w-none break-words prose-pre:bg-muted prose-pre:text-foreground prose-pre:border prose-code:before:content-none prose-code:after:content-none", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          table: ({ node: _n, ...p }) => <div className="overflow-x-auto my-3"><table {...p} /></div>,
          a: ({ node: _n, ...p }) => <a {...p} target="_blank" rel="noopener noreferrer" />,
        }}
      >{children}</ReactMarkdown>
    </div>
  );
}
