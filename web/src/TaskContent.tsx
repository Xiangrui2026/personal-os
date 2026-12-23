import { useRef, useState } from "react";
import { GripVertical, Plus, X } from "lucide-react";
import { MarkdownEditor } from "./Markdown";
import type { Task } from "./model";
import "./task-editor.css";

type Step = NonNullable<Task["checklist"]>[number];
const empty = { title: "", done: false };

export function TaskContent({
  items,
  change,
  note,
  edit,
  day,
}: {
  items: Step[];
  change: (items: Step[]) => void;
  note: string;
  edit: (s: string) => void;
  day?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number }>();
  const rows = items.length ? items : [empty];
  const filled = items.filter((s) => s.title.trim());
  const done = filled.filter((s) => s.done).length;
  function focus(i: number, selector = ".step-input") {
    requestAnimationFrame(() =>
      list.current?.children[i]?.querySelector<HTMLElement>(selector)?.focus(),
    );
  }
  function insert(i: number) {
    const next = items.slice();
    next.splice(i, 0, empty);
    change(next);
    focus(i);
  }
  function move(from: number, to: number) {
    if (to < 0 || to >= items.length || from === to) return;
    const next = items.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    change(next);
    focus(to, ".step-grip");
  }
  return (
    <>
      <section className="task-steps">
        <div className="row">
          <h3>
            微任务{" "}
            <span>
              {done} / {filled.length}
            </span>
          </h3>
          <button
            type="button"
            className="text-btn"
            onClick={() => insert(items.length)}
          >
            <Plus />
            添加微任务
          </button>
        </div>
        {filled.length > 0 && (
          <div className="step-track">
            <i style={{ width: (100 * done) / filled.length + "%" }} />
          </div>
        )}
        <div ref={list} className="step-list">
          {rows.map((row, i) => {
            const set = (patch: Partial<Step>) =>
              change(rows.map((s, n) => (n === i ? { ...s, ...patch } : s)));
            return (
              <div
                key={i}
                data-step={i}
                className={"step-row" + (drag?.to === i ? " dropping" : "")}
              >
                <button
                  type="button"
                  className="step-grip"
                  aria-label={"排序微任务 " + (i + 1)}
                  title="拖动排序，或使用上下方向键"
                  disabled={items.length < 2}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                      e.preventDefault();
                      move(i, i + (e.key === "ArrowUp" ? -1 : 1));
                    }
                  }}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDrag({ from: i, to: i });
                  }}
                  onPointerMove={(e) => {
                    if (!drag) return;
                    const target = document
                      .elementFromPoint(e.clientX, e.clientY)
                      ?.closest<HTMLElement>("[data-step]");
                    if (target && list.current?.contains(target))
                      setDrag({ ...drag, to: Number(target.dataset.step) });
                  }}
                  onPointerUp={() => {
                    if (drag) move(drag.from, drag.to);
                    setDrag(undefined);
                  }}
                  onPointerCancel={() => setDrag(undefined)}
                >
                  <GripVertical />
                </button>
                <input
                  type="checkbox"
                  checked={row.done}
                  aria-label={"勾选微任务 " + (row.title || i + 1)}
                  disabled={!row.title.trim()}
                  onChange={(e) => set({ done: e.target.checked })}
                />
                <input
                  className="step-input"
                  aria-label={"微任务 " + (i + 1)}
                  placeholder="写下具体步骤，按 Enter 添加下一项"
                  value={row.title}
                  onChange={(e) =>
                    set({
                      title: e.target.value,
                      done: row.done && !!e.target.value.trim(),
                    })
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      if (row.title.trim()) insert(i + 1);
                    }
                  }}
                />
                <button
                  type="button"
                  className="step-remove"
                  aria-label={"移除微任务 " + (i + 1)}
                  disabled={!items.length}
                  onClick={() => change(items.filter((_, n) => n !== i))}
                >
                  <X />
                </button>
              </div>
            );
          })}
        </div>
        {day && <small>{day} · 每天独立勾选，主任务另行打卡</small>}
      </section>
      <section className="task-notes">
        <h3>任务备注</h3>
        <MarkdownEditor
          label="任务备注"
          rows={4}
          value={note}
          onChange={edit}
          placeholder="记录思路、参考资料或注意事项…"
          checklist={false}
        />
      </section>
    </>
  );
}
