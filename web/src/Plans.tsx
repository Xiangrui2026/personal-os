import { useCalendarQueue } from "./CalendarQueue";
import { useState } from "react";
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Flag,
  Folder,
  Layers,
  Pencil,
  Plus,
  Target,
} from "lucide-react";
import {
  add,
  doneOn,
  importanceText,
  unscheduled,
  inRange,
  statusFor,
  month,
  rows,
  short,
  toggle,
  weekday,
  weekStart,
  type Group,
} from "./model";
import { Checkbox, Empty, Progress, Section, useOS } from "./ui";
import { TaskLine } from "./Daily";
import { RichView } from "./Markdown";

function GroupCard({ group }: { group: Group }) {
  const { board, open, today, save } = useOS();
  const items = board.tasks
      .filter((t) => t.group === group.id)
      .map((t) => ({ ...t, done: doneOn(board, t, today) })),
    done = items.filter((t) => t.done).length;
  const goal = board.goals.find((g) => g.id === group.goal);
  return (
    <section className="panel group">
      <div className="row">
        <small>
          <Folder />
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
        <span>
          {done} / {items.length}
        </span>
      </div>
      <Progress done={done} total={items.length} />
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
        className="text-btn more"
        onClick={() => open({ kind: "task", parent: group.id })}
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
  const [goal, setGoal] = useState("");
  const filter = b.goals.find((g) => g.id === goal);
  const groups = b.groups.filter((g) =>
    filter ? g.goal === goal : goal === "none" ? !g.goal : true,
  );
  return (
    <>
      <Section
        title="目标与任务"
        subtitle={
          b.goals.length +
          " 个目标 · " +
          b.groups.length +
          " 个任务组 · " +
          b.tasks.filter((t) => doneOn(b, t, today)).length +
          "/" +
          b.tasks.length +
          " 项完成" +
          (b.tasks.some((t) => t.repeat) ? "（循环任务按今天统计）" : "")
        }
      >
        <button className="btn" onClick={() => open({ kind: "goal" })}>
          <Target />
          新建目标
        </button>
        <button
          className="btn"
          onClick={() => open({ kind: "group", parent: filter?.id })}
        >
          <Layers />
          新建任务组
        </button>
        <button
          className="primary"
          onClick={() => open({ kind: "task", parent: groups[0]?.id })}
        >
          <Plus />
          新建任务
        </button>
      </Section>
      <div className="chips">
        {waiting > 0 && (
          <button className="queue-jump" onClick={() => go("calendar")}>
            <CalendarPlus />
            待安排 · {waiting}
          </button>
        )}
        <button
          className={!filter && goal !== "none" ? "active" : ""}
          onClick={() => setGoal("")}
        >
          全部任务组
        </button>
        {b.goals.map((g) => (
          <button
            className={g.id === goal ? "active" : ""}
            onClick={() => setGoal(g.id)}
            key={g.id}
          >
            {g.title}
          </button>
        ))}
        <button
          className={goal === "none" ? "active" : ""}
          onClick={() => setGoal("none")}
        >
          独立任务组
        </button>
      </div>
      {filter && (
        <section className="panel focus">
          <div className="row">
            <h2>{filter.title}</h2>
            <button
              className="btn"
              onClick={() => open({ kind: "goal", id: filter.id })}
            >
              <Pencil />
              编辑目标
            </button>
          </div>
          <RichView value={filter.body} />
        </section>
      )}
      <div className="groups">
        {groups.map((g) => (
          <GroupCard key={g.id} group={g} />
        ))}
      </div>
      {!groups.length && (
        <Empty title="还没有任务组" icon={<Layers />}>
          任务组可以独立存在，也可以放在一个目标下。
          <button
            className="btn"
            onClick={() => open({ kind: "group", parent: filter?.id })}
          >
            <Plus />
            创建任务组
          </button>
        </Empty>
      )}
    </>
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
