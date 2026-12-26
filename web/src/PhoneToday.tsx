import { AIProgress } from "./AIProgress";
import { useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Clock3,
  CalendarCheck,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Coffee,
  Focus,
  Hourglass,
  Lightbulb,
  Plus,
  RefreshCw,
  Sparkles,
  Timer,
  Zap,
} from "lucide-react";
import {
  add,
  elapsed,
  quadrant,
  short,
  toggle,
  weekday,
  weekStart,
  type Row,
} from "./model";
import { useNow, useOS } from "./ui";
import { Sheet } from "./Phone";
import { DayReview } from "./DayReview";

function DateStrip({ done, total }: { done: number; total: number }) {
  const { date, setDate, today } = useOS();
  const start = weekStart(date);
  const finger = useRef<{ x: number; y: number } | null>(null);
  const percent = total ? Math.round((100 * done) / total) : 0;
  return (
    <>
      <header className="phone-heading">
        <div>
          <label className="phone-date">
            {short(date)} · 星期{weekday(date)} <ChevronDown />
            <input
              type="date"
              aria-label="选择日期"
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
            />
          </label>
          <h1>
            {today === date ? "今日任务" : "当日任务"}
            {today !== date && (
              <button onClick={() => setDate(today)}>回今天</button>
            )}
          </h1>
        </div>
        <div
          className="phone-progress"
          aria-label={"已完成 " + done + " / " + total}
        >
          <span>
            <b>
              {done}
              <small> / {total}</small>
            </b>
            <small>已完成</small>
          </span>
          <div>
            <svg viewBox="0 0 40 40" aria-hidden="true">
              <circle cx="20" cy="20" r="17" />
              {percent > 0 && (
                <circle
                  cx="20"
                  cy="20"
                  r="17"
                  pathLength={100}
                  strokeDasharray={percent + " 100"}
                />
              )}
            </svg>
            <strong>{percent}%</strong>
          </div>
        </div>
      </header>
      <div
        className="phone-week"
        aria-label="本周日期"
        onTouchStart={(e) => {
          const t = e.touches[0];
          finger.current =
            e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
        }}
        onTouchCancel={() => (finger.current = null)}
        onTouchEnd={(e) => {
          const from = finger.current,
            t = e.changedTouches[0];
          finger.current = null;
          if (!from || !t) return;
          const dx = t.clientX - from.x;
          if (
            Math.abs(dx) > 45 &&
            Math.abs(dx) > Math.abs(t.clientY - from.y) * 1.5
          )
            setDate(add(date, dx > 0 ? -7 : 7));
        }}
      >
        {Array.from({ length: 7 }, (_, i) => add(start, i)).map((d) => (
          <button
            key={d}
            aria-label={d + (d === today ? " 今天" : "")}
            aria-pressed={d === date}
            className={d === today ? "is-today" : ""}
            onClick={() => setDate(d)}
          >
            <span>{weekday(d)}</span>
            <b>{Number(d.slice(-2))}</b>
          </button>
        ))}
      </div>
    </>
  );
}
function Task({
  item,
  full,
  close,
}: {
  item: Row;
  full?: boolean;
  close: () => void;
}) {
  const { date, today, busy, open, save } = useOS();
  const r = item;
  return (
    <div className={"phone-task" + (r.done ? " completed" : "")}>
      <button
        role="checkbox"
        disabled={busy || (r.recurring && date > today)}
        aria-checked={r.done}
        aria-label={(r.done ? "撤销完成 " : "完成 ") + r.title}
        onClick={() => save((b) => toggle(b, r.id, date))}
      >
        <span>{r.done && <Check />}</span>
      </button>
      <button
        aria-label={"调整 " + r.title}
        onClick={() => {
          close();
          open({ kind: "row", id: r.id, date });
        }}
      >
        <span>{r.title}</span>
        {full && (
          <small>
            {[r.time, r.caption, r.deadline && short(r.deadline) + "截止"]
              .filter(Boolean)
              .join(" · ")}
          </small>
        )}
      </button>
      {full && <ChevronRight />}
    </div>
  );
}
const symbols = [Zap, Focus, Hourglass, Coffee];
const hints = ["优先处理", "提前规划", "尽快处理", "有空再做"];
function Tile({
  index,
  list,
  hidden,
}: {
  index: number;
  list: Row[];
  hidden: number;
}) {
  const { date, open } = useOS();
  const [detail, expand] = useState(false);
  const close = () => expand(false);
  const create = () => {
    close();
    open({ kind: "task", q: index, date });
  };
  const Icon = symbols[index];
  const name = quadrant[index];
  return (
    <section className={"phone-tile tone-" + index} aria-label={name}>
      <button
        className="tile-title"
        onClick={() => expand(true)}
        aria-label={"查看" + name + "，" + list.length + "项"}
      >
        <Icon />
        <strong>{name}</strong>
        <span>{list.length}</span>
      </button>
      {list.length === 0 ? (
        <button
          className="tile-empty"
          onClick={create}
          aria-label={"添加" + name + "任务"}
        >
          <span className="tile-symbol">{hidden ? <Check /> : <Plus />}</span>
          <b>{hidden ? "已完成 " + hidden + " 项" : "添加任务"}</b>
          <small>{hidden ? "继续添加" : hints[index]}</small>
        </button>
      ) : (
        <>
          <div className="tile-rows">
            {list.slice(0, 2).map((item) => (
              <Task key={item.id} item={item} close={close} />
            ))}
          </div>
          <div className="tile-foot">
            <button aria-label={"添加" + name + "任务"} onClick={create}>
              <Plus />
              {list.length <= 2 && "添加"}
            </button>
            {list.length > 2 && (
              <button onClick={() => expand(true)}>
                另 {list.length - 2} 项 <ChevronRight />
              </button>
            )}
          </div>
        </>
      )}
      {detail && (
        <Sheet title={name} close={close}>
          <div className="sheet-tasks">
            {list.length === 0 && (
              <p>
                {hidden
                  ? "已隐藏 " + hidden + " 项已完成任务"
                  : "这一天还没有" + name + "的任务"}
              </p>
            )}
            {list.map((item) => (
              <Task key={item.id} full item={item} close={close} />
            ))}
          </div>
          <button className="primary sheet-add" onClick={create}>
            <Plus />
            添加任务
          </button>
        </Sheet>
      )}
    </section>
  );
}
function Tools({ habits, checked }: { habits: number; checked: number }) {
  const { board, go, open } = useOS(),
    now = useNow();
  const timer = board.logs.find((l) => !l.end);
  return (
    <>
      <div className="phone-actions">
        <button onClick={() => open({ kind: "activity" })}>
          <Timer />
          {timer ? "计时中" : "记录时间"}
        </button>
        <button onClick={() => open({ kind: "idea" })}>
          <Lightbulb />
          速记
        </button>
        <button onClick={() => go("habits")}>
          <CalendarCheck />
          打卡{habits ? " " + checked + "/" + habits : ""}
        </button>
      </div>
      {timer && (
        <button
          className="phone-running"
          onClick={() => open({ kind: "activity" })}
        >
          <i />
          <span>{timer.title}</span>
          <b>{elapsed(now - timer.start)}</b>
          <ChevronRight />
        </button>
      )}
    </>
  );
}

