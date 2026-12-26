import { AIProgress, phaseLabel } from "./AIProgress";
import { useState } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { aiRequest } from "./api";
import { short, type Task } from "./model";
import { useOS } from "./ui";

type Suggestion = {
  date: string;
  version: number;
  source: "ai" | "rules" | "unavailable";
  openCount: number;
  fixedMinutes: number;
  items: { id: string; reason: string }[];
};

export function useTaskSuggestions(waiting: Task[]) {
  const { settings, date, version, busy, go, notice } = useOS();
  const [answer, set] = useState<Suggestion>();
  const [loading, wait] = useState(false);
  const [phase, report] = useState("");
  const current =
    answer?.date === date && answer.version === version ? answer : undefined;
  const tasks = new Map(waiting.map((t) => [t.id, t]));
  const picks: { task: Task; reason: string }[] = [];
  for (const { id, reason } of current?.items ?? []) {
    const task = tasks.get(id);
    if (task) picks.push({ task, reason });
  }
  const active = !!current && picks.length > 0;
  async function request() {
    if (loading || busy) return;
    wait(true);
    report("等待任务推荐");
    try {
      const result = await aiRequest<Suggestion>(
        "recommend",
        {
          date,
          version,
          ai: settings.configured,
          force: active,
        },
        (event) => {
          report(phaseLabel(event));
        },
      );
      set(result);
    } catch (e) {
      notice((e as Error).message);
    } finally {
      wait(false);
    }
  }
  // A successful single placement increments the board version exactly once.
  // Keep any other picks. Edits from another device invalidate this snapshot.
  function placed(day: string, count: number) {
    if (current && day === date)
      set({
        ...current,
        version: version + 1,
        openCount: current.openCount + count,
      });
    else set(undefined);
  }
  const trigger = waiting.length > 0 && (
    <button
      className="ai-action"
      disabled={loading || busy}
      onClick={request}
      title={
        settings.configured
          ? "将候选任务、任务组和目标名称、重要性、截止日及日程统计发给所选 AI"
          : "先按截止日和重要性推荐，配置个人密钥后可用 AI"
      }
    >
      {loading ? <RefreshCw className="spin" /> : <Sparkles />}
      {loading
        ? "挑选中"
        : active
          ? "重新推荐"
          : settings.configured
            ? "AI 推荐"
            : "推荐任务"}
    </button>
  );
  const summary = loading ? (
    <AIProgress label={phase} />
  ) : (
    active &&
    current && (
      <div className="suggest-summary" role="status">
        <div className="row">
          <strong>
            {current.source === "ai" ? "AI 推荐" : "规则推荐"} · {picks.length}{" "}
            项
          </strong>
          <button className="text-btn" onClick={() => set(undefined)}>
            查看全部
          </button>
        </div>
        <span>
          {short(date)}已有 {current.openCount} 项待办
          {current.fixedMinutes > 0
            ? "，固定时段共 " + current.fixedMinutes + " 分钟"
            : ""}
        </span>
        {current.source !== "ai" && (
          <div>
            {current.source === "unavailable"
              ? "AI 未返回可用结果，已改用规则。"
              : "按截止日和重要性排序。"}
            <button className="text-btn" onClick={() => go("settings")}>
              {current.source === "rules" ? "配置 AI" : "检查 AI 设置"}
            </button>
          </div>
        )}
      </div>
    )
  );
  return { active, picks, summary, trigger, placed };
}
