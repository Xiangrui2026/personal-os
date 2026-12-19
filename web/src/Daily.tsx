import { PhoneToday } from "./PhoneToday";
import { DayReview } from "./DayReview";
import { TimeChart } from "./TimeChart";
import { RichView } from "./Markdown";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  CalendarCheck,
  CalendarClock,
  Check,
  ChevronRight,
  CircleDashed,
  Clock3,
  Flag,
  GripVertical,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  Repeat2,
  Sparkles,
  Timer,
  X,
  Zap,
  Focus,
  Hourglass,
  Coffee,
} from "lucide-react";
import { aiRequest } from "./api";
import {
  add,
  clock,
  duration,
  elapsed,
  habitRows,
  importanceText,
  midnight,
  quadrant,
  rank,
  rows,
  short,
  slices,
  tick,
  toggle,
  weekday,
  type Row,
} from "./model";
import { Checkbox, DateNav, Empty, Section, useOS, useNow } from "./ui";

export function TaskLine({ r, dense = false }: { r: Row; dense?: boolean }) {
  const { open, date, save, today, busy } = useOS();
  return (
    <div
      className={"taskline" + (r.done ? " finished" : "")}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("os-item", r.id);
      }}
    >
      <Checkbox
        on={r.done}
        disabled={busy || (r.recurring && date > today)}
        label={(r.done ? "撤销完成 " : "完成 ") + r.title}
        toggle={() => save((b) => toggle(b, r.id, date))}
      />
      <button
        className="linebody"
        onClick={() => open({ kind: "row", id: r.id, date })}
      >
        <strong>{r.title}</strong>
        <div className="meta">
          {r.importance && <span>重要性{importanceText[r.importance]}</span>}
          {r.time && (
            <span>
              <Clock3 />
              {r.time}
            </span>
          )}
          <span>
            {r.recurring && <Repeat2 />}
            {r.caption}
          </span>
          {r.deadline && !r.done && r.deadline <= date && (
            <span className="late">
              <Flag />
              {date === r.deadline ? "当天截止" : short(r.deadline) + " 截止"}
            </span>
          )}
        </div>
      </button>
      <button
        className="icon ellipsis"
        aria-label={"调整 " + r.title}
        title="调整象限与安排"
        onClick={() =>
          open({
            kind: dense && r.isTask ? "schedule" : "row",
            id: r.id,
            date,
          })
        }
      >
        {dense ? <CalendarClock /> : <MoreHorizontal />}
      </button>
    </div>
  );
}
function HabitList({ compact = false }: { compact?: boolean }) {
  const { board, date, open, today, save } = useOS();
  const list = habitRows(board, date, !compact);
  const skipped = board.ticks.filter(
    (t) => t.date === date && t.status === "skip",
  );
  return (
    <div className="habitlist">
      {list.map((r) => {
        const drop = skipped.some((t) => t.habit === r.id);
        return (
          <div className={"habit" + (r.done ? " finished" : "")} key={r.id}>
            <Checkbox
              on={r.done}
              label={"打卡 " + r.title}
              disabled={drop || date > today}
              toggle={() =>
                save(
                  (b) => toggle(b, r.id, date),
                  r.done ? "已撤销打卡" : "打卡成功",
                )
              }
            />
            <button
              className="linebody"
              onClick={() =>
                open({ kind: r.isTask ? "task" : "habit", id: r.id, date })
              }
            >
              <strong>{r.title}</strong>
              {!compact && (
                <small>
                  {drop
                    ? "当日已移出，未打卡"
                    : r.done
                      ? "当日已打卡"
                      : r.isTask
                        ? "关联循环任务"
                        : "每日重复"}
                </small>
              )}
            </button>
            {r.time && <time>{r.time}</time>}
            {drop ? (
              <button
                className="text-btn"
                onClick={() => save((b) => tick(b, r.id, date, null))}
              >
                恢复
              </button>
            ) : (
              <button
                className="icon"
                aria-label={"移出当天 " + r.title}
                title="仅移出当天，不打卡"
                onClick={() =>
                  save(
                    (b) => tick(b, r.id, date, "skip"),
                    "已移出当天，其他日期不变",
                  )
                }
              >
                <X />
              </button>
            )}
            {!compact && !r.isTask && (
              <button
                className="text-btn"
                onClick={() =>
                  save((b) => {
                    b.habits.find((h) => h.id === r.id)!.until = add(date, 1);
                  }, "已停止后续重复")
                }
              >
                此后停用
              </button>
            )}
          </div>
        );
      })}
      {!list.length && (
        <button className="dashed" onClick={() => open({ kind: "habit" })}>
          <Plus />
          添加每日打卡
        </button>
      )}
    </div>
  );
}
export function Habits() {
  const { board, open, date, save } = useOS();
  const past = board.habits.filter((h) => h.until && h.until <= date);
  return (
    <>
      <Section
        title="每日打卡"
        subtitle="每天自动加入日程，移出仅对所选日期生效。"
      >
        <DateNav />
        <button className="primary" onClick={() => open({ kind: "habit" })}>
          <Plus />
          新建打卡
        </button>
      </Section>
      <section className="panel wide">
        <h2>
          {short(date)} · 周{weekday(date)}
        </h2>
        <HabitList />
        {past.length > 0 && (
          <>
            <h3>已停用</h3>
            {past.map((h) => (
              <div className="habit" key={h.id}>
                {h.title}
                <span className="spacer" />
                <button
                  className="text-btn"
                  onClick={() =>
                    save((b) => {
                      b.habits.find((v) => v.id === h.id)!.until = null;
                    })
                  }
                >
                  恢复重复
                </button>
              </div>
            ))}
          </>
        )}
      </section>
    </>
  );
}
function TimelineBody({ compact = false }: { compact?: boolean }) {
  const { board, date, open } = useOS(),
    now = useNow();
  const items = slices(board, date, now);
  return (
    <div className="records">
      {compact && items.length > 0 && <TimeChart items={items} compact />}
      {items.slice(0, compact ? 3 : items.length).map((l) => (
        <button
          className="record"
          key={l.id}
          onClick={() => open({ kind: "activity", id: l.id })}
        >
          <time>{clock(l.from)}</time>
          <i className={l.live ? "pulse" : ""} />
          <div>
            <strong>{l.title}</strong>
            {l.start < l.from && <small>跨日接续</small>}
            {!compact && (
              <small>
                {clock(l.from)} –{" "}
                {l.live
                  ? "现在"
                  : l.to === midnight(add(date, 1))
                    ? "24:00"
                    : clock(l.to)}
              </small>
            )}
            {!compact && l.note && <RichView value={l.note} />}
          </div>
          <span>
            {l.live ? elapsed(now - l.from) : duration(l.to - l.from)}
          </span>
        </button>
      ))}
      {!items.length &&
        (compact ? (
          <button className="dashed" onClick={() => open({ kind: "activity" })}>
            <Play />
            记录正在做的事
          </button>
        ) : (
          <Empty title="这一天还没有时间记录">
            随时点「记录时间」开始计时或写随笔。
          </Empty>
        ))}
    </div>
  );
}
export function Timeline() {
  const { date, board, open } = useOS(),
    now = useNow();
  const items = slices(board, date, now);
  return (
    <>
      <Section title="时间线" subtitle="按实际起止时间记录每段活动。">
        <DateNav />
        <button className="primary" onClick={() => open({ kind: "activity" })}>
          <Timer />
          当前活动
        </button>
      </Section>
      <section className="panel wide">
        <div className="row">
          <h2>
            {short(date)} · 周{weekday(date)}
          </h2>
          <span className="muted">
            累计 {duration(items.reduce((n, x) => n + x.to - x.from, 0))}
          </span>
        </div>
        <TimeChart items={items} />
        <TimelineBody />
      </section>
    </>
  );
}

