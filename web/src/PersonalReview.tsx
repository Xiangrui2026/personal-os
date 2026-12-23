import { useState } from "react";
import { Save } from "lucide-react";
import { api, ApiError } from "./api";
import { MarkdownEditor } from "./Markdown";
import { span, type Period, type Report } from "./model";

type Draft = { text: string; base: string };
export function usePersonalReview(
  kind: Period,
  date: string,
  report: Report | null | undefined,
  refresh: () => void,
) {
  const { key } = span(date, kind);
  const [drafts, set] = useState<Record<string, Draft>>({});
  const [pending, wait] = useState(false);
  const [error, fail] = useState<{ key: string; message: string }>();
  const saved = report?.extra ?? "";
  const current = drafts[key] ?? { text: saved, base: saved };
  const dirty = current.text !== current.base;
  function edit(text: string) {
    set((old) => ({ ...old, [key]: { text, base: old[key]?.base ?? saved } }));
    fail(undefined);
  }
  async function persist() {
    if (pending) return false;
    if (!dirty) return true;
    wait(true);
    fail(undefined);
    try {
      await api(
        "reviews",
        { kind, date, base: current.base, extra: current.text },
        "PUT",
      );
      set((old) => ({
        ...old,
        [key]: { text: old[key]?.text ?? current.text, base: current.text },
      }));
      refresh();
      return true;
    } catch (e) {
      fail({
        key,
        message:
          e instanceof ApiError && e.status === 409
            ? "另一处修改了这篇复盘。请复制当前文字后刷新核对，云端内容未覆盖。"
            : (e as Error).message,
      });
      return false;
    } finally {
      wait(false);
    }
  }
  return {
    pending,
    persist,
    editor: (
      <section className="personal-review" aria-label="我的复盘">
        <header>
          <h3>我的复盘</h3>
          <small role="status">
            {pending
              ? "保存中…"
              : dirty
                ? "未保存"
                : current.text
                  ? "已保存"
                  : ""}
          </small>
          <button
            className="btn"
            disabled={pending || !dirty}
            onClick={persist}
          >
            <Save />
            保存复盘
          </button>
        </header>
        <MarkdownEditor
          key={key}
          review
          label="我的复盘正文"
          value={current.text}
          onChange={edit}
          rows={6}
          placeholder="写下自己的回顾，点击「复盘」添加一个大标题…"
        />
        {error?.key === key && (
          <p role="alert" className="error">
            {error.message}
          </p>
        )}
        <small>可单独保存，生成 AI 复盘时会参考你的文字。</small>
      </section>
    ),
  };
}
