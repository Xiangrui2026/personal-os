import { useState } from "react";
import { Plus, X, Pencil } from "lucide-react";
import { MarkdownEditor, RichView } from "./Markdown";
import { useOS } from "./ui";
import { paginate } from "./Pager";

// Keep a single Markdown document. Both editors operate on the same checklist lines.
const line = /^(\s*[-*+] )\[([xX ])\]\s?(.*)$/;
export function steps(text: string) {
  let fenced = false;
  return text.split("\n").flatMap((raw, index) => {
    if (/^\s*(~~~|```)/.test(raw)) fenced = !fenced;
    const match = !fenced && raw.match(line);
    return match
      ? [{ index, prefix: match[1], done: match[2] !== " ", title: match[3] }]
      : [];
  });
}
export function fresh(text: string) {
  const lines = text.split("\n");
  for (const step of steps(text))
    lines[step.index] = step.prefix + "[ ] " + step.title;
  return lines.join("\n");
}

export function Procedure({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (text: string) => void;
  label: string;
}) {
  const lines = value ? value.split("\n") : [];
  const items = steps(value);
  function add() {
    onChange((value ? value + "\n\n" : "") + "- [ ] ");
  }
  return (
    <section className="procedure">
      <div className="row">
        <strong>{label}</strong>
        <small>支持 Markdown</small>
      </div>
      <MarkdownEditor
        label={label}
        value={value}
        onChange={onChange}
        rows={4}
        placeholder="记录做法、资料和注意事项…"
      />
      <div className="row">
        <strong>微任务</strong>
        <button className="text-btn" type="button" onClick={add}>
          <Plus />
          添加微任务
        </button>
      </div>
      {(items.length
        ? items
        : [{ index: lines.length, prefix: "- ", title: "", done: false }]
      ).map(({ index, prefix, title, done }, i) => {
        function set(name: string, checked: boolean) {
          lines[index] =
            (items.length || !value ? "" : "\n") +
            prefix +
            (checked ? "[x] " : "[ ] ") +
            name;
          onChange(lines.join("\n"));
        }
        return (
          <div key={i} className="micro-line">
            <input
              type="checkbox"
              aria-label={"勾选微任务 " + (title || i + 1)}
              checked={done}
              disabled={!title.trim()}
              onChange={(e) => set(title, e.target.checked)}
            />
            <input
              aria-label={"微任务 " + (i + 1)}
              value={title}
              placeholder="写下具体步骤"
              onChange={(e) => set(e.target.value, done)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (title.trim()) {
                    const area = e.currentTarget.closest("section");
                    add();
                    requestAnimationFrame(() =>
                      area
                        ?.querySelector<HTMLInputElement>(
                          ".micro-line:last-child input:nth-child(2)",
                        )
                        ?.focus(),
                    );
                  }
                }
              }}
            />
            <button
              type="button"
              className="icon"
              aria-label={"移除微任务 " + (i + 1)}
              disabled={!items.length}
              onClick={() => {
                lines.splice(index, 1);
                onChange(lines.join("\n").trimEnd());
              }}
            >
              <X />
            </button>
          </div>
        );
      })}
    </section>
  );
}

export function SopLibrary({
  query,
  create,
}: {
  query: string;
  create: () => void;
}) {
  const { board, open } = useOS();
  const [page, show] = useState(0);
  const list = paginate(
    (board.sops ?? []).filter((s) =>
      (s.title + " " + s.body).toLowerCase().includes(query),
    ),
    page,
    show,
  );
  return (
    <>
      <div className="row sop-head">
        <small>
          每日复盘会参考近 30 天在不同日期完成的同类任务，自动提炼
          SOP。套用后可独立修改。
        </small>
        <button className="btn" onClick={create}>
          <Plus />
          新建 SOP
        </button>
      </div>
      {list.items.map((s) => (
        <section className="panel sop-entry" key={s.id}>
          <div className="row">
            <small>
              {s.generated ? "每日复盘 · " + s.generated : "手动创建"}
            </small>
            <div className="actions">
              <button
                className="icon"
                aria-label={"编辑 SOP " + s.title}
                onClick={() => open({ kind: "sop", id: s.id })}
              >
                <Pencil />
              </button>
              <button
                className="btn"
                onClick={() => open({ kind: "task", sop: s.id })}
              >
                套用新建任务
              </button>
            </div>
          </div>
          <details>
            <summary>{s.title}</summary>
            <RichView value={s.body} />
          </details>
        </section>
      ))}
      {!list.items.length && (
        <p>{query ? "没有匹配的 SOP" : "还没有 SOP，可以先写一份常用流程。"}</p>
      )}
      {list.controls}
    </>
  );
}