function Summary({ items }: { items: Row[] }) {
  const { date, today, go, open } = useOS();
  const complete = items.filter((r) => r.done).length,
    ratio = items.length ? Math.round((100 * complete) / items.length) : 0;
  const habits = items.filter((r) => r.daily);
  return (
    <aside className="rail">
      <div className="progress-card">
        <div>
          <small>{date === today ? "今日" : "当日"}进度</small>
          <div>
            <b>{complete}</b>
            <span> / {items.length} 项</span>
          </div>
          <p>
            {!items.length
              ? "开始安排这一天"
              : complete === items.length
                ? "全部完成，辛苦了！"
                : "还有 " + (items.length - complete) + " 项待完成"}
          </p>
        </div>
        <div
          className="ring"
          style={{
            background: "conic-gradient(#2a68ed " + ratio + "%,#dce6fb 0)",
          }}
        >
          <strong>{ratio}%</strong>
        </div>
      </div>
      <section className="panel">
        <div className="row">
          <h3>
            <CalendarCheck />
            每日打卡{" "}
            <small>
              {habits.filter((r) => r.done).length}/{habits.length}
            </small>
          </h3>
          <button
            className="icon"
            aria-label="添加打卡"
            onClick={() => open({ kind: "habit" })}
          >
            <Plus />
          </button>
        </div>
        <HabitList compact />
        <button className="text-btn more" onClick={() => go("habits")}>
          管理打卡
          <ChevronRight />
        </button>
      </section>
      <section className="panel">
        <div className="row">
          <h3>
            <Clock3 />
            时间线
          </h3>
          <button
            className="icon"
            aria-label="查看时间线"
            onClick={() => go("timeline")}
          >
            <ArrowUpRight />
          </button>
        </div>
        <TimelineBody compact />
      </section>
    </aside>
  );
}

