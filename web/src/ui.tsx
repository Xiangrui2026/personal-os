import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  Check,
  CalendarDays,
  Inbox,
} from "lucide-react";
import {
  add,
  day,
  short,
  weekday,
  type Dialog,
  type Snapshot,
  type Board,
  type Page,
  type Settings,
} from "./model";

export type Context = Snapshot & {
  phone: boolean;
  settings: Settings;
  setSettings: (s: Settings) => void;
  page: Page;
  go: (page: Page) => void;
  date: string;
  setDate: (d: string) => void;
  today: string;
  open: (m: Dialog | null) => void;
  notice: (s: string) => void;
  classify: (date: string, added?: string) => void;
  sorting?: { date: string; received: number; phase: string };
  save: (fn: (b: Board) => void, msg?: string) => Promise<boolean>;
  busy: boolean;
};
export const Workspace = createContext<Context | null>(null);
export const useOS = () => useContext(Workspace)!;
export function useNow() {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const h = setInterval(() => set(Date.now()), 1000);
    return () => clearInterval(h);
  }, []);
  return now;
}
export function Empty({
  title,
  children,
  icon,
}: {
  title: string;
  children?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="empty">
      {icon ?? <Inbox />}
      <b>{title}</b>
      {children}
    </div>
  );
}
export function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="section">
      <div>
        <h1>{title}</h1>
        {subtitle && <div className="muted">{subtitle}</div>}
      </div>
      <div className="actions">{children}</div>
    </header>
  );
}
export function DateNav() {
  const { today, date, setDate } = useOS();
  return (
    <div className="dates">
      <button
        className="icon"
        aria-label="前一天"
        onClick={() => setDate(add(date, -1))}
      >
        <ChevronLeft />
      </button>
      <label className="date-input">
        <CalendarDays />
        {short(date)} 周{weekday(date)}
        <input
          type="date"
          aria-label="选择日期"
          value={date}
          onChange={(e) => e.target.value && setDate(e.target.value)}
        />
      </label>
      <button
        className="icon"
        aria-label="后一天"
        onClick={() => setDate(add(date, 1))}
      >
        <ChevronRight />
      </button>
      {today !== date && <button onClick={() => setDate(day())}>今天</button>}
    </div>
  );
}
export function Checkbox({
  on,
  toggle,
  label,
  disabled = false,
}: {
  on: boolean;
  toggle: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      className={"check" + (on ? " done" : "")}
      role="checkbox"
      aria-checked={on}
      disabled={disabled}
      aria-label={label}
      onClick={toggle}
    >
      {on && <Check />}
    </button>
  );
}
export function Progress({ done, total }: { done: number; total: number }) {
  return (
    <div className="progress">
      <i style={{ width: (total ? (100 * done) / total : 0) + "%" }} />
    </div>
  );
}
