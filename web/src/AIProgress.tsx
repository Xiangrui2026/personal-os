import { useEffect, useState } from "react";
import type { LiveEvent } from "./api";

export function phaseLabel(event: LiveEvent) {
  switch (event.type) {
    case "thinking":
      return "模型正在思考 · " + event.bytes.toLocaleString("zh-CN") + " 字节";
    case "progress":
      return "已接收 " + event.count + " 字";
    case "stage":
      return event.label;
    case "delta":
      return "正在生成";
  }
}

/** No completion fraction is available until the upstream request finishes. */
export function AIProgress({ label }: { label: string }) {
  const [started] = useState(Date.now);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [started]);
  return (
    <div className="ai-wait">
      <div>
        <span role="status">{label}</span>
        <time>
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </time>
      </div>
      <progress aria-label="AI 处理进度" />
    </div>
  );
}