const quadIcons = [Zap, Focus, Hourglass, Coffee];
export function Daily() {
  const {
    phone,
    board: b,
    date,
    today,
    save,
    open,
    go,
    settings,
    notice,
  } = useOS();
  const items = useMemo(() => rows(b, date, false, today), [b, date, today]);
  const [picked, set] = useState<{ signature: string; answer: number[] }>(),
    [hide, filter] = useState(false),
    [thinking, wait] = useState(false),
    [received, count] = useState(0),
    [error, failed] = useState("");
  const [drag, over] = useState(-1);
  const signature = JSON.stringify({
    date,
    items: items
      .map(({ id, daily, title, deadline, importance }) => ({
        id,
        daily,
        title,
        deadline,
        importance,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
  const all = JSON.parse(signature).items as Row[];
  const sort = async (force: boolean, valid: () => boolean = () => true) => {
    if (!items.length) {
      notice("先添加任务或打卡");
      return;
    }
    if (!settings.configured) {
      go("settings");
      return;
    }
    wait(true);
    count(0);
    failed("");
    try {
      const answer = await aiRequest<number[]>(
        "classify",
        {
          ...JSON.parse(signature),
          force,
        },
        (event) => {
          if (valid() && event.type === "progress") count(event.count);
        },
      );
      if (valid()) {
        set({ signature, answer });
        if (force) notice("分类已更新，保留手动调整");
      }
    } catch (e) {
      if (valid()) failed((e as Error).message);
    } finally {
      if (valid()) wait(false);
    }
  };
  useEffect(() => {
    let valid = true;
    wait(false);
    failed("");
    if (
      settings.configured &&
      settings.config.autoSort &&
      items.length &&
      today === date
    ) {
      const t = setTimeout(() => sort(false, () => valid), 700);
      return () => {
        clearTimeout(t);
        valid = false;
      };
    }
  }, [signature, settings, today]);
  const ai = picked?.signature === signature;
  const byId = new Map(all.map((r, i) => [r.id, picked?.answer[i]]));
  const manual = new Map(
    b.choices.filter((c) => c.date === date).map((c) => [c.item, c.q]),
  );
  const priority = (r: Row) =>
    manual.get(r.id) ??
    (ai ? byId.get(r.id) : undefined) ??
    (r.importance === "low" ? 2 : 0) +
      (r.deadline && r.deadline <= date ? 0 : 1);
  if (phone)
    return (
      <PhoneToday
        items={items}
        priority={priority}
        hide={hide}
        toggleHide={() => filter(!hide)}
        resort={() => (settings.configured ? sort(true) : go("settings"))}
        thinking={thinking}
        received={received}
        ai={ai}
        error={error}
        habits={<HabitList compact />}
        timeline={<TimelineBody compact />}
      />
    );
  return (
    <>
      <Section
        title={date === today ? "今天" : short(date) + " · 周" + weekday(date)}
        subtitle={
          <span className="subtitle-date">
            {date.slice(0, 4)} 年 · {short(date)} · 星期{weekday(date)}
          </span>
        }
      >
        <DateNav />
        <button className="primary" onClick={() => open({ kind: "task" })}>
          <Plus />
          新建任务
        </button>
      </Section>
      <div className="work">
        <div className="matrix">
          <div className="tools-row">
            <h2>四象限</h2>
            <button
              title={
                settings.configured
                  ? "重新分类，保留手动调整"
                  : "前往配置 AI 服务"
              }
              className="ai-action"
              disabled={thinking}
              onClick={() => sort(true)}
            >
              {thinking ? <RefreshCw className="spin" /> : <Sparkles />}
              {thinking
                ? received
                  ? "分类中 · " + received
                  : "分类中"
                : ai
                  ? "AI 已分类"
                  : settings.configured
                    ? "AI 分类"
                    : "配置 AI"}
            </button>
            {!ai && !thinking && <small className="rule">规则预排</small>}
            <span className="spacer" />
            <button className="hide" onClick={() => filter(!hide)}>
              {hide ? <Check /> : <CircleDashed />}
              {hide ? "显示全部" : "隐藏已完成"}
            </button>
          </div>
          {error && <div className="warning">{error}，已保留当前分类。</div>}
          <div className="quadrants">
            {quadrant.map((name, i) => {
              const list = items.filter(
                (r) => priority(r) === i && (!hide || !r.done),
              );
              const Icon = quadIcons[i];
              return (
                <section
                  key={i}
                  className={
                    "panel quadrant q" + i + (drag === i ? " hovered" : "")
                  }
                  onDragOver={(e) => {
                    e.preventDefault();
                    over(i);
                  }}
                  onDragLeave={() => over(-1)}
                  onDrop={(e) => {
                    over(-1);
                    const key = e.dataTransfer.getData("os-item");
                    if (items.some((r) => r.id === key))
                      save(
                        (b) => rank(b, key, date, i),
                        "已移至「" + name + "」",
                      );
                  }}
                >
                  <div className="row">
                    <h3>
                      <span className="qicon">
                        <Icon />
                      </span>
                      {name}
                      <small>{list.length}</small>
                    </h3>
                    <button
                      className="icon"
                      aria-label={"添加" + name + "任务"}
                      onClick={() => open({ kind: "task", q: i })}
                    >
                      <Plus />
                    </button>
                  </div>
                  {list.map((r) => (
                    <TaskLine key={r.id} r={r} />
                  ))}
                  {!list.length && (
                    <button
                      className="vacant"
                      onClick={() => open({ kind: "task", q: i })}
                    >
                      <Plus />
                      添加任务
                    </button>
                  )}
                </section>
              );
            })}
          </div>
          <small className="hint">
            <GripVertical />
            拖动任务或点开详情调整象限，手动选择会保留。
          </small>
        </div>
        <Summary items={items} />
      </div>
      <DayReview key={date} />
    </>
  );
}
