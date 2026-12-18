import { useId, useState, type CSSProperties } from "react";
import { Check, ChevronDown, Flag, Layers } from "lucide-react";
import { doneOn, type Board, type Goal, type Group, type Task } from "./model";

type GoalSummary = Goal & {
  tone: number;
  groups: number;
  total: number;
  done: number;
};

export type GroupSummary = {
  group: Group;
  goal?: GoalSummary;
  items: Task[];
  done: number;
};

// Count each task once, with the same daily completion state in both views.
export function planOverview(board: Board, today: string) {
  const goals: GoalSummary[] = board.goals.map((g, i) => ({
    ...g,
    tone: i % 4,
    groups: 0,
    total: 0,
    done: 0,
  }));
  const goalById = new Map(goals.map((g) => [g.id, g]));
  const groups: GroupSummary[] = board.groups.map((group) => {
    const goal = group.goal ? goalById.get(group.goal) : undefined;
    if (goal) goal.groups++;
    return { group, goal, items: [], done: 0 };
  });
  const groupById = new Map(groups.map((row) => [row.group.id, row]));
  let completed = 0;
  for (const task of board.tasks) {
    const row = groupById.get(task.group);
    if (!row) continue;
    const done = doneOn(board, task, today);
    row.items.push({ ...task, done });
    if (row.goal) row.goal.total++;
    if (done) {
      row.done++;
      if (row.goal) row.goal.done++;
      completed++;
    }
  }
  return { goals, groups, completed };
}

// Small landscape details echo the mountains on the sign-in page.
function Landscape({ tone }: { tone: number }) {
  return (
    <svg className="goal-landscape" aria-hidden="true" viewBox="0 0 156 90">
      <circle
        cx="112"
        cy="36"
        r="28"
        fill="none"
        stroke="white"
        strokeWidth="1"
        opacity=".65"
      />
      <circle
        cx="112"
        cy="36"
        r="17"
        fill={tone === 3 ? "#ffca78" : "#fffdf2"}
      />
      <path
        d="M56 32q4-1 6 2 2-4 7-4m5-9q3 0 5 2 1-3 5-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity=".68"
      />
      {tone % 2 === 0 ? (
        <>
          <path opacity=".21" d="m8 90 52-35 10 3 26-25 31 25 29-20v52Z" />
          <path opacity=".32" d="m24 90 72-57-6 14 12 12 9-2 45 21v12Z" />
          <path opacity=".49" d="m66 90 45-33 10 3 19-19 16 8v41Z" />
          <path opacity=".68" d="m24 90 54-17 23 2 30-9 25-13v37Z" />
          <path opacity=".82" d="m99 90 57-17v17Z" />
        </>
      ) : (
        <>
          <path opacity=".23" d="M16 90Q65 31 112 54T156 45V90Z" />
          <path opacity=".31" d="M40 90Q60 65 90 63T156 36V90Z" />
          <path opacity=".47" d="M5 90Q44 79 61 69T109 68 156 70V90Z" />
          <path opacity=".7" d="M56 90C109 84 110 60 156 55V90Z" />
          <path opacity=".84" d="M98 90Q136 76 156 75V90Z" />
        </>
      )}
    </svg>
  );
}

function GoalCard({
  goal,
  selected,
  select,
}: {
  goal: GoalSummary;
  selected: boolean;
  select: () => void;
}) {
  const info = useId();
  const { title, tone, groups, total, done } = goal;
  const percent = total ? (done * 100) / total : 0;
  return (
    <button
      className="goal-card"
      data-tone={tone}
      onClick={select}
      aria-label={title}
      title={title}
      aria-pressed={selected}
      aria-describedby={info}
      aria-controls="plan-groups"
    >
      <Landscape tone={tone} />
      <span className="goal-title">
        {selected ? (
          <span className="goal-check">
            <Check aria-hidden="true" />
          </span>
        ) : (
          <Flag aria-hidden="true" />
        )}
        <strong>{title}</strong>
      </span>
      <span className="goal-metrics" id={info}>
        <span className="goal-count">
          <Layers aria-hidden="true" />
          {groups ? `${groups} 个任务组` : "还没有任务组"}
        </span>
        {total ? (
          <span className="goal-progress">
            <span>
              已完成 {done}/{total}
            </span>
            <b>{done === total ? 100 : Math.min(99, Math.round(percent))}%</b>
            <span className="goal-track">
              <span style={{ width: percent + "%" }} />
            </span>
          </span>
        ) : (
          <span className="goal-empty">
            {groups ? "暂无任务" : selected ? "收起详情" : "查看目标 →"}
          </span>
        )}
      </span>
    </button>
  );
}

export function GoalOverview({
  goals,
  selected,
  select,
}: {
  goals: GoalSummary[];
  selected?: string;
  select: (id?: string) => void;
}) {
  // Reopen the list when a newly created goal would otherwise be hidden.
  const latest = goals[goals.length - 1]?.id;
  const [foldedAt, foldAt] = useState<string | undefined>(latest);
  const expanded = latest !== foldedAt;
  if (!goals.length) return null;
  const limit = 4;
  const visible = expanded ? goals : goals.slice(0, limit);
  const current = goals.find((goal) => goal.id === selected);
  if (current && !visible.includes(current)) visible[limit - 1] = current;
  return (
    <section className="goal-overview" aria-label="目标概览">
      <div
        className="goal-list"
        id="plan-goals"
        style={
          { "--columns": Math.min(visible.length, limit) } as CSSProperties
        }
      >
        {visible.map((goal) => (
          <GoalCard
            key={goal.id}
            goal={goal}
            selected={goal.id === selected}
            select={() => select(selected === goal.id ? undefined : goal.id)}
          />
        ))}
      </div>
      {goals.length > limit && (
        <button
          className="goal-expand"
          aria-expanded={expanded}
          aria-controls="plan-goals"
          onClick={() => foldAt(expanded ? latest : undefined)}
        >
          {expanded ? "收起目标" : `展开其余 ${goals.length - limit} 个目标`}
          <ChevronDown aria-hidden="true" />
        </button>
      )}
    </section>
  );
}
