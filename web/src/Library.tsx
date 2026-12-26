import { AIProgress, phaseLabel } from "./AIProgress";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Copy,
  Download,
  FileText,
  LibraryBig,
  NotebookPen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Tablet,
  X,
} from "lucide-react";
import { DesktopAction } from "./DesktopTools";
import { api, aiRequest } from "./api";
import { MarkdownEditor, RichView } from "./Markdown";
import { clock, day, pageNames } from "./model";
import { Empty, Section, useOS } from "./ui";

const kinds = { paper: "论文", book: "书籍" };
const noteKinds = {
  note: "笔记",
  thought: "随笔",
  annotation: "iPad 批注",
  zotero: "Zotero 笔记",
};
const statusText = {
  idle: "尚未整理",
  pending: "等待整理",
  running: "正在整理",
  ready: "已整理",
  failed: "整理失败",
};
type Item = {
  id: string;
  kind: keyof typeof kinds;
  title: string;
  authors: string;
  year: string;
  doi: string;
  url: string;
  sourceKey: string;
  categories: string[];
  tags: string[];
  abstractEn: string;
  abstractZh: string;
  summary: string;
  merged: string;
  updated: number;
  autoMerge: boolean;
  mergeStatus: keyof typeof statusText;
};
type Note = {
  id: string;
  kind: keyof typeof noteKinds;
  body: string;
  page: number | null;
  created: number;
};
type PaperFile = { id: string; created: number; pages: number; size: number };
type Entry = Item & { notes: Note[]; files: PaperFile[] };
type Edit =
  { type: "item"; item?: Item } | { type: "note"; item: Item; note?: Note };
type Filter = Item["kind"] | "all";
const path = (id: string) => "library/" + encodeURIComponent(id);
const dateTime = (ms: number) => day(ms) + " " + clock(ms);
const processing = (item: Item) =>
  item.mergeStatus === "running" || item.mergeStatus === "pending";
function source(item: Item) {
  if (item.sourceKey.startsWith("zotero:")) return "Zotero";
  if (item.sourceKey.startsWith("book:")) return "iCloud";
  if (item.sourceKey.startsWith("pdf:")) return "PDF";
  return "";
}

