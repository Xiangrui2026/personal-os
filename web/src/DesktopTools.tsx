import { useRef, useSyncExternalStore } from "react";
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
  const menu = useRef<HTMLDivElement>(null);
  const state = useSyncExternalStore(subscribe, flags);
  if (!state) return null;
  return (
    <>
      <button
        type="button"
        className="desktop-trigger"
        popoverTarget="desktop-tools"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const popup = menu.current!;
          popup.style.left = Math.min(rect.right + 12, innerWidth - 292) + "px";
          popup.style.bottom =
            Math.max(
              12,
              Math.min(innerHeight - rect.bottom, innerHeight - 228),
            ) + "px";
        }}
      >
        <Monitor />
        桌面工具
        <ChevronRight />
      </button>
      <div
        ref={menu}
        id="desktop-tools"
        popover="auto"
        role="group"
        aria-label="桌面工具"
        onClick={(e) => {
          if ((e.target as Element).closest("button:enabled")) {
            menu.current?.hidePopover();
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
    </>
  );
}
