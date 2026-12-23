import {
  lazy,
  Suspense,
  useDeferredValue,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Bold,
  Italic,
  Heading2,
  List,
  SquareCheck,
  Quote,
  Sigma,
  Code2,
  Table2,
  Columns2,
  Eye,
  PenLine,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { plain, type Rich } from "./model";
const MarkdownView = lazy(() => import("./MarkdownView"));
export function RichView({ value }: { value: Rich }) {
  const text = useDeferredValue(plain(value));
  return (
    <Suspense fallback={<div className="prose">{text}</div>}>
      <MarkdownView text={text} />
    </Suspense>
  );
}

const tools = [
  ["加粗", Bold, "**", "**", "加粗文字"],
  ["斜体", Italic, "*", "*", "斜体文字"],
  ["标题", Heading2, "## ", "", "标题"],
  ["列表", List, "- ", "", "列表项"],
  ["待办", SquareCheck, "- [ ] ", "", "待办事项"],
  ["引用", Quote, "> ", "", "引用内容"],
  ["行内公式", Sigma, "$", "$", "E=mc^2"],
  ["独立公式", "∑", "$$\n", "\n$$", "\\int_0^1 x^2\\,dx=\\frac{1}{3}"],
  ["代码块", Code2, "```\n", "\n```", "code"],
  ["表格", Table2, "| 项目 | 数值 |\n| --- | --- |\n| ", " | 1 |", "示例"],
] as const;
type Props = {
  value: string;
  onChange: (v: string) => void;
  label: string;
  placeholder?: string;
  rows?: number;
  checklist?: boolean;
  review?: boolean;
  name?: string;
};
export function MarkdownEditor({
  value,
  onChange,
  label,
  placeholder,
  rows = 5,
  checklist = true,
  review = false,
  name,
}: Props) {
  const [mode, setMode] = useState<"write" | "both" | "read">("write"),
    [expanded, expand] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const range = useRef<[number, number] | null>(null);
  useLayoutEffect(() => {
    if (range.current && area.current) {
      area.current.focus();
      area.current.setSelectionRange(...range.current);
      range.current = null;
    }
  });
  function insert(start: string, end: string, example: string) {
    const a = area.current;
    if (!a) return;
    const { selectionStart: i, selectionEnd: j } = a,
      body = value.slice(i, j) || example;
    const line = !["**", "*", "$"].includes(start);
    const before = (line && i > 0 && value[i - 1] !== "\n" ? "\n" : "") + start;
    const after =
      end + (line && j < value.length && value[j] !== "\n" ? "\n" : "");
    range.current = [i + before.length, i + before.length + body.length];
    onChange(value.slice(0, i) + before + body + after + value.slice(j));
  }
  return (
    <div
      className={"md-edit " + mode + (expanded ? " expanded" : "")}
      onKeyDown={(e) => {
        if (e.key === "Escape" && expanded) {
          e.preventDefault();
          e.stopPropagation();
          expand(false);
        }
      }}
    >
      <div className="tools">
        {review && mode !== "read" && (
          <button
            className="review-heading"
            type="button"
            title="插入一级标题"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insert("# ", "\n\n", "复盘主题")}
          >
            复盘
          </button>
        )}
        {mode !== "read" &&
          tools
            .filter(([, Icon]) => checklist || Icon !== SquareCheck)
            .map(([title, Icon, a, b, c]) => (
              <button
                type="button"
                className="icon"
                key={title}
                title={title}
                aria-label={title}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(a, b, c)}
              >
                {typeof Icon === "string" ? <b>{Icon}</b> : <Icon />}
              </button>
            ))}
        <span className="spacer" />
        {(
          [
            ["write", "编辑", PenLine],
            ["both", "对照", Columns2],
            ["read", "预览", Eye],
          ] as const
        ).map(([key, title, Icon]) => (
          <button
            key={key}
            aria-label={title + label}
            title={title}
            type="button"
            className={"icon " + (key === mode ? "active" : "")}
            onClick={() => setMode(key)}
          >
            <Icon />
          </button>
        ))}
        <button
          type="button"
          className="icon"
          title={expanded ? "收起" : "展开编辑"}
          aria-label={expanded ? "收起" : "展开编辑"}
          onClick={() => expand(!expanded)}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      <div className="md-content">
        <textarea
          aria-label={label}
          ref={area}
          name={name}
          hidden={mode === "read"}
          rows={rows}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={
            placeholder ??
            "支持 Markdown、表格、代码块、$行内公式$ 和 $$ 独立公式 $$"
          }
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && ["b", "i"].includes(e.key)) {
              e.preventDefault();
              const t = tools[e.key === "b" ? 0 : 1];
              insert(t[2], t[3], t[4]);
            }
          }}
        />
        {mode !== "write" &&
          (value ? (
            <RichView value={value} />
          ) : (
            <p className="muted">还没有可预览的内容</p>
          ))}
      </div>
    </div>
  );
}
