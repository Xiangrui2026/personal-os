import { useState, type DragEvent, type PointerEvent } from "react";
import { CalendarPlus, GripVertical, Inbox, Plus, Undo2 } from "lucide-react";
import {
  importanceText,
  schedule,
  short,
  unscheduled,
  type Task,
} from "./model";
import { useTaskSuggestions } from "./TaskSuggestions";
import { useOS } from "./ui";
import "./queue.css";

const mime = "application/x-personal-os-task";
const dayAt = (x: number, y: number) =>
  document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-calendar-day]")
    ?.dataset.calendarDay;

export function useCalendarQueue() {
  const { board, busy, date, today, open, setDate, save, version } = useOS();
  const [drag, setDrag] = useState("");
  const [over, hover] = useState("");
  const [finger, move] = useState<{
    x: number;
    y: number;
    title: string;
  } | null>(null);
  const [last, remember] = useState<{
    ids: string[];
    day: string;
    version: number;
  }>();
  const [query, search] = useState("");
  const waiting = unscheduled(board);
  const group = new Map(board.groups.map((g) => [g.id, g.title]));
  const suggestions = useTaskSuggestions(waiting);
  const visible = suggestions.active
    ? suggestions.picks
    : waiting
        .filter((t) =>
          (t.title + " " + group.get(t.group))
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
        )
        .map((task) => ({ task, reason: "" }));
  const canUndo = last && last.version === version;
  function end() {
    setDrag("");
    hover("");
    move(null);
  }
  async function place(ids: string[], day?: string) {
    end();
    if (
      !day ||
      busy ||
      !ids.length ||
      !ids.every((id) => waiting.some((t) => t.id === id))
    )
      return;
    const label =
      ids.length === 1
        ? "「" + waiting.find((t) => t.id === ids[0])!.title + "」"
        : ids.length + " 项任务";
    if (
      await save(
        (b) => {
          for (const id of ids) schedule(b, id, day, "");
        },
        label + "已排入 " + short(day),
      )
    ) {
      remember({ ids, day, version: version + 1 });
      suggestions.placed(day, ids.length);
      setDate(day);
      if (waiting.length === ids.length) search("");
    }
  }
  async function undo() {
    if (!last || !canUndo) return;
    if (
      await save((b) => {
        b.plans = b.plans.filter(
          (p) =>
            !last.ids.includes(p.task) ||
            p.date !== last.day ||
            !!p.time ||
            !!p.stop,
        );
      }, "已放回待安排")
    )
      remember(undefined);
  }
  function target(d: string) {
    return {
      "data-calendar-day": d,
      "data-over": over === d ? "yes" : undefined,
      onDragOver: (e: DragEvent) => {
        if (!drag) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        hover(d);
      },
      onDragLeave: (e: DragEvent) => {
        if (
          e.relatedTarget instanceof Node &&
          e.currentTarget.contains(e.relatedTarget)
        )
          return;
        hover((prev) => (prev === d ? "" : prev));
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        if (drag && drag === e.dataTransfer.getData(mime))
          void place([drag], d);
        else end();
      },
    };
  }
  function touch(task: Task) {
    return {
      onPointerDown: (e: PointerEvent<HTMLSpanElement>) => {
        if (busy || e.pointerType === "mouse" || !e.isPrimary) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(task.id);
        move({ x: e.clientX, y: e.clientY, title: task.title });
      },
      onPointerMove: (e: PointerEvent<HTMLSpanElement>) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        if (e.clientY < 100) window.scrollBy(0, -18);
        else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 18);
        move({ x: e.clientX, y: e.clientY, title: task.title });
        hover(dayAt(e.clientX, e.clientY) ?? "");
      },
      onPointerUp: (e: PointerEvent<HTMLSpanElement>) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const d = dayAt(e.clientX, e.clientY);
        e.currentTarget.releasePointerCapture(e.pointerId);
        void place([task.id], d);
      },
      onPointerCancel: end,
    };
  }
  const panel = (
    <section className="panel queue" aria-label="待安排任务">
      <div className="row">
        <h3>
          <Inbox />
          待安排 <small>{waiting.length}</small>
        </h3>
        <div className="actions">
          {suggestions.trigger}
          <button
            className="icon"
            aria-label="添加待安排任务"
            onClick={() => open({ kind: "task", unscheduled: true })}
          >
            <Plus />
          </button>
        </div>
      </div>
      {canUndo && (
        <div className="placed" role="status">
          <span>
            已排入 {short(last.day)}
            {last.ids.length > 1 ? " · " + last.ids.length + " 项" : ""}
          </span>
          <button disabled={busy} onClick={undo} className="text-btn">
            <Undo2 />
            撤销排期
          </button>
        </div>
      )}
      {waiting.length ? (
        <>
          <p>
            拖到日历，或点右侧按钮排入 <b>{short(date)}</b>
          </p>
          {suggestions.summary}
          {!suggestions.active && (waiting.length > 5 || !!query) && (
            <input
              type="search"
              placeholder="搜索任务或任务组"
              aria-label="搜索待安排任务"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          )}
          <div className="queue-list">
            {visible.map(({ task: t, reason }) => (
              <div
                key={t.id}
                className={"queued-task" + (drag === t.id ? " dragging" : "")}
                draggable={!busy}
                onDragStart={(e) => {
                  e.dataTransfer.setData(mime, t.id);
                  e.dataTransfer.effectAllowed = "move";
                  setDrag(t.id);
                }}
                onDragEnd={end}
              >
                <span className="grip" title="拖到某一天" {...touch(t)}>
                  <GripVertical />
                </span>
                <button
                  className="linebody"
                  onClick={() => open({ kind: "schedule", id: t.id, date })}
                >
                  <strong>{t.title}</strong>
                  <small>
                    {t.importance && (
                      <span>重要性{importanceText[t.importance]} · </span>
                    )}
                    {group.get(t.group)}
                    {t.deadline && (
                      <span className={t.deadline < today ? "late" : ""}>
                        {" "}
                        · {short(t.deadline)}截止
                      </span>
                    )}
                  </small>
                  {reason && <span className="pick-reason">{reason}</span>}
                </button>
                <button
                  className="icon place"
                  disabled={busy}
                  title={"排入 " + short(date)}
                  aria-label={"将 " + t.title + " 安排到 " + date}
                  onClick={() => place([t.id], date)}
                >
                  <CalendarPlus />
                </button>
              </div>
            ))}
            {!visible.length && <small>没有匹配的任务</small>}
          </div>
          {suggestions.active && visible.length > 1 && (
            <button
              className="btn all-picks"
              disabled={busy}
              onClick={() =>
                place(
                  visible.map((v) => v.task.id),
                  date,
                )
              }
            >
              <CalendarPlus />
              将这 {visible.length} 项排入 {short(date)}
            </button>
          )}
        </>
      ) : (
        <button
          className="dashed"
          onClick={() => open({ kind: "task", unscheduled: true })}
        >
          <Plus />
          先记任务，稍后排期
        </button>
      )}
      {finger && (
        <div
          className="drag-preview"
          style={{
            left: Math.max(8, Math.min(finger.x - 80, window.innerWidth - 195)),
            top: Math.max(6, finger.y - 58),
          }}
        >
          {over ? short(over) + " · " : ""}
          {finger.title}
        </div>
      )}
    </section>
  );
  return { target, panel };
}
