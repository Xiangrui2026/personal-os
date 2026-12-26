import { usePersonalReview } from "./PersonalReview";
import { paginate } from "./Pager";
import {
  ModelProfiles,
  blankModels,
  ThinkingSelect,
  defaultLevel,
} from "./ModelProfiles";
import { DesktopAction } from "./DesktopTools";
import { Devices } from "./Devices";
import { useReviewStream } from "./ReviewStream";
import { Tokens } from "./Tokens";
import { useEffect, useState, useRef } from "react";
import {
  Check,
  KeyRound,
  Lightbulb,
  NotebookPen,
  NotebookTabs,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "./api";
import {
  clock,
  plain,
  day,
  periods,
  span,
  short,
  weekday,
  type Report,
  type Settings,
  type Config,
  type Period,
} from "./model";
import { DateNav, Section, Empty, useOS } from "./ui";
import { RichView, MarkdownEditor } from "./Markdown";

export function Ideas() {
  const { board, open } = useOS();
  const [page, show] = useState(0);
  const [id, read] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const idea = board.ideas.find((i) => i.id === id);
  const list = paginate(board.ideas, page, (n) => {
    show(n);
    document.querySelector(".idea-cards")?.scrollIntoView({ block: "start" });
  });
  return (
    <>
      <Section
        title="Idea 速记"
        subtitle="想法同步到各端。可在 Windows 应用中配置自动总结与归档。"
      >
        <button className="primary" onClick={() => open({ kind: "idea" })}>
          <Plus />
          记下想法
        </button>
      </Section>
      <div className="groups idea-cards">
        {list.items.map((i) => (
          <article className="panel note" key={i.id}>
            <div className="row">
              <small>
                <Lightbulb />
                {day(i.created)} · {clock(i.created)}
              </small>
              <button
                className="icon"
                aria-label="编辑想法"
                onClick={() => open({ kind: "idea", id: i.id })}
              >
                <Pencil />
              </button>
            </div>
            <button
              className="idea-preview"
              onClick={() => {
                read(i.id);
                dialog.current?.showModal();
              }}
            >
              <span>{plain(i.body).slice(0, 500)}</span>
              <b>展开全文 ›</b>
            </button>
          </article>
        ))}
      </div>
      {list.controls}
      <dialog
        ref={dialog}
        className="idea-reader"
        aria-label="速记全文"
        onClose={() => read(undefined)}
      >
        <div className="dialog-head">
          <strong>
            {idea && day(idea.created) + " · " + clock(idea.created)}
          </strong>
          <button className="btn" onClick={() => dialog.current?.close()}>
            关闭
          </button>
        </div>
        {idea && <RichView value={idea.body} />}
      </dialog>
      {!board.ideas.length && (
        <Empty title="还没有记录想法" icon={<Lightbulb />}>
          点击任意页面上方的「速记」即可快速记录。
        </Empty>
      )}
    </>
  );
}
const defaultTopics = ["今天发生了什么", "感受与思考", "明天想做的事"];
export function Diary() {
  const { board, date, save, busy, notice } = useOS();
  const [template, setTemplate] = useState<{
    name: string;
    body: string;
    base: string;
  } | null>(null);
  const [adding, create] = useState(false),
    [name, rename] = useState("");
  const topics = [...new Set([...defaultTopics, ...board.topics])];
  const [draft, set] = useState<Record<string, { base: string; text: string }>>(
    {},
  );
  const entries = board.diary.filter((e) => e.date === date);
  const unsaved = Object.keys(draft).length > 0;
  useEffect(() => {
    if (!unsaved) return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [unsaved]);
  async function persist() {
    const edits = Object.entries(draft).map(([key, value]) => ({
      date: key.slice(0, 10),
      topic: key.slice(10),
      ...value,
    }));
    if (
      edits.some(
        (edit) =>
          (board.diary.find(
            (e) => e.date === edit.date && e.topic === edit.topic,
          )?.body ?? "") !== edit.base,
      )
    ) {
      notice("另一台设备已编辑同一主题，请复制当前文字后刷新核对");
      return;
    }
    if (
      await save((b) => {
        for (const e of edits) {
          b.diary = b.diary.filter(
            (item) => item.date !== e.date || item.topic !== e.topic,
          );
          if (e.text.trim())
            b.diary.push({ topic: e.topic, date: e.date, body: e.text });
        }
      }, "日记已同步")
    )
      set({});
  }
  return (
    <>
      <Section title="日记" subtitle="同一天的各个主题组成一篇日记。">
        <DateNav />
        <DesktopAction action="sync" disabled={busy || unsaved} />
        <button
          className="primary"
          disabled={busy || !unsaved}
          onClick={persist}
        >
          {unsaved ? <Save /> : <Check />}
          {unsaved ? "保存日记" : "已保存"}
        </button>
      </Section>
      <article className="panel wide paper">
        <div className="row">
          <h2>
            {short(date)} · 星期{weekday(date)}
          </h2>
          <button className="btn" onClick={() => create(!adding)}>
            <Plus />
            添加主题
          </button>
        </div>
        {adding && (
          <form
            className="topic"
            onSubmit={async (e) => {
              e.preventDefault();
              const v = name.trim();
              if (!v || topics.includes(v)) return notice("请填写新的主题");
              if (await save((b) => b.topics.push(v))) {
                rename("");
                create(false);
              }
            }}
          >
            <input
              autoFocus
              required
              aria-label="新主题"
              value={name}
              maxLength={80}
              onChange={(e) => rename(e.target.value)}
              placeholder="主题名称"
            />
            <button className="primary">添加</button>
          </form>
        )}
        {topics.map((topic) => {
          const key = date + topic,
            entry = entries.find((e) => e.topic === topic);
          const configured = Object.hasOwn(board.templates ?? {}, topic)
            ? board.templates![topic]
            : "";
          const fresh = configured
            .split("{{日期}}")
            .join(date)
            .split("{{星期}}")
            .join("星期" + weekday(date));
          const base = entry?.body ?? "";
          const writing = template?.name === topic;
          return (
            <section className="diary-section" key={key}>
              <div className="row">
                <h3>
                  <NotebookPen />
                  {topic}
                </h3>
                <button
                  className="text-btn"
                  aria-label={"编辑模板 " + topic}
                  onClick={() =>
                    setTemplate({
                      name: topic,
                      body: configured,
                      base: configured,
                    })
                  }
                >
                  <Pencil />
                  编辑模板
                </button>
              </div>
              {writing && template && (
                <section className="template">
                  <div className="row">
                    <strong>{topic} · 模板</strong>
                  </div>
                  <p className="muted">
                    适用于这个主题的空白日期。可插入 {"{{日期}}"} 和{" "}
                    {"{{星期}}"}。清空并保存可停用模板。
                  </p>
                  <MarkdownEditor
                    label="模板内容"
                    value={template.body}
                    onChange={(body) => setTemplate({ ...template, body })}
                  />
                  <div className="actions">
                    <button className="btn" onClick={() => setTemplate(null)}>
                      取消
                    </button>
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={async () => {
                        if (template.base !== configured)
                          return notice("模板已在其他设备更新，请重新打开。");
                        if (
                          await save((b) => {
                            b.templates = {
                              ...b.templates,
                              [topic]: template.body,
                            };
                          }, "模板已同步，已写的内容不变")
                        )
                          setTemplate(null);
                      }}
                    >
                      保存模板
                    </button>
                  </div>
                </section>
              )}
              {!entry && configured && !draft[key] && (
                <small>已套用模板，编辑后保存为日记。</small>
              )}
              <MarkdownEditor
                label={topic}
                value={draft[key]?.text ?? entry?.body ?? fresh}
                onChange={(text) =>
                  set({
                    ...draft,
                    [key]: { base: draft[key]?.base ?? base, text },
                  })
                }
                rows={4}
              />
            </section>
          );
        })}
        {unsaved && (
          <button className="primary" onClick={persist} disabled={busy}>
            <Save />
            保存日记
          </button>
        )}
      </article>
    </>
  );
}

export function Reviews() {
  const { settings, notice, go, date, setDate, today } = useOS();
  const [kind, select] = useState<Period>("week"),
    [reports, set] = useState<Report[]>([]);
  const { key, start } = span(date, kind);
  const { busy: pending, generate: stream, preview } = useReviewStream(key);
  const report = reports.find((r) => r.key === key);
  const personal = usePersonalReview(kind, date, report, load);
  function load() {
    return api<Report[]>("reviews")
      .then(set)
      .catch((e) => notice(e.message));
  }
  useEffect(() => {
    load();
  }, []);
  async function generate() {
    if (!settings.configured) return go("settings");
    try {
      if (!(await personal.persist())) return;
      await stream({ kind, date });
      await load();
      notice("复盘已生成");
    } catch (e) {
      notice((e as Error).message);
    }
  }
  const range = (key: string) => {
    const [k, d] = key.split(":");
    const p = span(d, k as Period);
    return p.start === p.end ? p.start : p.start + " 至 " + p.end;
  };
  return (
    <>
      <Section
        title="周期复盘"
        subtitle={
          settings.configured && settings.config.autoReview
            ? "每天北京时间 00:00 开始生成前一天的日报，其他复盘在对应周期结束后生成。"
            : "自动复盘未启用，可在 AI 设置中开启。"
        }
      >
        <DateNav />
        <DesktopAction action="sync" />
        <button className="btn" onClick={() => go("drafts")}>
          <NotebookTabs />
          复盘草稿
        </button>
      </Section>
      <div className="chips">
        {Object.entries(periods).map(([k, name]) => (
          <button
            key={k}
            className={kind === k ? "active" : ""}
            onClick={() => select(k as Period)}
          >
            {name}复盘
          </button>
        ))}
      </div>
      <div className="review-layout">
        <section className="panel paper">
          <h2>{periods[kind]}复盘</h2>
          <p className="muted">{range(key)}</p>
          {preview ??
            (report?.body && (
              <>
                <RichView value={report.body} />
                <small>
                  生成于 {day(report.created)} {clock(report.created)}
                </small>
              </>
            ))}
          {start <= today && personal.editor}
          <p className="muted">
            生成时会将本期目标与任务组、任务和日程、象限、打卡与跳过、计时与随笔、Idea、日记、整理后的草稿和个人复盘发给所选
            AI 服务商。周期复盘也会参考已生成的日报。重新生成会更新本期报告。
          </p>
          <button
            disabled={personal.pending || pending || start > today}
            className="primary"
            onClick={generate}
          >
            {pending ? <RefreshCw className="spin" /> : <Sparkles />}
            {pending
              ? "生成中…"
              : !settings.configured
                ? "配置 AI"
                : report?.body
                  ? "重新生成"
                  : "生成复盘"}
          </button>
        </section>
        <section className="panel archive">
          <h3>历史复盘</h3>
          {!reports.length && (
            <p className="muted">保存的个人复盘和 AI 报告会显示在这里。</p>
          )}
          {reports.map((r) => (
            <button
              key={r.key}
              className={r.key === key ? "active" : ""}
              onClick={() => {
                select(r.key.split(":")[0] as Period);
                setDate(r.key.split(":")[1]);
              }}
            >
              {periods[r.key.split(":")[0] as Period]}复盘
              <small>
                {range(r.key)}
                {!r.body ? " · 手写" : ""}
              </small>
            </button>
          ))}
        </section>
      </div>
    </>
  );
}
export function Preferences() {
  const { settings, setSettings, notice } = useOS();
  const [cfg, set] = useState<Config>(settings.config),
    [models, setModels] = useState(settings.models ?? blankModels),
    [key, input] = useState(""),
    [busy, wait] = useState(false);
  function change(provider: Config["provider"]) {
    set({
      ...cfg,
      provider,
      visionModel: "",
      thinking: undefined,
      model:
        provider === "openai"
          ? "gpt-4o-mini"
          : provider === "deepseek"
            ? "deepseek-flash"
            : "",
      base: "",
    });
    input("");
  }
  const same =
    settings.configured &&
    settings.config.provider === cfg.provider &&
    settings.config.base === cfg.base;
  async function save(remove: boolean) {
    wait(true);
    try {
      await api(
        "settings",
        { config: cfg, key: key.trim(), remove, models },
        "PUT",
      );
      const next = await api<Settings>("settings");
      setSettings(next);
      set(next.config);
      setModels(next.models ?? blankModels);
      input("");
      notice(remove ? "密钥已移除" : "设置已保存");
    } catch (e) {
      notice((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Section
        title="AI 设置与访问令牌"
        subtitle="设置只对当前 IAM 账号生效。"
      />
      <form
        className="panel wide fields settings"
        onSubmit={(e) => {
          e.preventDefault();
          save(false);
        }}
      >
        <div className="row">
          <h2>默认模型服务</h2>
          <small>{settings.configured ? "已配置密钥" : "尚未配置"}</small>
        </div>
        <label>
          服务商
          <select
            value={cfg.provider}
            onChange={(e) => change(e.target.value as Config["provider"])}
          >
            <option value="deepseek">DeepSeek</option>
            <option value="openai">OpenAI</option>
            <option value="anthropic">Anthropic</option>
            <option value="custom">第三方 OpenAI 兼容接口</option>
          </select>
        </label>
        {cfg.provider === "custom" && (
          <label>
            接口基础地址
            <input
              required
              type="url"
              pattern="https://.*"
              placeholder="https://example.com/v1"
              value={cfg.base}
              onChange={(e) => set({ ...cfg, base: e.target.value })}
            />
            <small>
              使用公网 HTTPS 地址，系统会自动附加
              /chat/completions。只填写你信任的服务。
            </small>
          </label>
        )}
        <label>
          模型名称
          <input
            required
            value={cfg.model}
            onChange={(e) => set({ ...cfg, model: e.target.value })}
          />
        </label>
        <label>
          思考强度
          <ThinkingSelect
            label="默认服务思考强度"
            value={defaultLevel(cfg)}
            onChange={(thinking) => set({ ...cfg, thinking })}
          />
          <small>
            强度越高，等待时间和费用可能越高。DeepSeek
            的低、中、高均为开启。若接口明确拒绝思考参数，将尝试使用模型默认设置。
          </small>
        </label>
        <label>
          草稿视觉模型（可选）
          <input
            maxLength={160}
            value={cfg.visionModel ?? ""}
            placeholder="留空使用上面的模型"
            onChange={(e) => set({ ...cfg, visionModel: e.target.value })}
          />
          <small>
            也用于文献批注识别。可在下方为两者单独选择支持图像输入的模型。
          </small>
        </label>
        <label>
          <KeyRound /> API Key
          <input
            type="password"
            value={key}
            required={!same}
            autoComplete="new-password"
            onChange={(e) => input(e.target.value)}
            placeholder={
              same ? "已加密保存，留空保持不变" : "输入自己的 API Key"
            }
          />
        </label>
        <p className="muted">
          服务端加密保存密钥。调用可能产生费用，失败时不会自动转给其他服务商。点击日历中的「AI
          推荐」会发送候选任务、组和目标名称、截止日、重要性及当日待办数量和固定时长。
        </p>
        <ModelProfiles
          config={cfg}
          data={models}
          initial={settings.models ?? blankModels}
          onChange={setModels}
        />
        <label className="opt">
          <input
            type="checkbox"
            checked={cfg.autoSort}
            onChange={(e) => set({ ...cfg, autoSort: e.target.checked })}
          />
          <span>
            新建任务时自动分类
            <small>
              只发送新任务的名称、日期、截止日、重要性和打卡标记。点击「AI
              分类」可重新分配当天全部任务。
            </small>
          </span>
        </label>
        <label className="opt">
          <input
            type="checkbox"
            checked={cfg.autoReview}
            onChange={(e) => set({ ...cfg, autoReview: e.target.checked })}
          />
          <span>
            云端自动复盘
            <small>
              将本期计划、日程、象限、打卡、活动与随笔、Idea、日记、草稿、阅读笔记、文献摘要和个人复盘发送给所选服务商。每日分析会逐页识别草稿图片并将想法存入
              Idea 速记。每天北京时间 00:00
              开始生成前一天的日报。周、月、季度、年度复盘会参考日报及原始记录，可能多次调用。
            </small>
          </span>
        </label>
        <details className="system-prompt">
          <summary>查看每日复盘主提示词</summary>
          <p>{settings.dailyInstruction}</p>
        </details>
        <label>
          每日复盘补充提示词
          <textarea
            rows={4}
            maxLength={4000}
            value={cfg.dailyPrompt ?? ""}
            onChange={(e) => set({ ...cfg, dailyPrompt: e.target.value })}
            placeholder="例如，关注每天的深度工作时长和论文进展，结尾列出最重要的下一步。"
          />
          <small>
            每次生成日报时使用，仅对你的账号生效。只涉及某一天的事实请填入该日个人复盘。
          </small>
        </label>
        <div className="actions">
          <button className="primary" disabled={busy}>
            <Save />
            保存设置
          </button>
          {settings.configured && (
            <button
              type="button"
              disabled={busy}
              className="danger"
              onClick={() =>
                confirm("移除此账号的全部 AI 密钥、功能分配并关闭自动调用？") &&
                save(true)
              }
            >
              <Trash2 />
              移除全部密钥
            </button>
          )}
        </div>
      </form>
      <Devices />
      <Tokens />
    </>
  );
}