type Props = {
  items: Row[];
  priority: (r: Row) => number;
  hide: boolean;
  toggleHide: () => void;
  resort: () => void;
  thinking: boolean;
  received: number;
  ai: boolean;
  habits: ReactNode;
  timeline: ReactNode;
};
export function PhoneToday({
  items,
  priority,
  hide,
  toggleHide,
  resort,
  thinking,
  received,
  ai,
  habits,
  timeline,
}: Props) {
  const { date, go, settings, sorting } = useOS();
  const daily = items.filter((r) => r.daily);
  const done = items.filter((r) => r.done).length;
  return (
    <>
      <DateStrip total={items.length} done={done} />
      <div className="phone-filters">
        <h2>四象限</h2>
        <button className="phone-ai" onClick={resort} disabled={thinking}>
          {thinking ? <RefreshCw className="spin" /> : <Sparkles />}
          {thinking
            ? "分类中" + (received ? " " + received : "")
            : ai
              ? "AI 已分类"
              : settings.configured
                ? "AI 分类"
                : "配置 AI"}
        </button>
        <button aria-pressed={hide} onClick={toggleHide}>
          {hide ? <Check /> : <CircleDashed />}
          {hide ? "显示全部" : "隐藏已完成"}
        </button>
      </div>
      {thinking && sorting && <AIProgress label={sorting.phase} />}
      <div className="phone-matrix" role="group" aria-label="四象限任务">
        {quadrant.map((_, index) => {
          const part = items
            .filter((r) => priority(r) === index)
            .sort((a, b) => Number(a.done) - Number(b.done));
          const list = hide ? part.filter((r) => !r.done) : part;
          return (
            <Tile
              key={date + ":" + index}
              index={index}
              list={list}
              hidden={part.length - list.length}
            />
          );
        })}
      </div>
      <Tools
        habits={daily.length}
        checked={daily.filter((r) => r.done).length}
      />
      {daily.length > 0 && (
        <section className="panel phone-below">
          <button onClick={() => go("habits")}>
            <CalendarCheck />
            每日打卡
            <ArrowRight />
          </button>
          {habits}
        </section>
      )}
      <section className="panel phone-below">
        <button onClick={() => go("timeline")}>
          <Clock3 />
          时间线
          <ArrowRight />
        </button>
        {timeline}
      </section>
      <DayReview key={date} />
    </>
  );
}
