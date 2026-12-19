import { useState } from "react";
import { Tag, X } from "lucide-react";
import { linkedItems, links, type Log } from "./model";
import { useOS } from "./ui";

export function activity(data: FormData, fallback = "") {
  return {
    title: String(data.get("name") ?? "").trim() || fallback,
    note: String(data.get("note") ?? ""),
    tag: String(data.get("tag") ?? "").trim(),
    ...links(data.getAll("item").map(String)),
  };
}

export function LogFields({ log }: { log?: Log }) {
  const { board } = useOS();
  const [selected, select] = useState(() => (log ? linkedItems(log) : []));
  const [tag, setTag] = useState(log?.tag ?? "");
  const [expanded, expand] = useState(false);
  const tasks = [...board.tasks, ...board.habits];
  const tags = [
    ...new Set(
      [...board.logs]
        .sort((a, b) => b.start - a.start)
        .map((l) => l.tag)
        .filter((t): t is string => !!t),
    ),
  ];
  const options = tags.filter((t) =>
    t.toLowerCase().includes(tag.trim().toLowerCase()),
  );
  return (
    <>
      <div>
        <label>
          关联任务
          <select
            value=""
            onChange={(e) => {
              const field = e.target.form?.elements.namedItem(
                "name",
              ) as HTMLInputElement | null;
              if (!e.target.value) return;
              if (field && !field.value.trim())
                field.value = e.target.selectedOptions[0].text;
              select([...selected, e.target.value]);
            }}
          >
            <option value="">
              {selected.length ? "继续添加任务" : "选择任务，可多选"}
            </option>
            {tasks
              .filter((t) => !selected.includes(t.id))
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
          </select>
        </label>
        {!!selected.length && (
          <div className="log-chips">
            {selected.map((id) => {
              const title =
                tasks.find((t) => t.id === id)?.title ?? "原任务已移除";
              return (
                <button
                  key={id}
                  type="button"
                  aria-label={"移除关联 " + title}
                  onClick={() => select(selected.filter((x) => x !== id))}
                >
                  {title}
                  <X />
                </button>
              );
            })}
          </div>
        )}
        {selected.map((id) => (
          <input key={id} type="hidden" name="item" value={id} />
        ))}
        {selected.length > 1 && (
          <small>
            任务用时由 {selected.length} 项任务均分，标签计入整段时长。
          </small>
        )}
      </div>
      <div>
        <label>
          分类标签
          <input
            name="tag"
            maxLength={64}
            value={tag}
            placeholder="输入标签，或选用已有标签"
            autoComplete="off"
            onChange={(e) => setTag(e.target.value)}
          />
        </label>
        {!!options.length && (
          <div className="log-chips tags">
            {(expanded ? options : options.slice(0, 5)).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={tag === t}
                onClick={() => setTag(tag === t ? "" : t)}
              >
                <Tag />
                {t}
              </button>
            ))}
            {options.length > 5 && (
              <button type="button" onClick={() => expand(!expanded)}>
                {expanded ? "收起" : "全部标签"}
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
