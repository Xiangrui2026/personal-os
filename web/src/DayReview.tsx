import { useEffect, useState } from "react";
import { RefreshCw, Sparkles, NotebookTabs, ChevronRight } from "lucide-react";
import { api } from "./api";
import { useReviewStream } from "./ReviewStream";
import { add, clock, day, type Report } from "./model";
import { MarkdownEditor, RichView } from "./Markdown";
import { useOS } from "./ui";

type DailyData = {
  report: Report | null;
  material: string;
  drafts?: { pages: number; pending: number; failed: number; changed: boolean };
};

export function DayReview() {
  const { board, date, today, settings, go, notice } = useOS();
  const [data, show] = useState<DailyData>();
  const [extra, edit] = useState<string>();
  const { busy, generate: stream, preview } = useReviewStream(date);
  const [error, fail] = useState("");
  const [refresh, reload] = useState(0);
  useEffect(() => {
    let disposed = false;
    async function check() {
      try {
        const result = await api<DailyData>("daily?date=" + date);
        if (!disposed) {
          show(result);
          fail("");
        }
      } catch (e) {
        if (!disposed) fail((e as Error).message);
      }
    }
    check();
    const timer = window.setInterval(() => {
      if (!document.hidden) check();
    }, 60000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [board, date, refresh]);
  const report = data?.report;
  const generated = report && day(report.created);
  const papers = data?.drafts;
  const notes = extra ?? report?.extra ?? "";
  async function generate() {
    if (!settings.configured) return go("settings");
    fail("");
    try {
      await stream({ kind: "day", date, extra: notes });
      reload((n) => n + 1);
      notice("每日复盘已保存到云端");
    } catch (e) {
      fail((e as Error).message);
    }
  }
  return (
    <section className="panel day-review" aria-label="每日复盘">
      <div className="row">
        <h2>
          <Sparkles />
          每日复盘
        </h2>
        <small>
          {date}
          {report && (
            <>
              {" · "}
              {generated === date
                ? ""
                : generated === add(date, 1)
                  ? "次日 "
                  : generated + " "}
              {clock(report.created)} 生成
            </>
          )}
        </small>
      </div>
      {preview ??
        (report ? (
          <RichView value={report.body} />
        ) : (
          <p className="muted">
            {date > today
              ? "当天的记录将在这里汇总。"
              : settings.configured && settings.config.autoReview
                ? "云端会在北京时间次日 00:00 开始生成这一天的日报。也可以随时手动生成。"
                : "在 AI 设置里开启云端自动复盘后，每天的分析会显示在这里。"}
          </p>
        ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {date <= today && (
        <>
          <button className="draft-summary" onClick={() => go("drafts")}>
            <NotebookTabs />
            <span>
              复盘草稿 {papers?.pages ? "· " + papers.pages + " 页" : ""}
              <small>
                {!papers?.pages
                  ? "上传或查看当天草稿纸"
                  : [
                      papers.pending && papers.pending + " 页待识别",
                      papers.failed && papers.failed + " 页需要重试",
                      report && papers.changed && "复盘待更新",
                    ]
                      .filter(Boolean)
                      .join(" · ") || "查看原页与整理结果"}
              </small>
            </span>
            <ChevronRight />
          </button>
          <details>
            <summary>查看当天复盘材料</summary>
            <pre>{data?.material || "暂无当日记录"}</pre>
            <small>
              当前记录、尚未整理的草稿图片与补充材料将发给所选 AI
              服务商，计时中记录按读取时长计算。
            </small>
          </details>
          <details>
            <summary>补充当天材料{notes.trim() ? " · 已填写" : ""}</summary>
            <MarkdownEditor
              label="当天补充材料"
              value={notes}
              onChange={edit}
              rows={3}
            />
            <small>
              生成时随报告保存。通用的每日补充提示词在 AI 设置中编辑。
            </small>
          </details>
          <div className="actions">
            <button
              className="soft"
              disabled={busy || (!data && !error)}
              onClick={generate}
            >
              {busy ? <RefreshCw className="spin" /> : <Sparkles />}
              {busy
                ? "正在分析…"
                : !settings.configured
                  ? "设置复盘服务"
                  : report
                    ? "更新当天复盘"
                    : "生成当天复盘"}
            </button>
            <button className="text-btn" onClick={() => go("reviews")}>
              历史复盘
            </button>
          </div>
        </>
      )}
    </section>
  );
}
