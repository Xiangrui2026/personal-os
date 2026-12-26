import { AIProgress, phaseLabel } from "./AIProgress";
import { useState } from "react";
import { aiRequest } from "./api";
import { RichView } from "./Markdown";

export function useReviewStream(key: string) {
  const [live, set] = useState<{ key: string; label: string; text: string }>();
  async function generate(body: {
    kind: string;
    date: string;
    extra?: string;
  }) {
    let label = "正在连接",
      text = "";
    set({ key, label, text });
    try {
      await aiRequest("reviews", body, (event) => {
        if (event.type === "stage") label = event.label;
        if (event.type === "delta") text += event.text;
        set({
          key,
          label:
            event.type === "stage" ? label : label + " · " + phaseLabel(event),
          text,
        });
      });
      window.dispatchEvent(new Event("personal-os:refresh"));
    } finally {
      set(undefined);
    }
  }
  const preview =
    live?.key === key ? (
      <div className="review-stream">
        <AIProgress label={live.label} />
        {live.text && <RichView value={live.text} />}
      </div>
    ) : null;
  return { busy: !!live, generate, preview };
}
