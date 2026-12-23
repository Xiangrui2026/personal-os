import { DesktopAction } from "./DesktopTools";
import { useCalendarQueue } from "./CalendarQueue";
import { useMemo, useState } from "react";
import { GoalOverview, planOverview, type GroupSummary } from "./GoalOverview";
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Flag,
  Folder,
  Layers,
  LayoutGrid,
  Pencil,
  Plus,
  Target,
} from "lucide-react";
import {
  add,
  importanceText,
  unscheduled,
  inRange,
  statusFor,
  month,
  plain,
  rows,
  short,
  toggle,
  weekday,
  weekStart,
} from "./model";
import { Checkbox, Empty, Progress, Section, useOS } from "./ui";
import { TaskLine } from "./Daily";
import { RichView } from "./Markdown";

function GroupCard({ row }: { row: GroupSummary }) {
  const { board, open, today, save } = useOS();
  const { group, goal, items, done } = row;
  return (
    <section className="panel group" data-tone={goal?.tone}>
      <div className="row">
        <small className="group-origin">
          {goal ? <Flag aria-hidden="true" /> : <Folder aria-hidden="true" />}
          {goal?.title ?? "独立任务组"}
        </small>
        <button
          className="icon"
          aria-label={"编辑任务组 " + group.title}
          onClick={() => open({ kind: "group", id: group.id })}
        >
          <Pencil />
        </button>
      </div>
      <div className="row">
        <h2>{group.title}</h2>
        {items.length > 0 && (
          <span>
            {done} / {items.length}
          </span>
        )}
      </div>
      {items.length > 0 && <Progress done={done} total={items.length} />}
      {items.map((t) => (
        <div className={"taskline" + (t.done ? " finished" : "")} key={t.id}>
          <Checkbox
            on={t.done}
            disabled={
              !!t.repeat &&
              ((!inRange(t.repeat, today) &&
                !board.plans.some(
                  (p) => p.task === t.id && p.date === today,
                )) ||
                statusFor(board, t.id, today) === "skip")
            }
            label={"完成 " + t.title}
            toggle={() => save((b) => toggle(b, t.id, today))}
          />
          <button
            className="linebody"
            onClick={() => open({ kind: "task", id: t.id })}
          >
            <strong>{t.title}</strong>
            <div className="meta">
              {t.importance && (
                <span>重要性{importanceText[t.importance]}</span>
              )}
              {t.deadline && (
                <span className={t.deadline < today && !t.done ? "late" : ""}>
                  <Flag />
                  {t.deadline} 截止
                </span>
              )}
              {t.repeat ? (
                <span>{t.repeat.check ? "每日打卡" : "每日循环"}</span>
              ) : (
                !t.done && (
                  <span>
                    {board.plans.find((p) => p.task === t.id)?.date ?? "待安排"}
                  </span>
                )
              )}
            </div>
          </button>
          <button
            className="icon"
            aria-label={"安排 " + t.title}
            onClick={() => open({ kind: "schedule", id: t.id })}
          >
            <CalendarPlus />
          </button>
        </div>
      ))}
      <button
        className={items.length ? "text-btn more" : "text-btn group-first-task"}
        onClick={() => open({ kind: "task", parent: group.id, goal: goal?.id })}
      >
        <Plus />
        添加任务
      </button>
    </section>
  );
}

