import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronRight,
  Download,
  Expand,
  FileText,
  Lightbulb,
  LoaderCircle,
  NotebookTabs,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api, ApiError, aiRequest } from "./api";
import { clock, plain } from "./model";
import { DateNav, Section, useOS } from "./ui";
import { MarkdownEditor, RichView } from "./Markdown";
import "./drafts.css";

type PaperPage = {
  page: number;
  version: number;
  markdown: string | null;
  ideas: string[];
  error: string | null;
};
type Paper = {
  id: string;
  created: number;
  mime: string;
  size: number;
  pages: PaperPage[];
};
type Folder = {
  date: string;
  history: { date: string; pages: number }[];
  drafts: Paper[];
};
type Slip = { key: string; file: Paper; index: number; page: PaperPage };
type Edits = Record<string, { version: number; text: string }>;
type Receipt = { id: string; pages: number; duplicate: boolean };
type Result = { processed: number; failed: number; ideas: number };
const fileUrl = (id: string) => "/api/drafts/" + id;
const path = (item: Slip) => fileUrl(item.file.id) + "/pages/" + item.page.page;
const caption = ({ page, index }: Slip) =>
  "文件 " + (index + 1) + " · 第 " + page.page + " 页";

function LargePage({ item, close }: { item: Slip; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [actual, zoom] = useState(false);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className="draft-full"
      ref={ref}
      onCancel={close}
      aria-label="查看原页"
    >
      <header>
        <b>{caption(item)}</b>
        <button onClick={() => zoom(!actual)}>
          {actual ? "适合屏幕" : "放大"}
        </button>
        <button aria-label="关闭原页" onClick={close}>
          <X />
        </button>
      </header>
      <div>
        <img
          className={actual ? "actual" : ""}
          alt="草稿原页"
          src={path(item)}
        />
      </div>
    </dialog>
  );
}

