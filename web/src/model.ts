type Legacy = {
  type: string;
  text?: string;
  content?: Legacy[];
  marks?: { type: string }[];
  attrs?: { level?: number };
};
export type Rich = string | Legacy;
type Dated = { created?: string; edited?: string };
export type Goal = Dated & { id: string; title: string; body: Rich };
export type Sop = {
  id: string;
  title: string;
  body: string;
  generated?: string;
  sources?: string[];
};
export type Group = Dated & {
  keepCompleted?: boolean;
  note?: string;
  id: string;
  title: string;
  goal: string | null;
};
export const importanceText = { high: "高", normal: "中", low: "低" } as const;
export type Importance = keyof typeof importanceText;
export type MicroDays = Record<string, { body?: string; done: number[] }>;
export type Task = Dated & {
  checklist?: { title: string; done: boolean }[];
  microDays?: MicroDays;
  note?: string;
  id: string;
  title: string;
  group: string;
  deadline: string | null;
  importance?: Importance;
  done: boolean;
  finished: string | null;
  lastSlot?: number;
  repeat?: {
    since: string;
    until: string | null;
    time: string;
    stop?: string;
    check: boolean;
  } | null;
};
export type Plan = { task: string; date: string; time: string; stop?: string };
export type Habit = {
  id: string;
  title: string;
  since: string;
  until: string | null;
  time: string;
};
export type Log = {
  autoUntil?: number;
  item?: string | null;
  additionalItems?: string[];
  tag?: string;
  id: string;
  title: string;
  note: string;
  start: number;
  end: number | null;
};
export function linkedItems(l: Log) {
  return l.item ? [l.item, ...(l.additionalItems ?? [])] : [];
}
export function links(ids: string[]) {
  return { item: ids[0] ?? null, additionalItems: ids.slice(1) };
}
export type Idea = { id: string; body: Rich; created: number };
export type Entry = { date: string; topic: string; body: string };
export type Board = {
  sops?: Sop[];
  goals: Goal[];
  groups: Group[];
  tasks: Task[];
  plans: Plan[];
  habits: Habit[];
  ticks: { habit: string; date: string; status: "skip" | "done" }[];
  choices: { item: string; date: string; q: number; ai?: boolean }[];
  logs: Log[];
  ideas: Idea[];
  diary: Entry[];
  topics: string[];
  templates?: Record<string, string>;
};
export type Snapshot = {
  account: string;
  name: string;
  board: Board;
  version: number;
  demo: boolean;
};
export type Thinking = "default" | "off" | "low" | "medium" | "high";
export type Config = {
  thinking?: Thinking;
  provider: "deepseek" | "openai" | "custom" | "anthropic";
  model: string;
  visionModel?: string;
  base: string;
  autoSort: boolean;
  autoReview: boolean;
  dailyPrompt: string;
};
export type Profile = Pick<
  Config,
  "provider" | "model" | "base" | "thinking"
