import { clock, duration, midnight, slices, type Log } from "./model";
import { useOS } from "./ui";
import "./time.css";

type Part = ReturnType<typeof slices>[number];
function groupId(l: Log) {
  return l.item ?? "free:" + l.title.trim().toLowerCase();
}

export function breakdown(items: Part[], titles = new Map<string, string>()) {
  const groups = new Map<
    string,
    { title: string; total: number; color: string }
  >();
  const used = new Set<number>();
  let total = 0;
  for (const l of [...items].reverse()) {
    const key = groupId(l);
    if (!groups.has(key)) {
      let hue = Array.from(key).reduce(
        (h, c) => (h * 31 + c.charCodeAt(0)) % 360,
        0,
      );
      for (let i = 0; i < 12 && used.has(Math.floor(hue / 30)); i++)
        hue = (hue + 150) % 360;
      used.add(Math.floor(hue / 30));
      groups.set(key, {
        title: titles.get(key) ?? l.title,
        total: 0,
        color: "hsl(" + hue + " 65% 46%)",
      });
    }
    const ms = l.to - l.from;
    groups.get(key)!.total += ms;
    total += ms;
  }
  return {
    total,
    groups,
    parts: [...groups.values()]
      .sort((a, b) => b.total - a.total)
      .map((g) => ({ ...g, percent: total ? (100 * g.total) / total : 0 })),
  };
}
export function TimeChart({
  items,
  compact = false,
}: {
  items: Part[];
  compact?: boolean;
}) {
  const { date, open, board } = useOS();
  const { groups, parts, total } = breakdown(
    items,
    new Map([...board.tasks, ...board.habits].map((t) => [t.id, t.title])),
  );
  const time = midnight(date);
  return (
    <section
      className={"time-chart" + (compact ? " mini" : "")}
      aria-label="每日时间分布"
    >
      <div className="day-track">
        {items.map((x) => {
          const text =
            x.title +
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
                background: groups.get(groupId(x))!.color,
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
          <div className="row">
            <h3>任务用时占比</h3>
            <small>占已记录时间的比例</small>
          </div>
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
            全天未记录 {duration(Math.max(0, 86400000 - total))}（含未到时间）
          </small>
        </>
      )}
    </section>
  );
}