function Note({
  item,
  edit,
  setEdit,
  onSaved,
  refresh,
  disabled,
}: {
  item: Slip;
  edit?: Edits[string];
  setEdit: (v?: Edits[string]) => void;
  onSaved: (submitted: Edits[string], version: number) => void;
  refresh: () => void;
  disabled: boolean;
}) {
  const { board, notice, go, open } = useOS();
  const [saving, save] = useState(false);
  const [problem, fail] = useState("");
  const [large, preview] = useState(false);
  const { file, page } = item;
  async function persist() {
    if (!edit || saving) return;
    save(true);
    try {
      const result = await api<{ version: number }>(
        path(item).slice(5),
        { version: edit.version, markdown: edit.text },
        "PUT",
      );
      onSaved(edit, result.version);
      refresh();
      notice("已保存提交的内容，将纳入复盘");
    } catch (e) {
      fail(
        e instanceof ApiError && e.status === 409
          ? "其他设备已经更新了此页。请复制需要保留的文字，取消编辑后重新核对。"
          : (e as Error).message,
      );
      refresh();
    } finally {
      save(false);
    }
  }
  const ready = page.markdown !== null;
  return (
    <section
      className={"draft-note panel" + (ready || edit ? " has-text" : "")}
      aria-label="草稿详情"
    >
      <div className="draft-note-head">
        <div>
          <b>{caption(item)}</b>
          <small>
            {file.mime.split("/")[1].toUpperCase()} ·{" "}
            {Math.max(1, Math.round(file.size / 1024))} KB ·{" "}
            {clock(file.created)} 上传
          </small>
        </div>
        <a className="text-btn" href={fileUrl(file.id) + "/original"} download>
          <Download />
          原文件
        </a>
      </div>
      <div className="draft-columns">
        <button
          className="draft-page"
          aria-label="查看原页"
          onClick={() => preview(true)}
        >
          <img src={path(item)} alt={caption(item)} />
          <span>
            <Expand />
            放大原页
          </span>
        </button>
        <article className="draft-text">
          <div className="row">
            <h2>
              <FileText />
              整理稿
            </h2>
            {!edit && (
              <button
                disabled={disabled}
                className="text-btn"
                onClick={() => {
                  fail("");
                  setEdit({ version: page.version, text: page.markdown ?? "" });
                }}
              >
                <Pencil />
                {ready ? "编辑" : "手动整理"}
              </button>
            )}
          </div>
          {edit ? (
            <>
              <MarkdownEditor
                label="草稿正文"
                rows={12}
                value={edit.text}
                onChange={(text) => setEdit({ ...edit, text })}
                placeholder="输入 Markdown，可使用表格和 LaTeX 公式…"
              />
              {!ready && (
                <small>手动保存后，AI 不会覆盖此页或自动提取想法。</small>
              )}
              {problem && (
                <p className="error" role="alert">
                  {problem}
                </p>
              )}
              <div className="actions">
                <button
                  className="btn"
                  onClick={() => {
                    setEdit();
                    fail("");
                  }}
                  disabled={saving}
                >
                  取消编辑
                </button>
                <button
                  className="primary"
                  onClick={persist}
                  disabled={
                    disabled ||
                    saving ||
                    !edit.text.trim() ||
                    edit.text === page.markdown
                  }
                >
                  <Save />
                  保存草稿
                </button>
              </div>
            </>
          ) : ready ? (
            <>
              {page.markdown ? (
                <RichView value={page.markdown} />
              ) : (
                <p className="muted">这页的内容已整理为 Idea。</p>
              )}
            </>
          ) : (
            <div className="draft-pending">
              <NotebookTabs />
              <h3>{page.error ? "已保留原页" : "等待整理"}</h3>
              <p>
                {page.error ||
                  "生成每日复盘时会自动处理。也可以现在识别，或先手动写下内容。"}
              </p>
            </div>
          )}
          {page.ideas.length > 0 && (
            <div className="draft-ideas">
              <div className="row">
                <h3>
                  <Lightbulb />
                  提取的 Idea
                </h3>
                <button className="text-btn" onClick={() => go("ideas")}>
                  查看全部
                </button>
              </div>
              {page.ideas.map((id) => {
                const idea = board.ideas.find((i) => i.id === id);
                return idea ? (
                  <button key={id} onClick={() => open({ kind: "idea", id })}>
                    <span>{plain(idea.body)}</span>
                    <ChevronRight />
                  </button>
                ) : (
                  <small key={id}>此想法暂不可用</small>
                );
              })}
            </div>
          )}
        </article>
      </div>
      {large && <LargePage item={item} close={() => preview(false)} />}
    </section>
  );
}

