import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";

export default function MarkdownView({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          [
            rehypeKatex,
            { trust: false, maxExpand: 500, maxSize: 20, strict: "ignore" },
          ],
        ]}
        components={{
          a: ({ href, children }) =>
            href?.startsWith("https://") ? (
              <a target="_blank" rel="noopener noreferrer" href={href}>
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          img: ({ src, alt }) =>
            typeof src === "string" &&
            /^\/api\/drafts\/[a-f0-9]{32}\/pages\/[1-9]\d?(?:\/clips\/[1-9]\d?)?$/.test(
              src,
            ) ? (
              <img
                className="draft-clip"
                src={src}
                alt={alt || "草稿图块"}
                loading="lazy"
                decoding="async"
              />
            ) : (
              <span>{alt || "图片"}</span>
            ),
          table: ({ children }) => (
            <div className="table-scroll">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