> & {
  id: string;
  label: string;
  key?: string;
};
export type Selection = { profile: string; model: string; thinking?: Thinking };
export type Routing = {
  profiles: Profile[];
  routes: Record<string, Selection>;
  revision: string;
};
export type Settings = {
  models?: Routing;
  configured: boolean;
  dailyInstruction: string;
  config: Config;
};
export type Report = {
  key: string;
  body: string;
  extra: string;
  created: number;
};
export type Row = {
  id: string;
  title: string;
  done: boolean;
  daily: boolean;
  isTask: boolean;
  recurring: boolean;
  time: string;
  deadline: string | null;
  importance?: Importance;
  caption: string;
  scheduled: boolean;
};
export const pageNames = {
  daily: "每日看板",
  plans: "目标与任务",
  calendar: "日历",
  timeline: "时间线",
  habits: "每日打卡",
  ideas: "Idea 速记",
  diary: "日记",
  reviews: "周期复盘",
  drafts: "复盘草稿",
  library: "文献与书籍",
  settings: "AI 与令牌",
};
export type Page = keyof typeof pageNames;
export type Dialog = {
  sop?: string;
  kind:
    | "sop"
    | "goal"
    | "task"
    | "group"
    | "schedule"
    | "habit"
    | "activity"
    | "idea"
    | "row"
    | "entry"
    | "remove"
    | "examples";
  id?: string;
  q?: number;
  date?: string;
  parent?: string;
  goal?: string;
  unscheduled?: boolean;
};
export function id(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join(
    "",
  );
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
export const day = (ms = Date.now()) =>
  new Date(ms + 28800000).toISOString().slice(0, 10);
export const midnight = (date: string) => Date.parse(date + "T00:00:00+08:00");
export const add = (date: string, n: number) =>
  day(midnight(date) + n * 86400000);
export const month = (date: string, n: number) => {
  let d = new Date(date.slice(0, 7) + "-01");
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
export const weekday = (date: string) =>
  "日一二三四五六"[new Date(date).getUTCDay()];
export const weekStart = (date: string) =>
  add(date, -((new Date(date).getUTCDay() + 6) % 7));
export const short = (date: string) =>
  Number(date.slice(5, 7)) + "月" + Number(date.slice(8)) + "日";
export const clock = (n: number) =>
  new Date(n + 28800000).toISOString().slice(11, 16);
export const duration = (ms: number) => {
  const n = Math.floor(Math.max(0, ms) / 60000);
  return n >= 60
    ? Math.floor(n / 60) + " 小时 " + (n % 60) + " 分钟"
    : n === 0 && ms > 0
      ? "不足 1 分钟"
      : n + " 分钟";
};
export const elapsed = (n: number) =>
  [
    Math.floor(n / 3600000),
    Math.floor(n / 60000) % 60,
    Math.floor(n / 1000) % 60,
  ]
    .map((x) => String(Math.max(0, x)).padStart(2, "0"))
    .join(":");
export const rich = (text = "") => text;
// Read the earliest demo's ProseMirror documents without changing stored notes until edited.
export function plain(doc: Rich): string {
  if (typeof doc === "string") return doc;
  let v =
    doc.text ??
    (doc.content ?? [])
      .map(plain)
      .join(
        doc.type === "paragraph" || doc.type === "heading"
          ? ""
          : doc.type === "doc"
            ? "\n\n"
            : "\n",
      );
  for (const m of doc.marks ?? []) {
    const t =
      (
        { bold: "**", italic: "*", strike: "~~", code: "`" } as Record<
          string,
          string
        >
      )[m.type] ?? "";
    v = t + v + t;
  }
  switch (doc.type) {
    case "heading":
      return (
        "#".repeat(Math.max(1, Math.min(6, Number(doc.attrs?.level) || 2))) +
        " " +
        v
      );
    case "blockquote":
      return v
        .split("\n")
        .map((x) => "> " + x)
        .join("\n");
    case "listItem":
      return "- " + v;
    case "hardBreak":
      return "  \n";
    case "codeBlock":
      return "```\n" + v + "\n```";
    case "horizontalRule":
      return "---";
    default:
      return v;
  }
}
export const quadrant = [
  "重要且紧急",
  "重要不紧急",
  "紧急不重要",
  "不重要不紧急",
];
export const periods = {
  day: "每日",
  week: "周",
  month: "月",
  quarter: "季度",
  year: "年度",
};
export type Period = keyof typeof periods;
export function span(date: string, kind: Period) {
  if (kind === "day") return { key: "day:" + date, start: date, end: date };
  const width = { week: 0, month: 1, quarter: 3, year: 12 }[kind];
  const start =
    width === 0
      ? weekStart(date)
      : month(date, -((Number(date.slice(5, 7)) - 1) % width));
  return {
    start,
    end: width === 0 ? add(start, 6) : add(month(start, width), -1),
    key: kind + ":" + start,
  };
}
export function inRange(rule: Pick<Habit, "since" | "until">, date: string) {
  return rule.since <= date && (!rule.until || date < rule.until);
}
export function statusFor(b: Board, item: string, date: string) {
  return b.ticks.find((v) => v.habit === item && v.date === date)?.status;
}
export function doneOn(b: Board, task: Task, date: string) {
  return task.repeat ? statusFor(b, task.id, date) === "done" : task.done;
}
// Repeating tasks use the same per-day state as check-ins. A plan overrides one day only.
function agenda(
  b: Board,
  date: string,
  calendar: boolean,
  today: string,
  showSkipped: boolean,
): Row[] {
  const states = new Map(
    b.ticks.filter((t) => t.date === date).map((t) => [t.habit, t.status]),
  );
  const plan = new Map(
    b.plans.filter((p) => p.date === date).map((p) => [p.task, p]),
  );
  // A running timer is one record across midnight. Project it onto each
  // affected day without creating plans, extra timers or duplicate check-ins.
  const start = midnight(date);
  const continued = new Set<string>();
  for (const l of b.logs) {
    if (!l.item || l.start >= start) continue;
    const end = l.end ?? l.autoUntil;
    if (end !== undefined ? end <= start : date > today) continue;
    for (const id of linkedItems(l)) continued.add(id);
  }
  const groups = new Map(b.groups.map((g) => [g.id, g.title]));
  const items: Row[] = [];
  for (const t of b.tasks) {
    const explicit = plan.get(t.id);
    const rule = t.repeat;
    const carry = continued.has(t.id);
    const scheduled = carry || !!explicit || !!(rule && inRange(rule, date));
    if (rule && !showSkipped && states.get(t.id) === "skip") continue;
    if (
      !scheduled &&
      (calendar ||
        rule ||
        !(
          t.finished === date ||
          (!t.done &&
            t.deadline &&
            (t.deadline === date || (date === today && t.deadline < date)))
        ))
    )
      continue;
    const slot = explicit ?? (rule && inRange(rule, date) ? rule : null);
    items.push({
      id: t.id,
      title: t.title,
      time: slot?.stop
        ? slot.time + "–" + slot.stop
        : slot?.time || (carry ? "00:00" : ""),
      daily: !!rule?.check,
      isTask: true,
      recurring: !!rule,
      done: rule ? states.get(t.id) === "done" : t.done,
      deadline: t.deadline,
      importance: t.importance,
      scheduled,
      caption:
        (groups.get(t.group) ?? "") +
        (rule?.check ? " · 打卡" : rule ? " · 每日" : "") +
        (carry ? " · 跨日接续" : ""),
    });
  }
  for (const h of b.habits) {
    if (!inRange(h, date) || (!showSkipped && states.get(h.id) === "skip"))
      continue;
    items.push({
      id: h.id,
      title: h.title,
      time: h.time,
      daily: true,
      isTask: false,
      recurring: true,
      done: states.get(h.id) === "done",
      deadline: null,
      caption: "每日打卡",
      scheduled: true,
    });
  }
  return items.sort(
    (a, b) =>
      Number(a.done) - Number(b.done) ||
      (a.time || "99").localeCompare(b.time || "99"),
  );
}
export function rows(
  b: Board,
  date: string,
  calendar = false,
  today = day(),
): Row[] {
  return agenda(b, date, calendar, today, false);
}
export function habitRows(b: Board, date: string, showSkipped = false) {
  return agenda(b, date, true, day(), showSkipped).filter((r) => r.daily);
}
export function tick(
  b: Board,
  item: string,
  date: string,
  status: "skip" | "done" | null,
) {
  b.ticks = b.ticks.filter((t) => t.habit !== item || t.date !== date);
  if (status) b.ticks.push({ habit: item, date, status });
}
export function toggle(b: Board, item: string, date: string) {
  const t = b.tasks.find((t) => t.id === item);
  if (t && !t.repeat) {
    t.done = !t.done;
    t.finished = t.done ? day() : null;
  } else
    tick(b, item, date, statusFor(b, item, date) === "done" ? null : "done");
}
export function unscheduled(b: Board) {
  const planned = new Set(b.plans.map((p) => p.task));
  return b.tasks.filter((t) => !t.done && !t.repeat && !planned.has(t.id));
}
export function schedule(
  b: Board,
  task: string,
  date: string,
  time: string,
  stop = "",
) {
  b.plans = b.plans.filter((p) => p.task !== task || p.date !== date);
  b.plans.push({ task, date, time, stop });
}
export function rank(
  b: Board,
  item: string,
  date: string,
  q: number,
  ai = false,
) {
  b.choices = b.choices.filter((c) => c.item !== item || c.date !== date);
  if (q >= 0) b.choices.push({ item, date, q, ...(ai ? { ai: true } : {}) });
}
// A new task may have no scheduled day yet. Keep its last AI result as
// the default for later dates, with an exact date's choice taking priority.
export function quadrants(b: Board, date: string) {
  const result = new Map<string, Board["choices"][number]>();
  for (const c of b.choices) {
    if (
      c.date === date ||
      (c.ai && c.date < date && (result.get(c.item)?.date ?? "") < c.date)
    )
      result.set(c.item, c);
  }
  return result;
}
export function slices(b: Board, date: string, now: number) {
  const min = midnight(date),
    max = min + 86400000;
  return b.logs
    .filter(
      (l) =>
        l.start < max &&
        (l.end === null ? now >= min : l.end > min) &&
        l.start <= now,
    )
    .map((l) => ({
      ...l,
      from: Math.max(min, l.start),
      to: Math.min(max, l.end ?? now),
      live: !l.end && now < max,
    }))
    .sort((a, b) => b.from - a.from);
}
export function sample(b: Board, date: string) {
  const g = id(),
    h = id(),
    k = id(),
    goal = id();
  b.goals.push({
    id: goal,
    title: "完成年度研究报告",
    body: rich("把实验过程写清楚，复核每一个图表。"),
  });
  b.groups.push(
    { id: g, goal, title: "论文写作" },
    { id: h, goal: null, title: "个人事务" },
    { id: k, goal: null, title: "阅读计划" },
  );
  const items: [string, string, number, string, number, boolean][] = [
    ["提交实验数据初稿", g, 0, "09:30", 0, false],
    ["核对图表与参考文献", g, 0, "11:00", 0, false],
    ["梳理下一章写作框架", g, 5, "14:00", 1, false],
    ["阅读《万物简史》", k, 4, "21:00", 1, false],
    ["确认周末出行时间", h, 0, "15:30", 2, false],
    ["取快递", h, 0, "17:00", 2, true],
    ["整理相册里的截图", h, 6, "", 3, false],
    ["制作实验图表", g, 0, "08:00", 0, true],
  ];
  items.forEach(([title, group, plus, time, q, done]) => {
    const task = id();
    b.tasks.push({
      id: task,
      title,
      group,
      deadline: add(date, plus),
      done,
      finished: done ? date : null,
    });
    schedule(b, task, date, time);
    rank(b, task, date, q);
  });
  ["晨间拉伸", "背 20 个单词", "睡前回顾"].forEach((title, i) => {
    const key = id();
    b.habits.push({
      id: key,
      title,
      since: date,
      until: null,
      time: ["07:30", "12:30", "22:00"][i],
    });
    if (!i) tick(b, key, date, "done");
    rank(b, key, date, [3, 2, 1][i]);
  });
  const n = Date.now();
  b.logs.push(
    {
      id: id(),
      title: "整理实验笔记",
      start: n - 6750000,
      end: n - 4050000,
      note: "补充了第二组数据。",
    },
    {
      id: id(),
      title: "阅读与摘录",
      start: n - 3600000,
      end: n - 600000,
      note: "",
    },
  );
}
