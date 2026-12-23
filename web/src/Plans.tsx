import { SopLibrary, steps, noteOn } from "./Procedure";
import { paginate } from "./Pager";
import { DesktopAction } from "./DesktopTools";
import { useCalendarQueue } from "./CalendarQueue";
import { useMemo, useState, useEffect, useRef } from "react";
import { GoalCard, planOverview } from "./GoalOverview";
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

type Layer = "SOP" | "目标" | "任务组" | "任务";
export function Plans() {
  const { board: b, open, today, go, save } = useOS();
  const waiting = unscheduled(b).length;
  const { goals, groups, completed } = useMemo(
    () => planOverview(b, today),
    [b, today],
  );
  const [layer, view] = useState<Layer>(
    goals.length ? "目标" : groups.length ? "任务组" : "目标",
  );
  const [parent, select] = useState<string | null>();
  const [group, enter] = useState<string>();
  const [query, search] = useState("");
  const [pages, setPages] = useState({ SOP: 0, 目标: 0, 任务组: 0, 任务: 0 });
  function navigate(
    level: Layer,
    goal?: string | null,
    id?: string,
    back = false,
  ) {
    const toolbar = document.querySelector(".plan-toolbar");
    if (toolbar && toolbar.getBoundingClientRect().top < 0)
      toolbar.scrollIntoView();
    view(level);
    select(goal);
    enter(id);
    if (!back) setPages((p) => ({ ...p, [level]: 0 }));
  }
  const filter = goals.find((g) => g.id === parent);
  const key = query.trim().toLowerCase();
  const hit = (name?: string) => !!name?.toLowerCase().includes(key);
  const matching = groups.filter(
    (r) =>
      hit(r.group.title) ||
      hit(r.goal?.title) ||
      r.items.some((t) => hit(t.title)),
  );
  const ids = new Set(matching.map((r) => r.goal?.id));
  const targets = goals.filter((g) => hit(g.title) || ids.has(g.id));
  const scope = matching.filter((r) =>
    filter ? r.goal === filter : parent !== null || !r.goal,
  );
  const active = groups.find((r) => r.group.id === group);
  const allTasks = [];
  for (const row of matching) {
    const match = hit(row.group.title) || hit(row.goal?.title);
    for (const t of row.items)
      if (match || hit(t.title)) allTasks.push({ row, t });
  }
  const tasks = active ? allTasks.filter((x) => x.row === active) : allTasks;
  const counts = [targets.length, matching.length, allTasks.length];
  const previous = useRef(b);
  useEffect(() => {
    const old = previous.current;
    previous.current = b;
    if (b.goals.length > old.goals.length) {
      search("");
      navigate("目标");
      setPages((p) => ({ ...p, 目标: Math.floor((b.goals.length - 1) / 8) }));
    } else if (
      b.groups.length > old.groups.length &&
      b.tasks.length === old.tasks.length
    ) {
      const goal = b.groups[b.groups.length - 1]?.goal;
      search("");
      navigate("任务组", goal);
      setPages((p) => ({
        ...p,
        任务组: Math.floor(
          (b.groups.filter((g) => g.goal === goal).length - 1) / 12,
        ),
      }));
    }
  }, [b]);
  const createGroup = () =>
    open({ kind: "group", parent: active?.goal?.id ?? filter?.id });
  function turn(page: number) {
    setPages({ ...pages, [layer]: page });
    document.querySelector(".plan-toolbar")?.scrollIntoView({ block: "start" });
  }
  const goalPage = paginate(targets, pages.目标, turn, 8),
    groupPage = paginate(scope, pages.任务组, turn),
    taskPage = paginate(tasks, pages.任务, turn);
  const tabs = ["目标", "任务组", "任务", "SOP"] as const;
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
              parent: active?.group.id ?? scope[0]?.group.id ?? "",
              goal: active?.goal?.id ?? filter?.id,
            })
          }
        >
          <Plus />
          新建任务
        </button>
      </Section>

      <input
        className="plan-search"
        type="search"
        placeholder={layer === "SOP" ? "搜索 SOP" : "搜索目标、任务组或任务"}
        aria-label={layer === "SOP" ? "搜索 SOP" : "搜索目标、任务组或任务"}
        value={query}
        onChange={(e) => {
          search(e.target.value);
          select(undefined);
          enter(undefined);
          setPages({ SOP: 0, 目标: 0, 任务组: 0, 任务: 0 });
        }}
      />
      <div className="plan-toolbar">
        <div className="plan-scopes" role="group" aria-label="浏览层级">
          {tabs.map((tab, i) => (
            <button
              key={tab}
              aria-label={tab === "SOP" ? "SOP" : "全部" + tab}
              aria-pressed={layer === tab}
              onClick={() => navigate(tab)}
            >
              {tab}
              {tab !== "SOP" && <span>{counts[i]}</span>}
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
      {layer === "SOP" && (
        <SopLibrary
          key={key}
          query={key}
          create={() => open({ kind: "sop" })}
        />
      )}
      {layer === "目标" && (
        <>
          <div className="goal-list">
            {goalPage.items.map((goal) => (
              <GoalCard
                key={goal.id}
                goal={goal}
                select={() => navigate("任务组", goal.id)}
              />
            ))}
          </div>
          {!targets.length && <p>{key ? "没有匹配的目标" : "还没有目标"}</p>}
          {goalPage.controls}
          <button
            className="btn independent-link"
            onClick={() => navigate("任务组", null)}
            aria-label="独立任务组"
          >
            <Folder />
            独立任务组 · {matching.filter((r) => !r.goal).length}
            <ChevronRight />
          </button>
        </>
      )}
      {layer === "任务组" && (
        <>
          <div className="plan-path">
            <button
              onClick={() => navigate("目标", undefined, undefined, true)}
            >
              ‹ 返回目标
            </button>
            <button
              aria-pressed={parent === null}
              onClick={() =>
                navigate("任务组", parent === null ? undefined : null)
              }
            >
              独立任务组
            </button>
          </div>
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
            {groupPage.items.map(({ group, goal, done, items }) => (
              <section
                className="panel group group-summary"
                key={group.id}
                data-tone={goal?.tone}
              >
                <div className="row">
                  <small className="group-origin">
                    {goal ? <Flag /> : <Folder />}
                    {goal?.title ?? "独立任务组"}
                    {group.keepCompleted && " · 不清理"}
                  </small>
                  <button
                    className="icon"
                    aria-label={"编辑任务组 " + group.title}
                    onClick={() => open({ kind: "group", id: group.id })}
                  >
                    <Pencil />
                  </button>
                </div>
                <button
                  className="group-open"
                  aria-label={group.title}
                  title={group.title}
                  onClick={() => navigate("任务", parent, group.id)}
                >
                  <strong>{group.title}</strong>
                  <span>
                    {items.length ? done + " / " + items.length : "暂无任务"}
                  </span>
                  <ChevronRight />
                </button>
                <Progress done={done} total={items.length || 1} />
              </section>
            ))}
          </div>
          {!scope.length && (
            <p>
              {key
                ? "没有匹配的任务组"
                : "还没有任务组，点击「新建任务组」添加。"}
            </p>
          )}
          {groupPage.controls}
        </>
      )}
      {layer === "任务" && (
        <>
          {active && (
            <>
              <div className="plan-path">
                <button
                  onClick={() => navigate("任务组", parent, undefined, true)}
                >
                  ‹ 返回任务组
                </button>
                {active.goal?.title ?? "独立任务组"}
              </div>
              <h2>{active.group.title}</h2>
              {active.group.note && (
                <section className="panel group-note">
                  <RichView value={active.group.note} />
                </section>
              )}
            </>
          )}
          <div className="panel task-page">
            {taskPage.items.map(({ row, t }) => (
              <div
                className={"taskline" + (t.done ? " finished" : "")}
                key={t.id}
              >
                <Checkbox
                  on={t.done}
                  disabled={
                    !!t.repeat &&
                    ((!inRange(t.repeat, today) &&
                      !b.plans.some(
                        (p) => p.task === t.id && p.date === today,
                      )) ||
                      statusFor(b, t.id, today) === "skip")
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
                    {t.note || t.checklist?.length ? (
                      <StepCount text={noteOn(t, today)} />
                    ) : null}
                    {!active && (
                      <span>
                        {row.goal?.title ?? "独立任务组"} / {row.group.title}
                      </span>
                    )}
                    {t.importance && (
                      <span>重要性{importanceText[t.importance]}</span>
                    )}
                    {t.deadline && (
                      <span
                        className={t.deadline < today && !t.done ? "late" : ""}
                      >
                        <Flag />
                        {t.deadline} 截止
                      </span>
                    )}
                    {t.repeat ? (
                      <span>{t.repeat.check ? "每日打卡" : "每日循环"}</span>
                    ) : (
                      !t.done && (
                        <span>
                          {b.plans.find((p) => p.task === t.id)?.date ??
                            "待安排"}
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
            {!tasks.length && (
              <p>
                {key ? "没有匹配的任务" : "还没有任务，点击「新建任务」添加。"}
              </p>
            )}
          </div>
          {taskPage.controls}
        </>
      )}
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
function StepCount({ text }: { text: string }) {
  const list = steps(text).filter((s) => s.title.trim());
  return (
    <span>
      {list.length
        ? "微任务 " + list.filter((s) => s.done).length + "/" + list.length
        : "有备注"}
    </span>
  );
}
