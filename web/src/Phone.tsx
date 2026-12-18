import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  CalendarCheck,
  ChartNoAxesCombined,
  CheckSquare2,
  CloudCheck,
  CloudOff,
  LayoutGrid,
  LibraryBig,
  Lightbulb,
  LogOut,
  Menu,
  NotebookTabs,
  Plus,
  Settings2,
  Target,
  Timer,
  X,
  PencilLine,
} from "lucide-react";
import { pageNames, type Dialog, type Page } from "./model";
import { useOS } from "./ui";

export function usePhone() {
  const media = "(max-width: 740px)";
  const isPhone = () =>
    !!window.ReactNativeWebView ||
    navigator.userAgent.includes("PersonalOS-Android") ||
    matchMedia(media).matches;
  const [phone, change] = useState(isPhone);
  useEffect(() => {
    const query = matchMedia(media);
    const update = () => change(isPhone());
    // The legacy methods also cover the older Android system WebViews.
    query.addListener(update);
    update();
    return () => query.removeListener(update);
  }, []);
  return phone;
}

export function Sheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const sheet = ref.current!;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheet.showModal();
    return () => {
      sheet.close();
      document.body.style.overflow = overflow;
    };
  }, []);
  return (
    <dialog
      className="phone-sheet"
      aria-label={title}
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <div className="sheet-handle" />
        <div className="sheet-head">
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
const destinations = [
  ["timeline", Timer],
  ["habits", CalendarCheck],
  ["ideas", Lightbulb],
  ["diary", BookOpen],
  ["reviews", ChartNoAxesCombined],
  ["drafts", NotebookTabs],
  ["library", LibraryBig],
] as const;
type SheetName = "more" | "add";
export function PhoneTools({
  online,
  timer,
}: {
  online: boolean;
  timer: ReactNode;
}) {
  const { busy, page, open } = useOS();
  const sync = online ? (busy ? "保存中" : "已同步") : "离线，暂时无法保存";
  return (
    <>
      {" "}
      {!online && (
        <div role="status" className="phone-offline">
          <CloudOff />
          {sync}
        </div>
      )}
      {page !== "daily" && (
        <div className="phone-tools">
          <span aria-label={sync}>
            {online ? <CloudCheck /> : <CloudOff />}
            {busy ? "保存中" : "Personal OS"}
          </span>
          <button onClick={() => open({ kind: "idea" })}>
            <Lightbulb />
            速记
          </button>
          {timer}
        </div>
      )}
    </>
  );
}
export function PhoneNavigation({ logout }: { logout: () => void }) {
  const { page, go, open, date, setDate, today, name, board } = useOS();
  const [sheet, toggle] = useState<SheetName | null>(null);
  const close = () => toggle(null);
  const jump = (p: Page) => {
    close();
    if (p === "daily") setDate(today);
    if (p !== page) go(p);
    window.scrollTo(0, 0);
  };
  function show(m: Dialog) {
    close();
    open(m);
  }
  const activeLog = board.logs.find((l) => !l.end);
  useEffect(() => {
    toggle(null);
  }, [page]);
  const empty = Object.values(board).every((list) => !Object.keys(list).length);
  const tab = (p: Page, text: string, Icon: typeof Timer) => (
    <button
      onClick={() => jump(p)}
      aria-current={p === page ? "page" : undefined}
    >
      <Icon />
      {text}
    </button>
  );
  return (
    <>
      <nav className="phone-dock" aria-label="主导航">
        {tab("daily", "今天", LayoutGrid)}
        {tab("calendar", "日历", CalendarDays)}
        <button
          className="create"
          onClick={() => toggle("add")}
          aria-label="快速新建"
        >
          <span>
            <Plus />
          </span>
        </button>
        {tab("plans", "计划", Target)}
        <button
          aria-expanded={sheet === "more"}
          aria-current={
            page === "settings" || destinations.some(([p]) => p === page)
              ? "page"
              : undefined
          }
          onClick={() => toggle("more")}
        >
          <Menu />
          更多
        </button>
      </nav>
      {sheet === "more" && (
        <Sheet title="更多" close={close}>
          <div className="phone-shortcuts">
            {destinations.map(([p, Icon]) => (
              <button
                key={p}
                className={p === "library" ? "library-shortcut" : undefined}
                onClick={() => jump(p)}
              >
                <Icon />
                {pageNames[p]}
              </button>
            ))}
          </div>
          {empty && (
            <button
              className="phone-demo"
              onClick={() => show({ kind: "examples" })}
            >
              载入示例，体验一天的安排 <ArrowRight />
            </button>
          )}
          <div className="phone-account">
            <span>{name}</span>
            <button onClick={() => jump("settings")}>
              <Settings2 />
              设置
            </button>
            <button
              onClick={() => {
                close();
                logout();
              }}
            >
              <LogOut />
              退出登录
            </button>
          </div>
        </Sheet>
      )}
      {sheet === "add" && (
        <Sheet title="快速新建" close={close}>
          <div className="phone-shortcuts">
            <button onClick={() => show({ kind: "task", date })}>
              <CheckSquare2 />
              新建任务
            </button>
            <button onClick={() => show({ kind: "activity" })}>
              <Timer />
              {activeLog ? "正在计时" : "记录时间"}
            </button>
            <button onClick={() => show({ kind: "idea" })}>
              <Lightbulb />
              Idea 速记
            </button>
            <button onClick={() => show({ kind: "task", unscheduled: true })}>
              <CalendarDays />
              待安排任务
            </button>
            <button onClick={() => show({ kind: "habit", date })}>
              <CalendarCheck />
              每日打卡
            </button>
            <button onClick={() => jump("diary")}>
              <PencilLine />
              写日记
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}