function Editor({
  edit,
  initialKind,
  close,
  saved,
}: {
  edit: Edit;
  initialKind: Item["kind"];
  close: () => void;
  saved: (entry: Entry) => void;
}) {
  const { item } = edit;
  const note = edit.type === "note" ? edit.note : undefined;
  const title =
    edit.type === "note"
      ? note
        ? "编辑阅读记录"
        : "写阅读记录"
      : item
        ? "编辑条目"
        : "添加条目";
  const ref = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState(item?.kind ?? initialKind);
  const [body, setBody] = useState(note?.body ?? "");
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const get = (name: string) => String(form.get(name) ?? "").trim();
    if (edit.type === "note" && (!body.trim() || body.length > 100000))
      return fail("请输入 1 至 100000 字的阅读记录");
    if (edit.type === "item" && !get("title")) return fail("请填写标题");
    wait(true);
    fail("");
    try {
      const result =
        edit.type === "note"
          ? await api<Entry>(
              path(edit.item.id) +
                "/notes" +
                (note ? "/" + encodeURIComponent(note.id) : ""),
              { kind: get("kind"), body, page: Number(get("page")) || null },
              note ? "PUT" : "POST",
            )
          : await api<Entry>(
              item ? path(item.id) : "library",
              {
                kind,
                title: get("title"),
                authors: get("authors"),
                year: get("year"),
                doi: get("doi"),
                url: get("url"),
                autoMerge: form.has("autoMerge"),
                categories: get("categories")
                  .split(/[,，、\n]/)
                  .map((x) => x.trim())
                  .filter(Boolean),
                tags: get("tags")
                  .split(/[,，、\n]/)
                  .map((x) => x.trim())
                  .filter(Boolean),
                abstractEn: get("abstractEn"),
                abstractZh: get("abstractZh"),
              },
              item ? "PUT" : "POST",
            );
      saved(result);
    } catch (e) {
      fail((e as Error).message);
      wait(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="lib-editor"
      aria-label={title}
      onCancel={(e) => (busy ? e.preventDefault() : close())}
    >
      <form onSubmit={submit} onChange={() => fail("")}>
        <div className="dialog-head">
          <h2>{title}</h2>
          <button
            type="button"
            className="icon"
            onClick={close}
            disabled={busy}
            aria-label="关闭"
          >
            <X />
          </button>
        </div>
        <div className="fields">
          {edit.type === "note" ? (
            <>
              <strong>{edit.item.title}</strong>
              <div className="split">
                <label>
                  类型
                  <select name="kind" defaultValue={note?.kind ?? "note"}>
                    <option value="note">笔记</option>
                    <option value="thought">随笔</option>
                  </select>
                </label>
                <label>
                  页码
                  <input
                    name="page"
                    type="number"
                    min={1}
                    max={100000}
                    placeholder="选填"
                    defaultValue={note?.page ?? ""}
                  />
                </label>
              </div>
              <MarkdownEditor
                label="阅读记录正文"
                value={body}
                onChange={setBody}
                rows={9}
              />
            </>
          ) : (
            <>
              {!item && (
                <div className="lib-switch" role="group" aria-label="条目类型">
                  {(["paper", "book"] as const).map((k) => (
                    <button
                      type="button"
                      key={k}
                      aria-pressed={kind === k}
                      onClick={() => setKind(k)}
                    >
                      {k === "book" ? <BookOpen /> : <FileText />} {kinds[k]}
                    </button>
                  ))}
                </div>
              )}
              <label>
                {kind === "book" ? "书名" : "论文标题"}
                <input
                  name="title"
                  required
                  maxLength={512}
                  defaultValue={item?.title}
                />
              </label>
              <div className="lib-byline">
                <label>
                  作者
                  <input
                    name="authors"
                    maxLength={4096}
                    defaultValue={item?.authors}
                  />
                </label>
                <label>
                  出版年份
                  <input name="year" maxLength={32} defaultValue={item?.year} />
                </label>
              </div>
              <div className="lib-facets">
                <label>
                  分类
                  <input
                    name="categories"
                    placeholder="如 自然科学 / 化学"
                    defaultValue={item?.categories?.join("，")}
                  />
                </label>
                <label>
                  标签
                  <input
                    name="tags"
                    placeholder="多个标签用逗号分开"
                    defaultValue={item?.tags?.join("，")}
                  />
                </label>
              </div>
              {kind === "paper" && (
                <details className="lib-abstract-edit">
                  <summary>中英文摘要</summary>
                  <label>
                    中文摘要
                    <textarea
                      name="abstractZh"
                      maxLength={50000}
                      rows={4}
                      defaultValue={item?.abstractZh}
                    />
                  </label>
                  <label>
                    英文摘要
                    <textarea
                      name="abstractEn"
                      maxLength={50000}
                      rows={4}
                      defaultValue={item?.abstractEn}
                    />
                  </label>
                </details>
              )}
              {(kind === "paper" || item?.doi) && (
                <label>
                  DOI
                  <input name="doi" maxLength={256} defaultValue={item?.doi} />
                </label>
              )}
              <label>
                {kind === "book" ? "原始下载链接" : "原文链接"}
                <input
                  name="url"
                  type="url"
                  pattern="https?://.+"
                  placeholder="https://"
                  maxLength={4096}
                  defaultValue={item?.url}
                />
              </label>
              {kind === "book" && (
                <small>
                  书籍文件只在 Windows 打开，云端同步书目信息和阅读记录。
                </small>
              )}
              <div>
                <label className="tick-option">
                  <input
                    type="checkbox"
                    name="autoMerge"
                    defaultChecked={item?.autoMerge}
                  />
                  自动用 AI 整理新增笔记和批注
                </label>
                <small>
                  将内容发送给你配置的 AI 服务商，可能产生费用。原始记录会保留。
                </small>
              </div>
            </>
          )}
        </div>
        <footer>
          {error && (
            <span role="alert" className="error">
              {error}
            </span>
          )}
          <span className="spacer" />
          <button type="button" className="btn" disabled={busy} onClick={close}>
            取消
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "保存中…" : "保存"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

function Inbox({ item }: { item: Entry }) {
  const { notice, go } = useOS();
  const ref = useRef<HTMLInputElement>(null);
  const url = location.origin + "/api/" + path(item.id) + "/inbox";
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      notice("已复制此条目的快捷指令地址");
    } catch {
      ref.current?.select();
      notice("请手动复制选中的地址");
    }
  }
  return (
    <>
      <h3>
        <Tablet />用 iPad 快捷指令上传
      </h3>
      <div className="row lib-copy">
        <input
          ref={ref}
          aria-label="快捷指令地址"
          value={url}
          readOnly
          onFocus={(e) => e.target.select()}
        />
        <button className="btn" onClick={copy}>
          <Copy />
          复制地址
        </button>
      </div>
      <p className="muted">
        在
        <button className="text-btn" onClick={() => go("settings")}>
          AI 与令牌
        </button>
        创建「仅上传阅读批注」令牌。用「获取 URL 内容」向此地址发送 POST
        请求，请求头
        <code> Authorization </code>填入 <code>Bearer </code> 加令牌。
        {item.kind === "paper"
          ? "请求体选批注后的 PDF 文件或 UTF-8 文本。"
          : "请求体选 UTF-8 文本，书籍文件请保留在 Windows。"}
        发送文字时请求头 Content-Type 设为 text/markdown，PDF 单份不超过 100
        MiB、50 页。文字会显示在「阅读记录」中。
      </p>
      {item.kind === "paper" && (
        <section className="lib-files" aria-label="批注原件">
          <h3>批注原件 · {item.files.length}</h3>
          {!item.files.length && (
            <p className="muted">还没有收到 PDF，上传后刷新即可查看。</p>
          )}
          {item.files.map((file) => (
            <a
              key={file.id}
              download
              href={
                "/api/" +
                path(item.id) +
                "/files/" +
                encodeURIComponent(file.id)
              }
            >
              <FileText />
              <span>
                <b>{dateTime(file.created)}</b>
                <small>
                  {file.pages} 页 · {(file.size / (1024 * 1024)).toFixed(2)} MiB
                </small>
              </span>
              <Download />
              下载原件
            </a>
          ))}
        </section>
      )}
    </>
  );
}

type Tab = "notes" | "summary" | "inbox";
const tabs: [Tab, string][] = [
  ["notes", "阅读记录"],
  ["summary", "AI 整理"],
  ["inbox", "iPad 收件"],
];
function Detail({
  entry,
  back,
  edit,
  refresh,
  setEntry,
}: {
  entry: Entry;
  back: () => void;
  edit: (arg: Edit) => void;
  refresh: () => void;
  setEntry: (next: Entry) => void;
}) {
  const { settings, go, notice } = useOS();
  const [tab, select] = useState<Tab>("notes");
  const [live, show] = useState<{ label: string; text: string }>();
  useEffect(() => {
    if (!processing(entry) || live) return;
    const timer = setTimeout(refresh, 4500);
    return () => clearTimeout(timer);
  }, [entry, live, refresh]);
  async function merge() {
    if (!settings.configured) return go("settings");
    if (
      !confirm(
        "将本条目的笔记、摘要和批注页发送给所选模型。按页识别可能产生费用，确认继续？",
      )
    )
      return;
    select("summary");
    let label = "正在整理",
      text = "";
    show({ label, text });
    try {
      const next = await aiRequest<Entry>(
        path(entry.id) + "/merge",
        {},
        (event) => {
          if (event.type === "stage") label = event.label;
          if (event.type === "delta") text += event.text;
          show({
            label:
              event.type === "stage"
                ? label
                : label + " · " + phaseLabel(event),
            text,
          });
        },
      );
      setEntry(next);
    } catch (e) {
      notice((e as Error).message);
      refresh();
    } finally {
      show(undefined);
    }
  }
  return (
    <article className="lib-detail">
      <button className="text-btn lib-back" onClick={back}>
        <ArrowLeft />
        返回书目
      </button>
      <header className={"lib-cover lib-" + entry.kind}>
        <div className="lib-meta">
          <span>
            {entry.kind === "book" ? <BookOpen /> : <FileText />}
            {kinds[entry.kind]}
          </span>
          {source(entry) && <span>{source(entry)}</span>}
          <span>{entry.year}</span>
          <button
            className="icon"
            title="编辑条目"
            aria-label="编辑条目"
            onClick={() => edit({ type: "item", item: entry })}
          >
            <Pencil />
          </button>
        </div>
        <h2>{entry.title}</h2>
        {entry.authors && <p>{entry.authors}</p>}
        <div className="lib-links">
          {entry.doi && <span>DOI {entry.doi}</span>}
          {entry.url && (
            <a href={entry.url} target="_blank" rel="noopener noreferrer">
              {entry.kind === "paper" ? "原文链接" : "原始下载链接"}
              <ArrowUpRight />
            </a>
          )}
        </div>
        <div className="lib-tags">
          {entry.categories?.map((c) => (
            <span key={c}>{c}</span>
          ))}
          {entry.tags?.map((t) => (
            <b key={t}># {t}</b>
          ))}
        </div>
        <div className="lib-actions">
          <button
            className="primary"
            onClick={() => edit({ type: "note", item: entry })}
          >
            <NotebookPen />
            写记录
          </button>
          <button
            className="btn"
            disabled={
              !!live ||
              processing(entry) ||
              (!entry.notes.length &&
                !entry.files.length &&
                !entry.summary &&
                !entry.abstractEn &&
                !entry.abstractZh)
            }
            onClick={merge}
          >
            <Sparkles />
            {live || processing(entry)
              ? "正在整理"
              : entry.merged
                ? "重新整理"
                : "合并笔记"}
          </button>
        </div>
      </header>
      <div className="lib-tabs">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            aria-pressed={tab === key}
            onClick={() => select(key)}
          >
            {label}
            {key === "notes" && <b>{entry.notes.length}</b>}
            {key === "inbox" && entry.files.length > 0 && (
              <b>{entry.files.length}</b>
            )}
          </button>
        ))}
      </div>
      <div className="lib-content">
        {tab === "inbox" ? (
          <Inbox item={entry} />
        ) : tab === "summary" ? (
          <>
            <div className="lib-state">
              <Sparkles />
              {live ? "正在整理" : statusText[entry.mergeStatus]}
              {entry.autoMerge && <span>自动整理已开启</span>}
            </div>
            {live && <AIProgress label={live.label} />}
            {!live && entry.mergeStatus === "failed" && (
              <p className="muted">
                上次整理没有完成，原始记录已保留。请核对模型和密钥，带图片的批注需要视觉模型。
              </p>
            )}
            {live?.text && <RichView value={live.text} />}
            {!live?.text && entry.merged && (
              <>
                <h3>阅读笔记</h3>
                <RichView value={entry.merged} />
              </>
            )}
            {entry.summary && (
              <>
                <h3>AI 中文总结</h3>
                <RichView value={entry.summary} />
              </>
            )}
            {!live && !entry.summary && !entry.merged && (
              <Empty title="等待第一份阅读整理" icon={<Sparkles />}>
                写下随笔、笔记或上传批注后，选择「合并笔记」。
                {entry.kind === "paper" &&
                  "在 Windows 阅读器翻译全文后会生成中文摘要。"}
              </Empty>
            )}
          </>
        ) : (
          <>
            {(entry.abstractZh || entry.abstractEn) && (
              <details className="lib-abstract" open>
                <summary>论文摘要</summary>
                {entry.abstractZh && (
                  <>
                    <h4>中文摘要</h4>
                    <RichView value={entry.abstractZh} />
                  </>
                )}
                {entry.abstractEn && (
                  <>
                    <h4>English abstract</h4>
                    <RichView value={entry.abstractEn} />
                  </>
                )}
              </details>
            )}
            {(entry.summary || entry.merged) && (
              <button className="lib-brief" onClick={() => select("summary")}>
                <Sparkles />
                <span>
                  <b>{entry.summary ? "中文摘要" : "阅读整理"}</b>
                  <small>
                    {(entry.summary || entry.merged)
                      .replace(/[#*_`]/g, "")
                      .slice(0, 125)}
                  </small>
                </span>
                <ChevronRight />
              </button>
            )}
            {!entry.notes.length && (
              <Empty icon={<NotebookPen />} title="记下第一条想法">
                把摘录、随笔和页码留在一起，随时从其他设备检索。
              </Empty>
            )}
            {entry.notes.map((n) => (
              <div className="lib-note" key={n.id}>
                <div>
                  <b>{noteKinds[n.kind]}</b>
                  {n.page && <span>第 {n.page} 页</span>}
                  <time>{dateTime(n.created)}</time>
                  {(n.kind === "note" || n.kind === "thought") && (
                    <button
                      className="icon"
                      aria-label="编辑阅读记录"
                      onClick={() =>
                        edit({ type: "note", item: entry, note: n })
                      }
                    >
                      <Pencil />
                    </button>
                  )}
                </div>
                <RichView value={n.body} />
              </div>
            ))}
          </>
        )}
      </div>
    </article>
  );
}
export function Library() {
  const { notice } = useOS();
  const [category, setCategory] = useState(""),
    [tag, setTag] = useState(""),
    [options, setOptions] = useState<{ categories: string[]; tags: string[] }>({
      categories: [],
      tags: [],
    });
  function resetLabels() {
    setCategory("");
    setTag("");
  }
  const [filter, setFilter] = useState<Filter>("all"),
    [query, search] = useState(""),
    [items, setItems] = useState<Item[]>([]),
    [loaded, ready] = useState(false);
  const [choice, pick] = useState(""),
    [entry, setEntry] = useState<Entry>(),
    [mobile, detail] = useState(false);
  const [edit, open] = useState<Edit>(),
    [stamp, reload] = useState(0),
    [error, fail] = useState("");
  const refresh = () => reload((v) => v + 1);
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(
      async () => {
        const params = new URLSearchParams({ q: query.trim(), category, tag });
        if (filter !== "all") params.set("kind", filter);
        try {
          const result = await api<{
            items: Item[];
            categories: string[];
            tags: string[];
          }>("library?" + params, undefined, "GET", undefined, abort.signal);
          if (abort.signal.aborted) return;
          setItems(result.items);
          setOptions({
            categories: result.categories ?? [],
            tags: result.tags ?? [],
          });
          fail("");
          pick((prev) =>
            result.items.some((i) => i.id === prev)
              ? prev
              : (result.items[0]?.id ?? ""),
          );
          ready(true);
        } catch (e) {
          if (!abort.signal.aborted) fail((e as Error).message);
        }
      },
      query ? 210 : 0,
    );
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [filter, query, category, tag, stamp]);
  useEffect(() => {
    if (!choice) {
      setEntry(undefined);
      return;
    }
    const abort = new AbortController();
    api<Entry>(path(choice), undefined, "GET", undefined, abort.signal)
      .then((next) => {
        if (!abort.signal.aborted) setEntry(next);
      })
      .catch((e) => {
        if (!abort.signal.aborted) fail((e as Error).message);
      });
    return () => abort.abort();
  }, [choice, stamp]);
  function saved(next: Entry) {
    if (edit?.type === "item") {
      search("");
      resetLabels();
      setFilter("all");
    }
    open(undefined);
    setEntry(next);
    pick(next.id);
    detail(true);
    refresh();
    notice("已保存");
  }
  function view(id: string) {
    pick(id);
    detail(true);
    if (matchMedia("(max-width:880px)").matches) window.scrollTo(0, 0);
  }
  const active = entry && entry.id === choice ? entry : undefined;
  return (
    <div className={"lib-page" + (mobile && choice ? " lib-focus" : "")}>
      <Section
        title={pageNames.library}
        subtitle="在 Windows 阅读原文，在任意设备查找笔记和批注。"
      >
        <button className="icon" aria-label="刷新文献" onClick={refresh}>
          <RefreshCw />
        </button>
        <DesktopAction action="library" />
        <button className="primary" onClick={() => open({ type: "item" })}>
          <Plus />
          添加条目
        </button>
      </Section>
      {error && (
        <p className="error" role="alert">
          {error}
          <button className="text-btn" onClick={refresh}>
            重试
          </button>
        </p>
      )}
      <div className="lib-split">
        <div className="lib-catalog">
          <div className="lib-find">
            <Search />
            <input
              type="search"
              aria-label="搜索文献与书籍"
              maxLength={200}
              placeholder="搜标题、双语摘要、AI 总结、笔记…"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <div className="lib-switch">
            {(["all", "paper", "book"] as const).map((f) => (
              <button
                key={f}
                aria-pressed={filter === f}
                onClick={() => {
                  resetLabels();
                  setFilter(f);
                }}
              >
                {f === "all" ? "全部" : kinds[f]}
              </button>
            ))}
          </div>
          <div className="lib-facets">
            <select
              aria-label="按分类筛选"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="">所有分类</option>
              {options.categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <select
              aria-label="按标签筛选"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
            >
              <option value="">所有标签</option>
              {options.tags.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div className="lib-count">
            <span>{query ? "搜索结果" : "最近更新"}</span>
            {items.length === 200 ? "前 200" : items.length} 条
          </div>
          <div className="lib-results">
            {!loaded && !error && <p className="muted">正在打开文献库…</p>}
            {loaded && !items.length && (
              <Empty
                title={query ? "没有匹配项" : "暂无条目"}
                icon={<LibraryBig />}
              >
                {query
                  ? "可以试试笔记中的关键词。"
                  : "添加条目或从 Windows 同步书目。"}
              </Empty>
            )}
            {items.map((v) => (
              <button
                key={v.id}
                className={"lib-hit lib-" + v.kind}
                aria-pressed={choice === v.id}
                onClick={() => view(v.id)}
              >
                <span className="lib-glyph">
                  {v.kind === "paper" ? <FileText /> : <BookOpen />}
                </span>
                <span>
                  <strong>{v.title}</strong>
                  <small>
                    {[v.authors, v.year].filter(Boolean).join(" · ") ||
                      source(v) ||
                      kinds[v.kind]}
                  </small>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        </div>
        {active ? (
          <Detail
            key={choice}
            entry={active}
            setEntry={(next) => {
              setEntry((old) => (old?.id === next.id ? next : old));
              refresh();
            }}
            back={() => detail(false)}
            edit={open}
            refresh={refresh}
          />
        ) : (
          <div className="lib-placeholder">
            {choice ? (
              <p>正在打开条目…</p>
            ) : (
              <>
                <LibraryBig />
                <h2>{query ? "未找到相关内容" : "从一本书或一篇论文开始"}</h2>
                <p>
                  在 Windows 中连接 Zotero 或选择 iCloud
                  文件夹。同步后，书目信息、中文摘要和阅读笔记会显示在这里。
                </p>
                <button className="btn" onClick={() => open({ type: "item" })}>
                  <Plus />
                  手动添加
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {edit && (
        <Editor
          edit={edit}
          initialKind={filter === "book" ? "book" : "paper"}
          close={() => open(undefined)}
          saved={saved}
        />
      )}
    </div>
  );
}
