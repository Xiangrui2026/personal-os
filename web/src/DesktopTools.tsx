import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  BookOpenText,
  ChevronRight,
  FolderCog,
  Monitor,
  PanelsTopLeft,
  RefreshCw,
} from "lucide-react";

// Qt publishes only display flags. All commands require a real user click in
// the verified workspace. There is no native bridge in the page's JS world.
function subscribe(notify: () => void) {
  document.addEventListener("personal-os:desktop", notify);
  return () => document.removeEventListener("personal-os:desktop", notify);
}
function flags() {
  return document.documentElement.dataset.osDesktop ?? "";
}
const actions = {
  library: {
    icon: BookOpenText,
    title: "Zotero 与书架",
    shortcut: "Ctrl+Shift+L",
  },
  agenda: { icon: PanelsTopLeft, title: "桌面小组件", shortcut: "" },
  sync: { icon: RefreshCw, title: "同步到 Obsidian", shortcut: "Ctrl+Shift+O" },
  vault: { icon: FolderCog, title: "Vault 设置", shortcut: "" },
};

export function DesktopAction({
  action,
  disabled = false,
  inMenu = false,
}: {
  action: keyof typeof actions;
  disabled?: boolean;
  inMenu?: boolean;
}) {
  const state = useSyncExternalStore(subscribe, flags);
  if (!state) return null;
  const { icon: Icon, title, shortcut } = actions[action];
  const syncing = action === "sync" && state.includes("syncing");
  const visible = action === "agenda" && state.includes("agenda");
  const label = syncing
    ? "正在同步…"
    : action === "agenda"
      ? (visible ? "隐藏" : "显示") + title
      : title;
  return (
    <button
      type="button"
      data-desktop-action={action}
      className={inMenu ? "desktop-item" : "btn desktop-action"}
      disabled={syncing || disabled}
      title={
        disabled ? "请先保存日记" : shortcut ? label + " · " + shortcut : label
      }
    >
      <Icon />
      {label}
      {inMenu && shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}
    </button>
  );
}

export function DesktopTools({ close }: { close: () => void }) {
  const state = useSyncExternalStore(subscribe, flags);
  return state ? <ToolsMenu close={close} /> : null;
}

function menuPosition(button: HTMLButtonElement) {
  const rect = button.getBoundingClientRect();
  return {
    left: Math.max(8, Math.min(rect.right + 12, innerWidth - 292)),
    bottom: Math.max(
      12,
      Math.min(innerHeight - rect.bottom, innerHeight - 228),
    ),
  };
}

function ToolsMenu({ close }: { close: () => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<ReturnType<typeof menuPosition>>();
  const open = !!position;
  useEffect(() => {
    if (!open) return;
    const dismiss = () => setPosition(undefined);
    const outside = (e: Event) => {
      const target = e.target as Node;
      if (!trigger.current?.contains(target) && !menu.current?.contains(target))
        dismiss();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      dismiss();
      trigger.current?.focus();
    };
    const abort = new AbortController();
    const options = { signal: abort.signal };
    document.addEventListener("pointerdown", outside, options);
    document.addEventListener("focusin", outside, options);
    document.addEventListener("keydown", escape, options);
    const follow = () => {
      if (!trigger.current) return;
      const rect = trigger.current.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= innerHeight) dismiss();
      else setPosition(menuPosition(trigger.current));
    };
    trigger.current
      ?.closest("aside")
      ?.addEventListener("scroll", follow, options);
    window.addEventListener("resize", dismiss, options);
    window.addEventListener("hashchange", dismiss, options);
    return () => abort.abort();
  }, [open]);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="desktop-trigger"
        aria-expanded={open}
        aria-controls={open ? "desktop-tools" : undefined}
        onClick={(e) =>
          setPosition(open ? undefined : menuPosition(e.currentTarget))
        }
      >
        <Monitor />
        桌面工具
        <ChevronRight />
      </button>
      {position && (
        <div
          ref={menu}
          id="desktop-tools"
          style={position}
          role="group"
          aria-label="桌面工具"
          onClick={(e) => {
            if ((e.target as Element).closest("button:enabled")) {
              setPosition(undefined);
              trigger.current?.focus({ preventScroll: true });
              close();
            }
          }}
        >
          <DesktopAction action="library" inMenu />
          <DesktopAction action="agenda" inMenu />
          <hr />
          <DesktopAction action="sync" inMenu />
          <DesktopAction action="vault" inMenu />
        </div>
      )}
    </>
  );
}