// Keep unsaved pages alive when using the phone tabs. File bytes are never
// copied into the board, localStorage or the native widget bridge.
export function Drafts() {
  const { date, today, go, page, setDate, notice, settings } = useOS();
  const active = page === "drafts";
  const [folder, show] = useState<Folder>();
  const [selected, pick] = useState("");
  const [edits, write] = useState<Edits>({});
  const [rev, bump] = useState(0);
  const [job, stage] = useState("");
  const [error, fail] = useState("");
  const [loadError, loadFail] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const refresh = () => bump((n) => n + 1);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    async function load() {
      try {
        const value = await api<Folder>(
          "drafts?date=" + date,
          undefined,
          "GET",
          undefined,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          show(value);
          loadFail("");
        }
      } catch (e) {
        if (!controller.signal.aborted) loadFail((e as Error).message);
      }
    }
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 45000);
    const check = () => {
      if (!document.hidden) refresh();
    };
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      controller.abort();
      window.removeEventListener("focus", check);
    };
  }, [date, rev, active]);
  useEffect(() => {
    fail("");
    loadFail("");
  }, [date]);
  useEffect(() => {
    if (!Object.keys(edits).length) return;
    function guard(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [edits]);
  if (!active) return null;
  const files = folder?.date === date ? folder.drafts : undefined;
  const items: Slip[] = [];
  files?.forEach((file, index) =>
    file.pages.forEach((p) =>
      items.push({ key: file.id + "-" + p.page, file, index, page: p }),
    ),
  );
  const current = items.find((x) => x.key === selected) ?? items[0];
  const pending = items.filter((x) => x.page.markdown === null);
  const unsaved = items.some((i) => !!edits[i.key]);
  const busy = !!job;
  const uploadDisabled = busy || date > today;
  function edit(item: Slip, value?: Edits[string]) {
    write((prev) => {
      const next = { ...prev };
      if (value) next[item.key] = value;
      else delete next[item.key];
      return next;
    });
  }
  function saved(item: Slip, submitted: Edits[string], version: number) {
    // The network response can arrive after more typing or a tab switch.
    write((prev) => {
      const latest = prev[item.key];
      if (!latest || latest.version !== submitted.version) return prev;
      const next = { ...prev };
      if (latest.text === submitted.text) delete next[item.key];
      else next[item.key] = { ...latest, version };
      return next;
    });
  }
  async function upload(file: File) {
    if (uploadDisabled) return;
    if (!file.size || file.size > 16 * 1024 * 1024)
      return fail("请选择一个 16 MiB 以内的非空文件。");
    stage("上传并生成预览");
    fail("");
    try {
      const result = await api<Receipt>("drafts?date=" + date, file);
      pick(result.id + "-1");
      notice(
        result.duplicate
          ? "当天已上传这份草稿，已打开原记录"
          : "已保存 " + result.pages + " 页草稿",
      );
      refresh();
    } catch (e) {
      fail(
        e instanceof ApiError && e.status === 422
          ? "无法打开该文件。请检查图片或 PDF 是否损坏、加密或超过 12 页。"
          : (e as Error).message,
      );
    } finally {
      stage("");
    }
  }
  async function recognize() {
    if (!settings.configured) return go("settings");
    if (busy || unsaved || !pending.length) return;
    let label = "正在连接视觉模型";
    stage(label);
    fail("");
    try {
      const result = await aiRequest<Result>(
        "drafts/recognize",
        { date },
        (event) => {
          if (event.type === "stage") {
            label = event.label;
            refresh();
          }
          stage(
            label +
              (event.type === "progress"
                ? " · 已接收 " + event.count + " 字"
                : ""),
          );
        },
      );
      if (result.failed)
        fail(
          result.failed +
            " 页识别未完成，仍可查看原稿。请确认模型支持图像输入后重试。",
        );
      if (result.processed)
        notice(
          "已整理 " +
            result.processed +
            " 页，新增 " +
            result.ideas +
            " 条 Idea",
        );
    } catch (e) {
      fail((e as Error).message);
    } finally {
      stage("");
      refresh();
      window.dispatchEvent(new Event("personal-os:refresh"));
    }
  }
  async function remove(file: Paper) {
    if (
      !confirm(
        "删除这份文件及其 " +
          file.pages.length +
          " 页草稿和图块？已提取的 Idea 和已生成的报告将保留。",
      )
    )
      return;
    stage("正在删除");
    fail("");
    try {
      await api("drafts/" + file.id, undefined, "DELETE");
      pick("");
      refresh();
      notice("已删除这份草稿");
    } catch (e) {
      fail((e as Error).message);
    } finally {
      stage("");
    }
  }
  return (
    <div className="drafts">
      <Section title="复盘草稿" subtitle="按天收集手写页、公式和想法。">
        <DateNav />
        <button
          className="primary"
          disabled={uploadDisabled}
          onClick={() => input.current?.click()}
        >
          <Upload />
          上传草稿
        </button>
        <input
          hidden
          ref={input}
          aria-label="选择草稿文件"
          type="file"
          accept="application/pdf,image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void upload(file);
          }}
        />
      </Section>
      <div className="draft-tools">
        <label>
          有草稿的日期
          <select
            aria-label="草稿历史"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          >
            {!folder?.history.some((d) => d.date === date) && (
              <option value={date}>{date}</option>
            )}
            {folder?.history.map((d) => (
              <option key={d.date} value={d.date}>
                {d.date} · {d.pages} 页
              </option>
            ))}
          </select>
        </label>
        <button className="icon" onClick={refresh} aria-label="刷新草稿">
          <RefreshCw />
        </button>
        <span className="spacer" />
        <button className="text-btn" onClick={() => go("daily")}>
          <BookOpen />
          每日复盘
        </button>
      </div>
      {busy && (
        <p role="status" className="draft-status">
          <LoaderCircle className="spin" />
          {job}
        </p>
      )}
      {(error || loadError) && (
        <p className="warning" role="alert">
          {loadError || error}
        </p>
      )}
      {!files && !loadError ? (
        <p className="muted">正在获取当天草稿…</p>
      ) : files && !current ? (
        <div className="draft-empty panel">
          <div>
            <NotebookTabs />
          </div>
          <h2>
            {date > today ? "请选择今天或过去的日期" : "这一天还没有草稿"}
          </h2>
          <p>
            从 iPad 快捷指令发送，或选择一份 PDF、JPEG、PNG、WebP。每份最多 16
            MiB，PDF 最多 12 页。
          </p>
          <button className="btn" onClick={() => go("settings")}>
            设置快捷指令令牌
            <ChevronRight />
          </button>
        </div>
      ) : null}
      {current && (
        <>
          <div
            className={
              "draft-batch panel" + (!pending.length ? " is-ready" : "")
            }
          >
            <div>
              <b>
                {files?.length} 份文件 · {items.length} 页
                {pending.length ? " · " + pending.length + " 页待处理" : ""}
              </b>
              <small>
                {unsaved
                  ? "保存或取消本日未完成的编辑后再识别。"
                  : pending.length
                    ? "识别将把待处理页发送给选定的视觉模型，可能产生费用。"
                    : "草稿正文已纳入每日和周期复盘材料。"}
              </small>
            </div>
            {pending.length > 0 ? (
              <button
                className="soft"
                disabled={busy || unsaved}
                onClick={recognize}
              >
                <Sparkles />
                {settings.configured
                  ? pending.some((p) => p.page.error)
                    ? "重试识别"
                    : "立即识别"
                  : "配置视觉模型"}
              </button>
            ) : (
              <span>
                <Check />
                已整理
              </span>
            )}
          </div>
          <div
            className={"draft-layout" + (items.length === 1 ? " single" : "")}
          >
            {items.length > 1 && (
              <aside aria-label="草稿页列表">
                {items.map((item) => (
                  <button
                    key={item.key}
                    aria-pressed={item.key === current.key}
                    onClick={() => pick(item.key)}
                  >
                    <img src={path(item)} loading="lazy" alt="" />
                    <span>
                      {caption(item)}
                      <small>
                        {edits[item.key]
                          ? "编辑中"
                          : item.page.error
                            ? "待重试"
                            : item.page.markdown !== null
                              ? "已整理"
                              : "待识别"}
                      </small>
                    </span>
                  </button>
                ))}
              </aside>
            )}
            <div>
              <Note
                key={current.key}
                item={current}
                edit={edits[current.key]}
                setEdit={(v) => edit(current, v)}
                onSaved={(submitted, version) =>
                  saved(current, submitted, version)
                }
                disabled={busy}
                refresh={refresh}
              />
              <div className="draft-remove">
                <button
                  className="danger"
                  onClick={() => remove(current.file)}
                  disabled={
                    busy ||
                    current.file.pages.some(
                      (p) => !!edits[current.file.id + "-" + p.page],
                    )
                  }
                >
                  <Trash2 />
                  删除本份文件
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