export function Plans() {
  const { board: b, open, today, go } = useOS();
  const waiting = unscheduled(b).length;
  const [selected, select] = useState<string | null>();
  const { goals, groups, completed } = useMemo(
    () => planOverview(b, today),
    [b, today],
  );
  const filter = goals.find((g) => g.id === selected);
  const independent = groups.filter((row) => !row.goal);
  const [query, search] = useState("");
  const key = query.trim().toLowerCase();
  const scope = filter
    ? groups.filter((row) => row.goal === filter)
    : selected === null
      ? independent
      : groups;
  const visible = scope.filter(
    (r) =>
      !key ||
      [r.goal?.title, r.group.title, ...r.items.map((t) => t.title)].some(
        (name) => name?.toLowerCase().includes(key),
      ),
  );
  const matches = key
    ? goals.filter(
        (g) =>
          g.title.toLowerCase().includes(key) ||
          visible.some((r) => r.goal === g),
      )
    : goals;
  const createGroup = () => open({ kind: "group", parent: filter?.id });
  const options = [
    {
      name: "全部任务组",
      count: groups.length,
      current: !filter && selected !== null,
      icon: LayoutGrid,
      value: undefined,
    },
    {
      name: "独立任务组",
      count: independent.length,
      current: selected === null,
      icon: Folder,
      value: null,
    },
  ];
  return (
    <div className="plans">
      <Section
        title="目标与任务"
        subtitle={
          `${goals.length} 个目标 · ${groups.length} 个任务组` +
          (b.tasks.length ? ` · ${completed}/${b.tasks.length} 项完成` : "") +
          (b.tasks.some((t) => t.repeat) ? "（循环任务按今天统计）" : "")
        }
      >
        <button className="btn" onClick={() => open({ kind: "goal" })}>
          <Target />
          新建目标
        </button>
        <button className="btn" onClick={createGroup}>
          <Layers />
          新建任务组
        </button>
        <button
          className="primary"
          onClick={() =>
            open({
              kind: "task",
              parent: visible[0]?.group.id ?? "",
              goal: filter?.id,
            })
          }
        >
          <Plus />
          新建任务
        </button>
      </Section>
      {(groups.length > 5 || goals.length > 4 || query) && (
        <input
          className="plan-search"
          type="search"
          placeholder="搜索目标、任务组或任务"
          aria-label="搜索目标、任务组或任务"
          value={query}
          onChange={(e) => {
            search(e.target.value);
            select(undefined);
          }}
        />
      )}
      <GoalOverview goals={matches} selected={filter?.id} select={select} />
      <div className="plan-toolbar">
        <div className="plan-scopes" role="group" aria-label="任务组范围">
          {options.map(({ name, count, current, icon: Icon, value }) => (
            <button
              key={name}
              aria-label={name}
              aria-pressed={current}
              aria-controls="plan-groups"
              onClick={() => select(value)}
            >
              <Icon aria-hidden="true" />
              {name}
              <span>{count}</span>
            </button>
          ))}
        </div>
        {waiting > 0 && (
          <button className="queue-jump" onClick={() => go("calendar")}>
            <CalendarPlus />
            待安排 · {waiting}
          </button>
        )}
      </div>
      <div id="plan-groups">
        {filter && (
          <section className="panel goal-focus" data-tone={filter.tone}>
            <div className="row">
              <h2>
                <Flag aria-hidden="true" />
                {filter.title}
              </h2>
              <button
                className="btn"
                onClick={() => open({ kind: "goal", id: filter.id })}
              >
                <Pencil />
                编辑目标
              </button>
            </div>
            {plain(filter.body).trim() && <RichView value={filter.body} />}
          </section>
        )}
        <div className="groups">
          {visible.map((row) => (
            <GroupCard key={row.group.id} row={row} />
          ))}
        </div>
        {!visible.length && key && <p>没有匹配的任务组</p>}
        {!visible.length && !key && (
          <Empty
            title={selected === null ? "还没有独立任务组" : "还没有任务组"}
            icon={<Layers />}
          >
            {filter
              ? "先为这个目标创建一个任务组，再添加具体任务。"
              : selected === null
                ? "不属于任何目标的任务组会显示在这里。"
                : "任务组可以独立存在，也可以放在一个目标下。"}
            <button className="btn" onClick={createGroup}>
              <Plus />
              创建任务组
            </button>
          </Empty>
        )}
      </div>
    </div>
  );
}

export function Calendar() {
  const { board, date, today, setDate, open } = useOS();
  const queue = useCalendarQueue();
  const first = weekStart(date.slice(0, 7) + "-01");
  const count = add(first, 34) < month(date, 1) ? 42 : 35;
  const items = rows(board, date, true);
  return (
    <>
      <Section title="日历" subtitle="按天安排任务，排期不会改变截止日期。">
        <DesktopAction action="agenda" />
        <button className="btn" onClick={() => open({ kind: "task" })}>
          <Plus />
          新建任务
        </button>
        <button className="primary" onClick={() => open({ kind: "schedule" })}>
          <CalendarPlus />
          安排任务
        </button>
      </Section>
      <div className="calendar">
        <section className="panel month">
          <div className="row">
            <h2>
              {date.slice(0, 4)} 年 {+date.slice(5, 7)} 月
            </h2>
            <div className="actions">
              <button
                className="icon"
                aria-label="上月"
                onClick={() => setDate(month(date, -1))}
              >
                <ChevronLeft />
              </button>
              <button className="btn" onClick={() => setDate(today)}>
                今天
              </button>
              <button
                className="icon"
                aria-label="下月"
                onClick={() => setDate(month(date, 1))}
              >
                <ChevronRight />
              </button>
            </div>
          </div>
          <div className="grid">
            {[..."一二三四五六日"].map((v) => (
              <small key={v}>周{v}</small>
            ))}
            {Array.from({ length: count }, (_, i) => {
              const d = add(first, i),
                tasks = rows(board, d, true);
              return (
                <button
                  className={
                    "day" +
                    (date === d ? " selected" : "") +
                    (d === today ? " today" : "") +
                    (d.slice(0, 7) !== date.slice(0, 7) ? " other" : "")
                  }
                  key={d}
                  {...queue.target(d)}
                  onClick={() => setDate(d)}
                  aria-label={d}
                >
                  <b>{+d.slice(-2)}</b>
                  {tasks.slice(0, 2).map((t) => (
                    <span
                      key={t.id}
                      className={
                        t.done ? "complete" : t.recurring ? "repeat" : ""
                      }
                    >
                      {t.title}
                    </span>
                  ))}
                  {tasks.length > 2 && <small>+{tasks.length - 2}</small>}
                  {!!tasks.length && <i />}
                </button>
              );
            })}
          </div>
        </section>
        <div className="calendar-side">
          {queue.panel}
          <section className="panel daylist">
            <div className="row">
              <h3>
                {short(date)} · 周{weekday(date)}
              </h3>
              <button
                className="icon"
                aria-label="添加日程"
                onClick={() => open({ kind: "schedule" })}
              >
                <Plus />
              </button>
            </div>
            {items.map((r) => (
              <TaskLine key={r.id} r={r} dense />
            ))}
            {!items.length && (
              <Empty title="当天暂无安排">
                <button
                  className="text-btn"
                  onClick={() => open({ kind: "schedule" })}
                >
                  从任务中选择
                </button>
              </Empty>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
