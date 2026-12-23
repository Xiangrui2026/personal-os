import { add, id, type Task, type MicroDays } from "./model";
import { useState } from "react";
import { Plus, X, Pencil } from "lucide-react";
import { MarkdownEditor, RichView } from "./Markdown";
import { useOS } from "./ui";
import { paginate } from "./Pager";

// Read legacy notes, SOPs and dated snapshots without requiring Array.flatMap.
const line = /^(\s*[-*+] )\[([xX ])\]\s?(.*)$/;
export function steps(text: string) {
  let fenced = false;
  const result: {
    index: number;
    prefix: string;
    done: boolean;
    title: string;
  }[] = [];
  text.split("\n").forEach((raw, index) => {
    if (/^\s*(~~~|```)/.test(raw)) fenced = !fenced;
    const match = !fenced && raw.match(line);
    if (match)
      result.push({
        index,
        prefix: match[1],
        done: match[2] !== " ",
        title: match[3],
      });
  });
  return result;
}
export function splitDoc(text: string) {
  const list = steps(text);
  const idx = new Set(list.map((s) => s.index));
  return {
    note: text
      .split("\n")
      .filter((_, i) => !idx.has(i))
      .join("\n")
      .replace(/\s+$/, ""),
    checklist: list.map(({ title, done }) => ({ title, done })),
  };
}
export function joinDoc({ note, checklist }: Pick<Task, "note" | "checklist">) {
  return [
    note,
    ...(checklist ?? [])
      .filter((s) => s.title.trim())
      .map((s) => (s.done ? "- [x] " + s.title : "- [ ] " + s.title)),
  ]
    .filter(Boolean)
    .join("\n");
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
                onChange(lines.join("\n").replace(/\s+$/, ""));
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
function checked(text: string) {
  const indices: number[] = [];
  steps(text).forEach((step, i) => {
    if (step.done) indices.push(i);
  });
  return indices;
}
function base(days: MicroDays, date: string) {
  const key = Object.keys(days)
    .filter((d) => d <= date && days[d].body !== undefined)
    .sort()
    .pop();
  return key ? days[key].body! : "";
}
export function noteOn(task: Task, date: string) {
  const text = joinDoc(task);
  if (!task.repeat) return text;
  const days = task.microDays;
  if (!days || !Object.keys(days).length)
    return (task.edited ?? task.created) === date ? text : fresh(text);
  const body = base(days, date);
  const marked = new Set(days[date]?.done);
  if (!marked.size) return body;
  const lines = body.split("\n");
  steps(body).forEach(({ index, prefix, title }, i) => {
    if (marked.has(i)) lines[index] = prefix + "[x] " + title;
  });
  return lines.join("\n");
}

export function recordDay(
  task: Task | undefined,
  doc: string,
  date: string,
  today: string,
  since: string,
) {
  const days: MicroDays = { ...task?.microDays };
  const body = fresh(doc);
  if (!Object.keys(days).length && task?.repeat && joinDoc(task)) {
    const first = task.repeat.since;
    const legacy = task.edited ?? task.created;
    days[first] = { body: fresh(joinDoc(task)), done: [] };
    if (legacy && legacy >= first)
      days[legacy] = { ...days[legacy], done: checked(joinDoc(task)) };
  }
  if (!Object.keys(days).length && !steps(body).length) return splitDoc(body);
  if (!Object.keys(days).length && since < date && !task?.repeat)
    days[since] = { body, done: [] };
  const old = base(days, date);
  if (task?.repeat && date < today && old !== body) {
    // A correction to a historical day must not change later checklists.
    const next = add(date, 1);
    days[next] = { done: days[next]?.done ?? [], body: base(days, next) };
  }
  days[date] = { ...days[date], done: checked(doc) };
  if (body !== old || days[date].body !== undefined) days[date].body = body;
  return { ...splitDoc(base(days, "9999-12-31")), microDays: days };
}

export function History({ task, today }: { task: Task; today: string }) {
  const [selected, select] = useState(today);
  if (task.repeat && task.repeat.since > today) return null;
  const items = steps(noteOn(task, selected)).filter((s) => s.title.trim());
  return (
    <section className="micro-history">
      <strong>每日微任务记录</strong>
      <input
        aria-label="微任务记录日期"
        type="date"
        min={task.repeat?.since}
        max={today}
        value={selected}
        onChange={(e) => e.target.value && select(e.target.value)}
      />
      {items.length ? (
        <>
          <p>
            已勾选 {items.filter((s) => s.done).length} / {items.length}
          </p>
          {items.map((s) => (
            <div key={s.index}>
              {s.done ? "☑" : "☐"} {s.title}
            </div>
          ))}
        </>
      ) : (
        <p>当日没有微任务</p>
      )}
    </section>
  );
}

export function ExtractSop({
  onExit,
  task,
  title,
  doc,
}: {
  task: Task;
  title: string;
  doc: string;
  onExit?: () => void;
}) {
  const { save, busy } = useOS();
  const [show, toggle] = useState(!!onExit);
  const [name, rename] = useState(onExit ? title : "");
  const [body, edit] = useState(onExit ? fresh(doc) : "");
  const [error, fail] = useState("");
  return (
    <div className="extract-sop">
      <button
        className="btn"
        type="button"
        onClick={() => {
          if (onExit) return onExit();
          toggle(!show);
          rename(title);
          edit(fresh(doc));
          fail("");
        }}
      >
        {show ? "取消提取" : "提取为 SOP"}
      </button>
      {show && (
        <>
          <label>
            SOP 名称
            <input
              maxLength={160}
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
          </label>
          <MarkdownEditor
            label="提取的 SOP 内容"
            value={body}
            onChange={edit}
            rows={4}
            placeholder="补充可复用的步骤…"
          />
          <small>只复制名称和备注，微任务会重置为未勾选。原任务不变。</small>
          {error && <p className="error">{error}</p>}
          <button
            type="button"
            disabled={busy}
            className="primary"
            onClick={async () => {
              if (!name.trim() || !body.trim())
                return fail("请填写 SOP 名称和流程内容");
              const ok = await save((b) => {
                const list = (b.sops ??= []);
                if (list.some((s) => s.title.trim() === name.trim())) {
                  fail("已有同名 SOP，请换一个名称");
                  return false;
                }
                list.unshift({
                  id: id(),
                  title: name.trim(),
                  body: fresh(body),
                  sources: [task.id],
                });
              }, "已保存到 SOP 库");
              if (ok) {
                toggle(false);
                onExit?.();
              }
            }}
          >
            保存到 SOP 库
          </button>
        </>
      )}
    </div>
  );
}
export function TaskNote({ task, date }: { task: Task; date: string }) {
  const { save, today, busy } = useOS();
  const [pending, setPending] = useState<string>();
  const text = pending ?? noteOn(task, date);
  const items = steps(text);
  if (!items.length) return text ? <RichView value={text} /> : null;
  const lines = text.split("\n");
  const indices = new Set(items.map((s) => s.index));
  const rest = lines.filter((_, i) => !indices.has(i)).join("\n");
  return (
    <section className="daily-steps">
      {rest.trim() && <RichView value={rest} />}
      <small>{task.repeat ? date + " · " : ""}微任务 · 勾选后自动保存</small>
      {items.map(
        ({ index, prefix, title, done }) =>
          title.trim() && (
            <label key={index} className="tick-option">
              <input
                type="checkbox"
                checked={done}
                disabled={busy || pending !== undefined || date > today}
                onChange={async () => {
                  lines[index] = prefix + (done ? "[ ] " : "[x] ") + title;
                  const value = lines.join("\n");
                  setPending(value);
                  try {
                    await save((b) => {
                      const t = b.tasks.find((t) => t.id === task.id)!;
                      Object.assign(
                        t,
                        t.repeat
                          ? recordDay(t, value, date, today, t.repeat.since)
                          : splitDoc(value),
                        { edited: today },
                      );
                    });
                  } finally {
                    setPending(undefined);
                  }
                }}
              />
              {title}
            </label>
          ),
      )}
    </section>
  );
}
