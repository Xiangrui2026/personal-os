import { phaseLabel } from "./AIProgress";
import { PhoneTools, PhoneNavigation, usePhone } from "./Phone";
import { StartupBoundary } from "./Startup";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  PanelsTopLeft,
  ArrowUpRight,
  LayoutGrid,
  CalendarDays,
  Timer,
  BookOpen,
  LibraryBig,
  Lightbulb,
  ChartNoAxesCombined,
  NotebookTabs,
  Target,
  CalendarCheck,
  CloudCheck,
  CloudOff,
  LogOut,
  Menu,
  X,
  Settings2,
  Sparkles,
  ArrowRight,
  Play,
} from "lucide-react";
import { api, aiRequest, ApiError, bindAccount } from "./api";
import {
  add,
  day,
  elapsed,
  midnight,
  pageNames,
  rank,
  rows,
  type Page,
  type Settings,
  type Snapshot,
  type Dialog,
  type Board,
} from "./model";
import { Workspace, useNow, useOS } from "./ui";
import { Daily, Habits, Timeline } from "./Daily";
import { Plans, Calendar } from "./Plans";
import { Ideas, Diary, Reviews, Preferences } from "./Review";
import { Drafts } from "./Drafts";
import { Library } from "./Library";
import { DesktopTools } from "./DesktopTools";
import { Forms } from "./Forms";
import "./style.css";
import "./phone.css";
import "./plans.css";
import "./library.css";

const pages = {
  daily: Daily,
  plans: Plans,
  calendar: Calendar,
  timeline: Timeline,
  habits: Habits,
  ideas: Ideas,
  diary: Diary,
  reviews: Reviews,
  drafts: Drafts,
  library: Library,
  settings: Preferences,
};
const icons = {
  daily: LayoutGrid,
  plans: Target,
  calendar: CalendarDays,
  timeline: Timer,
  habits: CalendarCheck,
  ideas: Lightbulb,
  diary: BookOpen,
  reviews: ChartNoAxesCombined,
  drafts: NotebookTabs,
  library: LibraryBig,
  settings: Settings2,
};
const navigation: [string, Page[]][] = [
  ["工作空间", ["daily", "plans", "calendar", "library"]],
  ["执行", ["timeline", "habits"]],
  ["复盘", ["ideas", "diary", "reviews", "drafts"]],
];
function hash(): Page {
  const p = location.hash.slice(1);
  return Object.hasOwn(pages, p) ? (p as Page) : "daily";
}
function Brand() {
  return (
    <span className="brand">
      <img src="/logo.svg" width={32} height={32} alt="" />
      Personal OS
    </span>
  );
}
function Login({ reason }: { reason: string }) {
  const android = navigator.userAgent
    .split(/\s+/)
    .includes("PersonalOS-Android");
  const [remember, setRemember] = useState(android);
  const section = hash();
  const query = new URLSearchParams();
  if (android && remember) query.set("device", "android");
  if (section !== "daily") query.set("page", section);
  const search = query.toString();
  return (
    <div className="login" data-os-ready="login">
      <section className="poster">
        <Brand />
        <div>
          <div className="overline">PERSONAL WORKSPACE</div>
          <h1>
            把时间留给
            <br />
            重要的事。
          </h1>
        </div>
        <div className="caption">
          计划 &nbsp; / &nbsp; 执行 &nbsp; / &nbsp; 复盘
        </div>
      </section>
      <section className="login-form">
        <div>
          <Brand />
          <h2>登录工作空间</h2>
          <p>用 Maggot IAM 同步日程、日记和复盘。</p>
          {reason && (
            <p className="error">
              {reason}{" "}
              <button className="text-btn" onClick={() => location.reload()}>
                重新连接
              </button>
            </p>
          )}
          {android && (
            <label className="keep-login">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.currentTarget.checked)}
              />
              在这台手机上保持登录 90 天
            </label>
          )}
          <a
            className="btn primary"
            href={search ? "/login?" + search : "/login"}
          >
            通过 IAM 登录 <ArrowRight />
          </a>
          <small>
            {android && remember ? (
              <>
                仅限本人手机。退出 IAM 不会登出本机。
                <br />
                可在「设置 → 已登录的手机」撤销授权。
              </>
            ) : (
              "仅在自己的设备上勾选「信任此设备」，最多可保持登录 5 天。"
            )}
          </small>
        </div>
      </section>
    </div>
  );
}
function TimerButton() {
  const { board, open } = useOS(),
    now = useNow();
  const active = board.logs.find((l) => !l.end);
  return (
    <button
      className={"primary timer" + (active ? " live" : "")}
      onClick={() => open({ kind: "activity" })}
      title={active?.title ?? "记录当前活动"}
    >
      {active ? (
        <>
          <i />
          {elapsed(now - active.start)}
        </>
      ) : (
        <>
          <Play size={15} />
          记录时间
        </>
      )}
    </button>
  );
}
function Sidebar({ close, logout }: { close: () => void; logout: () => void }) {
  const { page, name, go, board, today } = useOS();
  const count = rows(board, today).filter((r) => !r.done).length;
  const link = (p: Page) => {
    const Icon = icons[p];
    return (
      <button
        className={p === page ? "active" : ""}
        key={p}
        onClick={() => {
          go(p);
          close();
        }}
      >
        <Icon />
        {pageNames[p]}
        {p === "daily" && count > 0 && <em>{count}</em>}
      </button>
    );
  };
  return (
    <aside className="sidebar">
      <div className="brandline">
        <Brand />
        <button className="mobile icon" onClick={close} aria-label="关闭菜单">
          <X />
        </button>
      </div>
      <nav>
        {navigation.map(([group, links]) => (
          <section key={group}>
            <small>{group}</small>
            {links.map(link)}
          </section>
        ))}
      </nav>
      <div className="side-bottom">
        <DesktopTools close={close} />
        {link("settings")}
        <div className="account">
          <span className="avatar">{Array.from(name)[0]?.toUpperCase()}</span>
          <strong>{name}</strong>
          <button
            className="icon"
            aria-label="退出登录"
            title="退出登录"
            onClick={logout}
          >
            <LogOut />
          </button>
        </div>
      </div>
    </aside>
  );
}

