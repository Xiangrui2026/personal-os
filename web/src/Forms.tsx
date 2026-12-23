import { TaskContent } from "./TaskContent";
import {
  Procedure,
  splitDoc,
  joinDoc,
  fresh,
  noteOn,
  recordDay,
  History,
  TaskNote,
  ExtractSop,
  steps,
} from "./Procedure";
import { LogFields, activity } from "./LogFields";
import { useState, useEffect, useRef, type FormEvent } from "react";
import { MarkdownEditor } from "./Markdown";
import { X, Square, CalendarPlus, Play, Trash2, Pencil } from "lucide-react";
import { useOS } from "./ui";
import {
  id,
  add,
  inRange,
  links,
  linkedItems,
  statusFor,
  plain,
  rich,
  quadrant,
  quadrants,
  schedule,
  rank,
  rows,
  sample,
  tick,
  day,
  clock,
  short,
  type Importance,
  type Dialog,
  type Board,
} from "./model";

const labels = {
  sop: " SOP",
  goal: "目标",
  group: "任务组",
  task: "任务",
  habit: "每日打卡",
  activity: "时间记录",
  idea: "Idea 速记",
  entry: "日记",
  schedule: "安排任务",
  row: "任务详情",
  remove: "删除",
  examples: "载入示例",
};
export function Forms({ modal: m, toast }: { modal: Dialog; toast: string }) {
  const {
    board: b,
    date: current,
    today,
    save,
    classify,
    busy,
    open,
    notice,
    page,
  } = useOS();
  const date = m.date ?? current;
  const [scheduleDate, setScheduleDate] = useState(
    m.unscheduled || (page === "plans" && !m.date) ? "" : date,
  );
  const item = m.id,
    kind = m.kind;
  const goal = b.goals.find((x) => x.id === item),
    group = b.groups.find((x) => x.id === item),
    task = b.tasks.find((x) => x.id === item),
    habit = b.habits.find((x) => x.id === item),
    idea = b.ideas.find((x) => x.id === item);
  const sop = b.sops?.find((s) => s.id === item);
  const template = b.sops?.find((s) => s.id === m.sop);
  const [source, pick] = useState(template?.id ?? "");
  const [taskName, rename] = useState(task?.title ?? template?.title ?? "");
  const drafts = useRef(new Map<string, [string, string]>());
  const [find, filter] = useState("");
  const active = b.logs.find((l) => !l.end);
  const log = b.logs.find((l) => l.id === item) ?? (item ? undefined : active);
  const [switching, switchTo] = useState<ReturnType<typeof activity> | null>(
    null,
  );
  const [progressDate] = useState(
    m.date ??
      (page === "plans"
        ? task?.repeat && task.repeat.since > today
          ? task.repeat.since
          : today
        : date),
  );
  const [raw, update] = useState(
    (task ? noteOn(task, progressDate) : undefined) ??
      group?.note ??
      sop?.body ??
      (template
        ? fresh(template.body)
        : plain(goal?.body ?? idea?.body ?? rich())),
  );
  const [draft, setDraft] = useState(() =>
    splitDoc(kind === "task" ? raw : ""),
  );
  const doc = kind === "task" ? joinDoc(draft) : raw;
  const [panel, setPanel] = useState("content");
  const records =
    panel === "history"
      ? b.logs
          .filter((l) => item && linkedItems(l).includes(item))
          .sort((a, b) => b.start - a.start)
      : [];
  function tab(next: string) {
    setPanel(next);
    ref.current?.querySelector(".fields")?.scrollTo(0, 0);
  }
  const [note, setNote] = useState(log?.note ?? "");
  const [selected, choose] = useState(
    item ?? b.tasks.find((t) => !t.done)?.id ?? "",
  );
  const [repeat, setRepeat] = useState(!!task?.repeat);
  const [planDate, onDate] = useState(date);
  const parentGoal = b.goals.find((x) => x.id === m.goal);
  const [selectedGroup, chooseGroup] = useState(
    task?.group ?? m.parent ?? b.groups[0]?.id ?? "",
  );
  const [error, fail] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  const target = rows(b, date).find((r) => r.id === item);
  const q = item ? quadrants(b, date).get(item)?.q : undefined;
  const title =
    kind === "row"
      ? target?.title
      : kind === "remove"
        ? "确认删除"
        : kind === "idea"
          ? idea
            ? "编辑想法"
            : "Idea 速记"
          : kind === "activity"
            ? switching
              ? "切换活动"
              : log
                ? "记录详情"
                : "正在做什么？"
            : kind === "schedule" || kind === "examples"
              ? labels[kind]
              : (item ? "编辑" : "新建") + labels[kind];
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const complete = async (fn: (board: Board) => void, msg = "已保存") => {
    if (!(await save(fn, msg))) return false;
    open(null);
    return true;
  };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (panel === "sop") return;
    const data = new FormData(e.currentTarget);
    const val = (name: string) => String(data.get(name) ?? "").trim();
    const name = val("name"),
      key = item ?? id(),
      now = Date.now();
    if (data.has("name") && !name) return fail("请填写名称");
    if (kind === "sop" && !doc.trim()) return fail("请填写 SOP 内容");
    if (kind === "idea" && !plain(doc).trim()) return fail("先写下一点想法吧");
    if (
      kind === "task" &&
      repeat &&
      (task?.repeat ? progressDate : val("since")) > today &&
      steps(doc).some((s) => s.done)
    )
      return fail("不能提前勾选未来的微任务");
    if (kind === "task" && !selectedGroup && !val("newGroup"))
      return fail("请先填写任务组");
    if (
      kind === "task" &&
      repeat &&
      val("through") &&
      val("through") < val("since")
    )
      return fail("循环结束日期不能早于开始日期");
    if (val("stop") && (!val("time") || val("stop") <= val("time")))
      return fail("固定时段需要开始时间，结束时间应在同一天且晚于开始时间");
    if (kind === "task" && !repeat && val("time") && !val("date"))
      return fail("请指定安排日期");
    if (kind === "schedule" && !selected) return fail("请先选择任务");
    if (kind === "examples" && b.tasks.length) return fail("工作空间已有内容");
    const saved = await complete(
      (board) => {
        switch (kind) {
          case "examples":
            sample(board, today);
            break;
          case "goal": {
            const obj = {
              id: key,
              title: name,
              body: doc,
              ...(goal ? { edited: today } : { created: today }),
            };
            if (goal)
              Object.assign(
                board.goals.find((x) => x.id === item)!,
                obj,
              );
            else board.goals.push(obj);
            break;
          }
          case "sop": {
            const list = (board.sops ??= []);
            if (sop)
              Object.assign(
                list.find((s) => s.id === item)!,
                { title: name, body: doc },
              );
            else list.unshift({ id: key, title: name, body: doc });
            break;
          }
          case "group": {
            const obj = {
              id: key,
              title: name,
              note: doc,
              goal: val("goal") || null,
              keepCompleted: data.has("keepCompleted"),
              ...(group ? { edited: today } : { created: today }),
            };
            if (group)
              Object.assign(
                board.groups.find((x) => x.id === item)!,
                obj,
              );
            else board.groups.push(obj);
            break;
          }
          case "task": {
            const gr = selectedGroup || id();
            if (!selectedGroup)
              board.groups.push({
                id: gr,
                title: val("newGroup"),
                goal: parentGoal?.id ?? null,
                created: today,
              });
            const obj = {
              id: key,
              title: name,
              group: gr,
              ...(repeat
                ? recordDay(
                    task,
                    doc,
                    task?.repeat ? progressDate : val("since"),
                    today,
                    val("since"),
                  )
                : splitDoc(doc)),
              deadline: val("deadline") || null,
              importance: (val("importance") || undefined) as
                Importance | undefined,
              ...(task ? { edited: today } : { created: today }),
              repeat: repeat
                ? {
                    since: val("since"),
                    until: val("through") ? add(val("through"), 1) : null,
                    time: val("time"),
                    stop: val("stop"),
                    check: data.has("check"),
                  }
                : null,
            };
            if (task)
              Object.assign(
                board.tasks.find((x) => x.id === item)!,
                obj,
              );
            else board.tasks.push({ ...obj, done: false, finished: null });
            if (repeat && task?.finished) {
              tick(board, key, task.finished, "done");
              Object.assign(
                board.tasks.find((x) => x.id === key)!,
                { done: false, finished: null },
              );
            }
            if (!repeat && val("date"))
              schedule(board, key, val("date"), val("time"), val("stop"));
            if (m.q !== undefined) rank(board, key, val("date") || date, m.q);
            break;
          }
          case "schedule":
            schedule(board, selected, planDate, val("time"), val("stop"));
            if (statusFor(board, selected, planDate) === "skip")
              tick(board, selected, planDate, null);
            break;
          case "habit": {
            const obj = { id: key, title: name, time: val("time") };
            if (habit)
              Object.assign(
                board.habits.find((x) => x.id === item)!,
                obj,
              );
            else
              board.habits.push({ ...obj, since: val("since"), until: null });
            break;
          }
          case "row":
            if (item) rank(board, item, date, Number(val("q")));
            break;
          case "activity": {
            const fields = activity(data);
            if (log && !switching)
              Object.assign(
                board.logs.find((x) => x.id === log.id)!,
                fields,
              );
            else {
              if (active)
                Object.assign(
                  board.logs.find((l) => l.id === active.id)!,
                  switching,
                  { end: now },
                );
              board.logs.push({
                id: id(),
                ...fields,
                start: now,
                end: null,
              });
            }
            break;
          }
          case "idea":
            if (idea) board.ideas.find((x) => x.id === item)!.body = doc;
            else board.ideas.unshift({ id: key, body: doc, created: now });
            break;
          case "remove": {
            if (sop) board.sops = board.sops?.filter((s) => s.id !== item);
            if (task) {
              board.tasks = board.tasks.filter((t) => t.id !== item);
              board.plans = board.plans.filter((p) => p.task !== item);
              board.ticks = board.ticks.filter((t) => t.habit !== item);
              for (const l of board.logs) {
                const ids = linkedItems(l);
                if (ids.includes(item!))
                  Object.assign(l, links(ids.filter((id) => id !== item)));
              }
              board.choices = board.choices.filter((c) => c.item !== item);
            }
            if (goal) {
              board.goals = board.goals.filter((g) => g.id !== item);
              board.groups.forEach((g) => {
                if (g.goal === item) g.goal = null;
              });
            }
            if (group && !board.tasks.some((t) => t.group === item))
              board.groups = board.groups.filter((g) => g.id !== item);
            if (idea) board.ideas = board.ideas.filter((x) => x.id !== item);
            if (log && item)
              board.logs = board.logs.filter((l) => l.id !== item);
            break;
          }
        }
      },
      kind === "remove"
        ? "已删除"
        : kind === "activity" && (!log || switching)
          ? "已开始计时"
          : "已保存",
    );
    if (saved && kind === "task" && !task)
      classify((repeat ? val("since") : val("date")) || today, key);
  }
  const nameField = (label: string, value?: string, placeholder?: string) => (
    <label>
      {label}
      <input
        name="name"
        autoFocus
        required
        maxLength={160}
        defaultValue={value}
        placeholder={placeholder}
      />
    </label>
  );
  const timeField = (value?: string) => (
    <label>
      时间（可选）
      <input name="time" type="time" defaultValue={value} />
    </label>
  );
  const slotFields = (value?: { time: string; stop?: string } | null) => (
    <>
      <div className="split">
        {timeField(value?.time)}
        <label>
          结束时间（可选）
          <input name="stop" type="time" defaultValue={value?.stop ?? ""} />
        </label>
      </div>
      <small>
        填写起止时间即为固定时段。到点自动计时，到时停止。已有计时则追加任务，保留原结束方式。配置
        AI 后会用记录标题和计划生成补充随笔。
      </small>
    </>
  );
  const dField = (label: string, name: string, d: string, required = true) => (
    <label>
      {label}
      <input type="date" name={name} required={required} defaultValue={d} />
    </label>
  );
  const removable =
    item &&
    (kind === "sop" ||
      kind === "goal" ||
      kind === "task" ||
      kind === "idea" ||
      (kind === "group" && !b.tasks.some((t) => t.group === item)) ||
      kind === "activity");
  const agenda = b.plans.find(
    (p) => p.task === selected && p.date === planDate,
  );
  const rule = b.tasks.find((t) => t.id === selected)?.repeat;
  const repeated = !!rule && inRange(rule, planDate);
  return (
    <dialog
      className={kind === "task" ? "task-editor" : undefined}
      ref={ref}
      onCancel={(e) => {
        if (panel === "sop") {
          e.preventDefault();
          tab("content");
        } else open(null);
      }}
      aria-label={title}
    >
      <form
        onInvalid={(e) => {
          if (
            kind === "task" &&
            (e.target as HTMLElement).closest(".timing-panel")
          )
            tab("time");
        }}
        onSubmit={submit}
        onChange={() => fail("")}
      >
        <div className="dialog-head">
          <h2>{panel === "sop" ? "提取为 SOP" : title}</h2>
          {kind === "task" && task && panel !== "sop" && (
            <>
              <span className="spacer" />
              <button
                className="icon"
                type="button"
                aria-label="删除"
                title="删除任务"
                onClick={() => open({ kind: "remove", id: item })}
              >
                <Trash2 />
              </button>
            </>
          )}
          <button
            type="button"
            className="icon"
            onClick={() => (panel === "sop" ? tab("content") : open(null))}
            aria-label="关闭"
          >
            <X />
          </button>
        </div>
        {kind === "task" && panel !== "sop" && (
          <div className="editor-tabs" role="group" aria-label="任务编辑分区">
            {[
              ["content", "任务内容"],
              ["time", "时间与循环"],
              ...(task ? [["history", "历史记录"]] : []),
            ].map(([key, text]) => (
              <button
                key={key}
                type="button"
                aria-pressed={panel === key}
                onClick={() => tab(key)}
              >
                {text}
              </button>
            ))}
          </div>
        )}
        <div className="fields">
          {kind === "examples" && (
            <p>
              将一组示例目标、任务、打卡和时间记录保存到当前账号，便于体验。示例任务已手动分配象限。
            </p>
          )}
          {kind === "goal" && (
            <>
              {nameField("目标名称", goal?.title, "想完成什么？")}
              <span>描述、想法与做法</span>
              <MarkdownEditor
                label="富文本正文"
                value={doc}
                onChange={update}
                rows={8}
              />
            </>
          )}
          {kind === "sop" && (
            <>
              {nameField("SOP 名称", sop?.title, "例如，精读一篇论文")}
              <Procedure value={doc} onChange={update} label="SOP 内容" />
            </>
          )}
          {kind === "group" && (
            <>
              {nameField("任务组名称", group?.title)}
              <label>
                所属目标
                <select
                  name="goal"
                  defaultValue={group?.goal ?? m.parent ?? ""}
                >
                  <option value="">独立任务组</option>
                  {b.goals.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="tick-option">
                <input
                  type="checkbox"
                  name="keepCompleted"
                  defaultChecked={group?.keepCompleted}
                />
                不清理已完成任务
              </label>
              <small>
                默认每天清理完成超过 30
                天的任务。勾选后永久保留本组已完成任务，直到取消勾选。循环任务和计时记录始终保留。
              </small>
              <strong>任务组备注</strong>
              <MarkdownEditor
                label="任务组备注"
                value={doc}
                onChange={update}
                rows={5}
                placeholder="记录目标、参考资料或共用说明…"
              />
            </>
          )}

          {kind === "task" && (
            <>
              <div hidden={panel === "sop"} className="task-identity">
                <label>
                  任务名称
                  <input
                    autoFocus
                    required
                    maxLength={160}
                    name="name"
                    value={taskName}
                    onChange={(e) => rename(e.target.value)}
                    placeholder="写下具体的下一步"
                  />
                </label>
                <GroupPicker
                  value={selectedGroup}
                  choose={chooseGroup}
                  parent={parentGoal?.title}
                />
                {!selectedGroup && (
                  <label>
                    任务组名称
                    <input
                      required
                      name="newGroup"
                      defaultValue={parentGoal ? "目标任务" : "日常事务"}
                      maxLength={100}
                    />
                  </label>
                )}
              </div>
              {!task && (
                <details className="sop-choice">
                  <summary>
                    {source
                      ? "已套用 · " +
                        b.sops?.find((s) => s.id === source)?.title
                      : "从头写"}
                    　·　选择 SOP
                  </summary>
                  <input
                    aria-label="搜索 SOP"
                    placeholder="搜索 SOP"
                    type="search"
                    value={find}
                    onChange={(e) => filter(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.preventDefault();
                    }}
                  />
                  <div>
                    {[
                      { id: "", title: "从头写", body: "" },
                      ...(b.sops ?? []).filter((s) =>
                        s.title
                          .toLowerCase()
                          .includes(find.trim().toLowerCase()),
                      ),
                    ].map((s) => (
                      <button
                        type="button"
                        key={s.id}
                        aria-pressed={s.id === source}
                        onClick={(e) => {
                          drafts.current.set(source, [taskName, doc]);
                          const [title, body] = drafts.current.get(s.id) ?? [
                            s.id ? s.title : "",
                            fresh(s.body),
                          ];
                          rename(title);
                          setDraft(splitDoc(body));
                          tab("content");
                          pick(s.id);
                          filter("");
                          e.currentTarget.closest("details")!.open = false;
                        }}
                      >
                        {s.title}
                      </button>
                    ))}
                  </div>
                  {!b.sops?.length && (
                    <small>在「目标与任务 → SOP」中添加常用流程。</small>
                  )}
                </details>
              )}

              <div className="editor-panel" hidden={panel !== "content"}>
                <TaskContent
                  items={draft.checklist}
                  change={(checklist) => setDraft({ ...draft, checklist })}
                  note={draft.note}
                  edit={(note) => setDraft({ ...draft, note })}
                  day={
                    repeat
                      ? task?.repeat
                        ? progressDate
                        : "每日循环"
                      : undefined
                  }
                />
              </div>
              <div
                className="editor-panel timing-panel"
                hidden={panel !== "time"}
              >
                <div className="split">
                  {dField(
                    "截止日期（可选）",
                    "deadline",
                    task?.deadline ?? "",
                    false,
                  )}
                  <label>
                    重要性
                    <select
                      name="importance"
                      defaultValue={task?.importance ?? ""}
                    >
                      <option value="">自动判断</option>
                      <option value="high">高</option>
                      <option value="normal">中</option>
                      <option value="low">低</option>
                    </select>
                  </label>
                </div>
                <div className="split">
                  <label className="tick-option">
                    <input
                      type="checkbox"
                      checked={repeat}
                      onChange={(e) => setRepeat(e.target.checked)}
                    />
                    每日循环
                  </label>
                  {repeat && (
                    <label className="tick-option">
                      <input
                        type="checkbox"
                        name="check"
                        defaultChecked={task?.repeat?.check}
                      />
                      加入每日打卡
                    </label>
                  )}
                </div>
                {repeat && (
                  <>
                    <div className="split">
                      {dField("循环开始", "since", task?.repeat?.since ?? date)}
                      {dField(
                        "循环至（可选）",
                        "through",
                        task?.repeat?.until ? add(task.repeat.until, -1) : "",
                        false,
                      )}
                    </div>
                    {slotFields(task?.repeat)}
                    <small>
                      每天独立完成，留空结束日期将持续循环。截止日期只作提醒。
                    </small>
                  </>
                )}
                {!task && !repeat && (
                  <>
                    <label>
                      安排日期（可选）
                      <input
                        name="date"
                        type="date"
                        value={scheduleDate}
                        onChange={(e) => setScheduleDate(e.target.value)}
                      />
                    </label>
                    {scheduleDate ? (
                      <>
                        <button
                          className="text-btn clear-date"
                          type="button"
                          onClick={() => setScheduleDate("")}
                        >
                          先不安排日期
                        </button>
                        {slotFields()}
                      </>
                    ) : (
                      <small>
                        先放在日历的「待安排」里，想好后拖到某一天。截止日只作提醒。
                      </small>
                    )}
                  </>
                )}
                {task && (
                  <button
                    type="button"
                    className="soft"
                    onClick={() => open({ kind: "schedule", id: item, date })}
                  >
                    <CalendarPlus />
                    安排到日历
                  </button>
                )}
              </div>
              {task && panel === "history" && (
                <div className="editor-panel history-view">
                  <div className="task-facts">
                    {task.created && <span>创建于 {task.created}</span>}
                    {task.edited && <span>更新于 {task.edited}</span>}
                    {task.finished && <span>完成于 {task.finished}</span>}
                  </div>
                  {task.repeat && <History task={task} today={today} />}
                  <h3>计时记录</h3>
                  {!records.length && <small>还没有关联的计时记录</small>}
                  {records.map((r) => (
                    <article key={r.id}>
                      <small>
                        {day(r.start)} · {clock(r.start)} –{" "}
                        {r.end ? clock(r.end) : "进行中"}
                      </small>
                      <strong>{r.title}</strong>
                      {r.note && <p>{r.note}</p>}
                    </article>
                  ))}
                </div>
              )}
              {task && panel === "sop" && (
                <ExtractSop
                  task={task}
                  title={taskName}
                  doc={doc}
                  onExit={() => tab("content")}
                />
              )}
            </>
          )}
          {kind === "schedule" && (
            <>
              <label>
                选择任务
                <select
                  required
                  value={selected}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">请选择</option>
                  {b.tasks
                    .filter((t) => !t.done || t.id === selected)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                </select>
              </label>
              <div className="fields" key={planDate + selected}>
                <label>
                  安排日期
                  <input
                    required
                    type="date"
                    value={planDate}
                    onChange={(e) => onDate(e.target.value)}
                  />
                </label>
                {slotFields(agenda ?? (repeated ? rule : null))}
              </div>
              {repeated && (
                <small>
                  循环任务只调整所选日期。保存可恢复已移出的当天安排。
                </small>
              )}
              {(agenda || repeated) && (
                <button
                  type="button"
                  className="danger"
                  onClick={() =>
                    complete((w) => {
                      if (repeated) tick(w, selected, planDate, "skip");
                      w.plans = w.plans.filter(
                        (p) => p.task !== selected || p.date !== planDate,
                      );
                    }, "已移出当天日程")
                  }
                >
                  移出 {short(planDate)} 日程
                </button>
              )}
              <button
                type="button"
                className="soft"
                onClick={() => open({ kind: "task", date: planDate || date })}
              >
                新建任务并安排
              </button>
            </>
          )}
          {kind === "habit" && (
            <>
              {nameField("打卡名称", habit?.title, "例如，阅读 20 分钟")}
              <div className="split">
                {!habit && dField("开始日期", "since", date)}
                {timeField(habit?.time)}
              </div>
              <small>每天自动加入日程。可以单独移出某一天。</small>
            </>
          )}
          {kind === "row" && target && (
            <>
              {task && (
                <>
                  <TaskNote task={task} date={date} />
                  <ExtractSop
                    task={task}
                    title={task.title}
                    doc={noteOn(task, date)}
                  />
                </>
              )}
              <p>
                {target.caption}
                {target.deadline ? " · " + short(target.deadline) + "截止" : ""}
              </p>
              <label>
                调整象限
                <select name="q" defaultValue={q ?? -1}>
                  <option value={-1}>使用默认分类</option>
                  {quadrant.map((v, i) => (
                    <option value={i} key={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <div className="actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    open({
                      kind: task ? "task" : "habit",
                      id: item,
                      date,
                    })
                  }
                >
                  <Pencil />
                  编辑
                </button>
                {task && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => open({ kind: "schedule", id: item, date })}
                  >
                    <CalendarPlus />
                    安排日程
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    if (active) {
                      notice("请先结束正在进行的记录");
                      return;
                    }
                    complete(
                      (w) =>
                        w.logs.push({
                          id: id(),
                          title: target.title,
                          item: target.id,
                          start: Date.now(),
                          end: null,
                          note: "",
                        }),
                      "已开始计时",
                    );
                  }}
                >
                  <Play />
                  开始计时
                </button>
              </div>
              {target.recurring && (
                <button
                  type="button"
                  className="danger"
                  onClick={() =>
                    complete(
                      (w) => tick(w, item!, date, "skip"),
                      "已移出当天日程",
                    )
                  }
                >
                  {target.daily ? "移出当天日程，不打卡" : "移出当天日程"}
                </button>
              )}
            </>
          )}
          {kind === "activity" && (
            <div className="fields" key={String(switching)}>
              {nameField(
                "活动名称",
                switching ? "" : log?.title,
                "例如，整理阅读笔记",
              )}
              <LogFields log={switching ? undefined : log} />
              {log?.autoUntil && !log.end && !switching && (
                <small>
                  来自固定时段，将在 {clock(log.autoUntil)} 自动结束。
                </small>
              )}
              <span>随笔</span>
              <MarkdownEditor
                label="随笔"
                name="note"
                value={note}
                onChange={setNote}
                rows={4}
              />
              {log && !log.end && !switching && (
                <div className="actions">
                  <button
                    className="btn"
                    type="button"
                    onClick={(e) => {
                      const data = new FormData(e.currentTarget.form!);
                      setNote("");
                      switchTo(activity(data, log.title));
                    }}
                  >
                    切换活动
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={(e) => {
                      const form = new FormData(e.currentTarget.form!);
                      complete((w) => {
                        const l = w.logs.find((x) => x.id === log.id)!;
                        Object.assign(l, activity(form, log.title), {
                          end: Date.now(),
                        });
                      }, "计时已结束");
                    }}
                  >
                    <Square />
                    结束并保存
                  </button>
                </div>
              )}
              {switching && (
                <small>开始新活动时，会同时结束「{active?.title}」。</small>
              )}
            </div>
          )}
          {kind === "idea" && (
            <>
              <small>
                {short(idea ? day(idea.created) : today)} · 写下此刻的想法
              </small>
              <MarkdownEditor
                label="富文本正文"
                value={doc}
                onChange={update}
                rows={8}
              />
            </>
          )}
          {kind === "remove" && (
            <p>
              确定删除「
              {sop?.title ??
                goal?.title ??
                group?.title ??
                task?.title ??
                (idea ? "这条想法" : log?.title)}
              」？
              {goal
                ? "其任务组将独立保留。"
                : task
                  ? "相关排期也会被移除。"
                  : ""}
              此操作无法撤销。
            </p>
          )}
          {kind !== "task" && error && <p className="error">{error}</p>}
          {toast && <small role="status">{toast}</small>}
        </div>
        {kind === "task" && error && (
          <div role="alert" className="editor-error">
            {error}
          </div>
        )}
        <footer hidden={panel === "sop"}>
          {kind === "task" && task && (
            <button
              type="button"
              className="text-btn"
              onClick={() => tab("sop")}
            >
              提取为 SOP
            </button>
          )}
          {removable && kind !== "task" && (
            <button
              className="icon error"
              type="button"
              aria-label="删除"
              onClick={() => open({ kind: "remove", id: item })}
            >
              <Trash2 />
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => open(null)}>
            取消
          </button>
          <button
            disabled={busy}
            type="submit"
            className={kind === "remove" ? "danger" : "primary"}
          >
            {kind === "activity" && (!log || switching)
              ? "开始计时"
              : kind === "remove"
                ? "确认删除"
                : kind === "examples"
                  ? "载入示例"
                  : "保存"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

function GroupPicker({
  value,
  choose,
  parent,
}: {
  value: string;
  choose: (id: string) => void;
  parent?: string;
}) {
  const { board } = useOS();
  const [query, search] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const goals = new Map(board.goals.map((g) => [g.id, g.title]));
  const options = board.groups.map((g) => ({
    ...g,
    path: goals.get(g.goal ?? "") ?? "独立任务组",
  }));
  const current = options.find((g) => g.id === value);
  const create = parent
    ? "＋ 在「" + parent + "」下新建任务组"
    : "＋ 新建独立任务组";
  const matches = options
    .filter((g) =>
      (g.path + " " + g.title)
        .toLowerCase()
        .includes(query?.trim().toLowerCase() ?? ""),
    )
    .sort((a, b) => a.path.localeCompare(b.path, "zh"));
  function close() {
    search(null);
    trigger.current?.focus();
  }
  function pick(id: string) {
    choose(id);
    close();
  }
  return (
    <div
      className="group-picker"
      onKeyDown={(e) => {
        if (query !== null && e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) search(null);
      }}
    >
      <label htmlFor="group-trigger">所属任务组</label>
      <button
        ref={trigger}
        id="group-trigger"
        type="button"
        value={value}
        aria-expanded={query !== null}
        onClick={() => search(query === null ? "" : null)}
      >
        <span>
          {current ? (
            <>
              <small>{current.path} / </small>
              {current.title}
            </>
          ) : (
            create
          )}
        </span>
        ⌄
      </button>
      {query !== null && (
        <div className="group-options">
          <input
            autoFocus
            type="search"
            aria-label="搜索目标或任务组"
            placeholder="搜索目标或任务组"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (!e.nativeEvent.isComposing && matches.length)
                  pick(matches[0].id);
              }
              if (e.key === "ArrowDown") {
                e.preventDefault();
                e.currentTarget.parentElement?.querySelector("button")?.focus();
              }
            }}
          />
          <div>
            {matches.map((g) => (
              <button
                type="button"
                key={g.id}
                aria-pressed={g.id === value}
                onClick={() => pick(g.id)}
              >
                <small>{g.path}</small>
                {g.title}
              </button>
            ))}
            {!matches.length && <small>未找到匹配的任务组</small>}
          </div>
          <button type="button" onClick={() => pick("")}>
            {create}
          </button>
        </div>
      )}
    </div>
  );
}
