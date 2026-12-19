import { ListChecks, Tags } from "lucide-react";
import {
  clock,
  duration,
  linkedItems,
  midnight,
  slices,
  type Log,
} from "./model";
import { useOS } from "./ui";
import "./time.css";

type Part = ReturnType<typeof slices>[number];
export type View = "task" | "tag";
function keys(l: Log, view: View) {
  if (view === "tag") return ["tag:" + (l.tag || "未分类")];
  return l.item ? linkedItems(l) : ["free:" + l.title.trim().toLowerCase()];
}

// Build a single palette across all days, so changing dates preserves colors.
export function palette(logs: Log[], view: View) {
  const colors = new Map<string, string>();
  const hues =
    view === "task"
      ? [221, 164, 32, 268, 343, 192, 86]
      : [265, 178, 18, 214, 329, 146, 45];
  for (const log of logs)
    for (const key of keys(log, view)) {
      if (colors.has(key)) continue;
      const i = colors.size;
      const h =
        (hues[i % hues.length] + Math.floor(i / hues.length) * 23) % 360;
      colors.set(
        key,
        "hsl(" + h + " 70% " + (h > 50 && h < 190 ? 39 : 54) + "%)",
      );
    }
  return colors;
}
export function breakdown(
  items: Part[],
  titles: Map<string, string>,
  view: View,
  colors: Map<string, string>,
) {
  const groups = new Map<
    string,
    { title: string; total: number; color: string }
  >();
  let total = 0;
  let shared = false;
  const segments = items.map((l) => {
    const ids = keys(l, view);
    const ms = l.to - l.from;
    total += ms;
    shared ||= ids.length > 1;
    const linked = ids.map((key) => {
      const title =
        view === "tag" ? l.tag || "未分类" : (titles.get(key) ?? l.title);
      const group = groups.get(key) ?? {
        title,
        total: 0,
        color: colors.get(key)!,
      };
      group.total += ms / ids.length;
      groups.set(key, group);
      return group;
    });
    const bands = linked.map(
      (g, i) =>
        g.color +
        " " +
        (100 * i) / ids.length +
        "% " +
        (100 * (i + 1)) / ids.length +
        "%",
    );
    return {
      ...l,
      label: linked.map((g) => g.title).join("、"),
      paint:
        linked.length === 1
          ? linked[0].color
          : "linear-gradient(to bottom," + bands.join(",") + ")",
    };
  });
  return {
    total,
    segments,
    shared,
    parts: [...groups.values()]
      .sort((a, b) => b.total - a.total)
      .map((g) => ({ ...g, percent: total ? (100 * g.total) / total : 0 })),
  };
}
export function TimeChart({
  data,
  view,
  change,
  compact,
}: {
  data: ReturnType<typeof breakdown>;
  view: View;
  change: (v: View) => void;
  compact: boolean;
}) {
  const { date, open } = useOS();
  const { segments, parts, total, shared } = data;
  const time = midnight(date);
  return (
    <section
      className={"time-chart" + (compact ? " mini" : "")}
      aria-label="每日时间分布"
    >
      <div className="time-controls">
        {!compact && (
          <h3>{view === "tag" ? "标签用时占比" : "任务用时占比"}</h3>
        )}
        <div className="time-views" role="group" aria-label="用时视图">
          <button aria-pressed={view === "task"} onClick={() => change("task")}>
            <ListChecks />
            任务视图
          </button>
          <button aria-pressed={view === "tag"} onClick={() => change("tag")}>
            <Tags />
            标签视图
          </button>
        </div>
      </div>
      <div className="day-track">
        {segments.map((x) => {
          const text =
            (x.title === x.label ? x.title : x.title + " · " + x.label) +
            " · " +
            clock(x.from) +
            "–" +
            (x.to === time + 86400000 ? "24:00" : clock(x.to)) +
            " · " +
            duration(x.to - x.from);
          return (
            <button
              key={x.id}
              aria-label={text}
              title={text}
              onClick={() => open({ kind: "activity", id: x.id })}
              style={{
                background: x.paint,
                left: (100 * (x.from - time)) / 86400000 + "%",
                width: (100 * (x.to - x.from)) / 86400000 + "%",
              }}
            />
          );
        })}
      </div>
      <div className="ticks">
        {[0, 6, 12, 18, 24].map((n) => (
          <small key={n}>
            {String(n).padStart(2, "0")}
            {!compact && ":00"}
          </small>
        ))}
      </div>
      {!compact && !!parts.length && (
        <>
          <div className="shares">
            {parts.map((g, i) => (
              <div className="share" key={i}>
                <i style={{ background: g.color }} />
                <span>{g.title}</span>
                <div>
                  <b style={{ width: g.percent + "%", background: g.color }} />
                </div>
                <time>{duration(g.total)}</time>
                <strong>{g.percent.toFixed(1)}%</strong>
              </div>
            ))}
          </div>
          <small>
            {shared && "多任务按时长均分。同一色带中的颜色代表同时关联的任务。"}
            全天未记录 {duration(Math.max(0, 86400000 - total))}（含未到时间）
          </small>
        </>
      )}
    </section>
  );
}