function App() {
  const phone = usePhone();
  const [state, set] = useState<Snapshot>(),
    [settings, setSettings] = useState<Settings>();
  const [error, fail] = useState<string | null>(null),
    [online, status] = useState(true),
    [busy, working] = useState(false);
  const [page, select] = useState(hash),
    [menu, show] = useState(false),
    [modal, open] = useState<Dialog | null>(null),
    [toast, say] = useState("");
  const [today, changeDay] = useState(day),
    [date, setDate] = useState(day);
  const timeout = useRef(0),
    saving = useRef<Promise<boolean> | null>(null),
    latest = useRef<Snapshot | null>(null),
    version = useRef<number | undefined>(undefined);
  function notice(text: string) {
    say(text);
    clearTimeout(timeout.current);
    timeout.current = window.setTimeout(() => say(""), 4000);
  }
  function go(p: Page) {
    location.hash = p;
  }
  function drop(reason: string) {
    latest.current = null;
    bindAccount("");
    set(undefined);
    open(null);
    fail(reason);
    windowData(null);
  }
  function handle(e: unknown) {
    if (e instanceof ApiError && e.status === 401) {
      drop("登录已过期，请重新登录");
      return;
    }
    notice((e as Error).message);
  }
  function update(data: Snapshot) {
    if (state && data.account !== state.account) {
      location.reload();
      return;
    }
    latest.current = data;
    version.current = data.version;
    set(data);
  }
  useEffect(() => {
    const onHash = () => {
      select(hash());
      open(null);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    const initial = new AbortController();
    const deadline = window.setTimeout(() => initial.abort(), 15000);
    Promise.all([
      api<Snapshot>("board", undefined, "GET", undefined, initial.signal),
      api<Settings>("settings", undefined, "GET", undefined, initial.signal),
    ])
      .then(([snap, cfg]) => {
        if (!snap.account) throw new Error("未能读取工作空间账号，请重新连接");
        bindAccount(snap.account);
        update(snap);
        setSettings(cfg);
      })
      .catch((e) =>
        drop(
          e.status === 401
            ? location.search.includes("failed")
              ? "未能完成认证，请重试。"
              : ""
            : initial.signal.aborted
              ? "连接工作空间超时，请检查网络。"
              : e.message,
        ),
      )
      .finally(() => window.clearTimeout(deadline));
    return () => {
      initial.abort();
      window.clearTimeout(deadline);
      window.removeEventListener("hashchange", onHash);
    };
  }, []);
  useEffect(() => {
    if (!state) return;
    const rollover = () => {
      const d = day();
      if (d !== today) {
        setDate((selected) => (selected === today ? d : selected));
        changeDay(d);
      }
    };
    const timer = window.setTimeout(
      rollover,
      midnight(add(today, 1)) - Date.now() + 10,
    );
    document.addEventListener("visibilitychange", rollover);
    window.addEventListener("focus", rollover);
    window.addEventListener("personal-os:refresh", rollover);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", rollover);
      window.removeEventListener("focus", rollover);
      window.removeEventListener("personal-os:refresh", rollover);
    };
  }, [state?.account, today]);
  useEffect(() => {
    if (!state) return;
    let valid = true;
    const check = async (event?: Event) => {
      if (
        saving.current ||
        (document.hidden && event?.type !== "personal-os:refresh")
      )
        return;
      try {
        const current = version.current;
        const snap = await api<Snapshot>("board?since=" + current);
        if (!valid || saving.current || current !== version.current) return;
        if (snap.account !== state.account) {
          location.reload();
          return;
        }
        if (snap.board && !modal) update(snap);
        status(true);
      } catch (e) {
        if (valid) {
          status(false);
          if (e instanceof ApiError && e.status === 401) handle(e);
        }
      }
    };
    const timer = setInterval(check, 12000);
    window.addEventListener("focus", check);
    window.addEventListener("personal-os:refresh", check);
    return () => {
      valid = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("personal-os:refresh", check);
    };
  }, [state, today, date, modal]);
  useEffect(() => {
    document.title = pageNames[page] + " · Personal OS";
    show(false);
  }, [page]);
  useEffect(() => {
    if (!state) return;
    windowData({
      account: state.account,
      version: state.version,
      date: today,
      items: rows(state.board, today, true).map((r) => ({
        title: r.title,
        time: r.time,
        done: r.done,
      })),
      ideas: state.board.ideas.map((i) => ({ id: i.id, created: i.created })),
    });
  }, [state, today]);
  useEffect(() => {
    if (!state) return;
    const capture = () => open((current) => current ?? { kind: "idea" });
    window.addEventListener("personal-os:capture", capture);
    return () => window.removeEventListener("personal-os:capture", capture);
  }, [state?.account]);
  // Serialize only the short board writes. Model generation never holds this lock.
  async function save(action: (b: Board) => unknown, message?: string) {
    while (saving.current) await saving.current;
    const snapshot = latest.current;
    if (!snapshot || snapshot.account !== state?.account) return false;
    const pending = write(snapshot, action, message);
    saving.current = pending;
    try {
      return await pending;
    } finally {
      saving.current = null;
    }
  }
  async function write(
    state: Snapshot,
    action: (b: Board) => unknown,
    message?: string,
  ) {
    const board: Board =
      typeof structuredClone === "function"
        ? structuredClone(state.board)
        : JSON.parse(JSON.stringify(state.board));
    working(true);
    try {
      if (action(board) === false) return false;
      const result = await api<{ version: number }>(
        "board",
        { board, version: state.version },
        "PUT",
      );
      update({ ...state, board, version: result.version });
      status(true);
      if (message) notice(message);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        try {
          update(await api<Snapshot>("board"));
        } catch {
          /* keep unsaved form */
        }
      }
      handle(e);
      return false;
    } finally {
      working(false);
    }
  }
  const [sorting, setSorting] = useState<{
    date: string;
    received: number;
    phase: string;
  }>();
  const requestId = useRef(0);
  async function classify(date: string, added?: string) {
    const snapshot = latest.current;
    if (
      !snapshot ||
      !settings?.configured ||
      (added && !settings.config.autoSort)
    )
      return;
    const b = snapshot.board;
    const task = added ? b.tasks.find((t) => t.id === added) : undefined;
    const source = added
      ? task
        ? [{ ...task, daily: !!task.repeat?.check }]
        : []
      : rows(b, date);
    const items = source.map(({ id, daily, title, deadline, importance }) => ({
      id,
      daily,
      title,
      deadline,
      importance,
    }));
    if (!items.length) return notice("先添加任务或打卡");
    const id = ++requestId.current;
    setSorting({ date, received: 0, phase: "等待分类结果" });
    try {
      const answer = await aiRequest<number[]>(
        "classify",
        { date, items, force: !added },
        (event) => {
          if (requestId.current === id)
            setSorting({
              date,
              received: event.type === "progress" ? event.count : 0,
              phase: phaseLabel(event),
            });
        },
      );
      if (latest.current?.account !== snapshot.account) return;
      if (
        !Array.isArray(answer) ||
        answer.length !== items.length ||
        answer.some((q) => !Number.isInteger(q) || q < 0 || q > 3)
      )
        throw new Error("AI 分类结果无效");
      await save(
        (board) => {
          // A drag, deletion or edit made while the model was running wins.
          const choices = (data: Board) =>
            new Map(
              data.choices
                .filter((c) => c.date === date)
                .map((c) => [c.item, c]),
            );
          const before = choices(b),
            after = choices(board);
          const current = new Map(
            [...board.tasks, ...board.habits].map((t) => [t.id, t]),
          );
          let changed = false;
          items.forEach((item, i) => {
            const old = before.get(item.id),
              now = after.get(item.id);
            const t = current.get(item.id);
            if (
              !t ||
              t.title !== item.title ||
              old?.q !== now?.q ||
              old?.ai !== now?.ai ||
              ("deadline" in t &&
                (t.deadline !== item.deadline ||
                  t.importance !== item.importance))
            )
              return;
            rank(board, item.id, date, answer[i], true);
            changed = true;
          });
          return changed;
        },
        added ? undefined : "已按 AI 分类移动任务",
      );
    } catch (e) {
      if (latest.current?.account === snapshot.account)
        notice((e as Error).message + "，已保留当前分类");
    } finally {
      if (id === requestId.current) setSorting(undefined);
    }
  }
  if (error !== null) return <Login reason={error} />;
  if (!state || !settings)
    return (
      <div className="loading">
        <Brand />
        <span>正在同步工作空间…</span>
      </div>
    );
  const Current = pages[page];
  const logout = async () => {
    try {
      await api("logout", {});
      drop("");
    } catch (e) {
      handle(e);
    }
  };
  const content = (
    <>
      <div hidden={page !== "diary"}>
        <Diary />
      </div>
      <Drafts key={state.account} />
      {page !== "diary" && page !== "drafts" && <Current />}
    </>
  );
  return (
    <Workspace.Provider
      value={{
        ...state,
        phone,
        settings,
        setSettings,
        page,
        go,
        date,
        setDate,
        today,
        open,
        notice,
        classify,
        sorting,
        save,
        busy,
      }}
    >
      <div
        data-os-ready="workspace"
        className={phone ? "phone" : "shell" + (menu ? " menu-open" : "")}
      >
        {!phone && menu && (
          <button
            className="shade"
            aria-label="收起菜单"
            onClick={() => show(false)}
          />
        )}
        {!phone && <Sidebar close={() => show(false)} logout={logout} />}
        <main>
          {phone ? (
            <PhoneTools online={online} timer={<TimerButton />} />
          ) : (
            <div className="bar">
              <button
                className="mobile icon"
                onClick={() => show(true)}
                aria-label="导航菜单"
              >
                <Menu />
              </button>
              <div className="breadcrumb">
                <PanelsTopLeft />
                {navigation.find(([, items]) => items.includes(page))?.[0] ??
                  "偏好设置"}
                <span>/</span>
                <strong>{pageNames[page]}</strong>
              </div>
              <div className={"sync" + (online ? "" : " error")}>
                {online ? <CloudCheck /> : <CloudOff />}
                <span>{online ? (busy ? "保存中" : "已同步") : "离线"}</span>
              </div>
              <button className="btn" onClick={() => open({ kind: "idea" })}>
                <Lightbulb />
                速记
              </button>
              <TimerButton />
            </div>
          )}
          <div className={phone ? "phone-content" : "content"}>{content}</div>
          {!phone &&
            Object.values(state.board).every(
              (list) => !Object.keys(list).length,
            ) &&
            page === "daily" && (
              <button
                className="examples"
                onClick={() => open({ kind: "examples" })}
              >
                <Sparkles />
                载入示例，体验一天的安排
                <ArrowUpRight />
              </button>
            )}
        </main>
        {phone && <PhoneNavigation logout={logout} />}
      </div>
      {modal && (
        <Forms key={JSON.stringify(modal)} modal={modal} toast={toast} />
      )}
      {toast && !modal && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </Workspace.Provider>
  );
}
// Native widgets receive a narrow projection, never the API key or diary body.
declare global {
  interface Window {
    osSnapshot?: unknown;
    osSummary?: (
      payload: { id: string; prompt: string },
      progress: (count: number, phase?: string) => void,
    ) => Promise<unknown>;
    ReactNativeWebView?: { postMessage: (s: string) => void };
  }
}
function windowData(data: unknown) {
  window.osSnapshot = data;
  if (window.ReactNativeWebView) {
    const v = data as { date: string; items: unknown[] } | null;
    window.ReactNativeWebView.postMessage(
      JSON.stringify(v ? { date: v.date, items: v.items.slice(0, 12) } : null),
    );
  }
}
window.osSummary = async (payload, progress) => {
  let count = 0;
  return aiRequest("summary", payload, (event) => {
    if (event.type === "delta") progress((count += event.text.length));
    else progress(count, phaseLabel(event));
  });
};
createRoot(document.getElementById("root")!).render(
  <StartupBoundary>
    <App />
  </StartupBoundary>,
);
