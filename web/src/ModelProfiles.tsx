import { Boxes, ChevronDown, Plus, Sparkles, Trash2 } from "lucide-react";
import type { Config, Routing, Profile, Selection, Thinking } from "./model";
import "./models.css";

const providers = {
  deepseek: "DeepSeek",
  openai: "OpenAI",
  anthropic: "Anthropic",
  custom: "OpenAI 兼容",
};
const features = [
  ["classify", "四象限分类"],
  ["recommend", "任务推荐"],
  ["idea", "Idea 摘要"],
  ["draft", "草稿纸识别"],
  ["daily", "每日复盘"],
  ["review", "周期复盘"],
  ["translate", "逐句翻译"],
  ["paperSummary", "中文摘要"],
  ["annotation", "批注识别"],
  ["merge", "笔记合并"],
] as const;
const levels: Record<Thinking, string> = {
  default: "模型默认",
  off: "关闭",
  low: "低",
  medium: "中",
  high: "高",
};
export function defaultLevel(
  service: Pick<Config, "provider" | "thinking">,
): Thinking {
  return (
    service.thinking ?? (service.provider === "deepseek" ? "off" : "default")
  );
}
export function ThinkingSelect({
  label,
  value,
  inherit,
  onChange,
}: {
  label: string;
  value?: Thinking;
  inherit?: Thinking;
  onChange: (level: Thinking | undefined) => void;
}) {
  return (
    <select
      className="thinking-select"
      aria-label={label}
      value={value ?? ""}
      onChange={(event) =>
        onChange((event.target.value || undefined) as Thinking | undefined)
      }
    >
      {inherit && <option value="">跟随服务 · {levels[inherit]}</option>}
      {Object.entries(levels).map(([v, name]) => (
        <option key={v} value={v}>
          {name}
        </option>
      ))}
    </select>
  );
}
const standard: Selection = { profile: "default", model: "" };
export const blankModels: Routing = { profiles: [], routes: {}, revision: "" };
export function ModelProfiles({
  config,
  data,
  initial,
  onChange,
}: {
  config: Config;
  data: Routing;
  initial: Routing;
  onChange: (v: Routing) => void;
}) {
  const { profiles, routes } = data;
  const choose = (task: string, value: Selection) => {
    const next = { ...routes };
    if (value.profile === "default" && !value.model && !value.thinking)
      delete next[task];
    else next[task] = value;
    onChange({ ...data, routes: next });
  };
  function add() {
    const id = crypto.randomUUID().replaceAll("-", "");
    onChange({
      ...data,
      profiles: [
        ...profiles,
        { id, label: "", provider: "openai", model: "", base: "", key: "" },
      ],
    });
  }
  function remove(id: string) {
    const affected = features.filter(([task]) => routes[task]?.profile === id);
    if (affected.length > 0) {
      alert(
        "请先为" +
          affected.map(([, name]) => "「" + name + "」").join("、") +
          "选择其他服务。",
      );
      return;
    }
    if (
      initial.profiles.some((p) => p.id === id) &&
      !confirm("保存后将移除这套模型服务和密钥，确定继续？")
    )
      return;
    onChange({ ...data, profiles: profiles.filter((p) => p.id !== id) });
  }
  return (
    <section className="model-hub">
      <div className="model-heading">
        <div>
          <h3>
            <Boxes /> 其他模型服务
          </h3>
          <small>同一平台也可以添加多套密钥。</small>
        </div>
        <button
          type="button"
          className="btn"
          disabled={profiles.length >= 20}
          onClick={add}
        >
          <Plus />
          添加密钥
        </button>
      </div>
      {profiles.map((p, i) => {
        const set = (patch: Partial<Profile>) =>
          onChange({
            ...data,
            profiles: profiles.map((v) =>
              v.id === p.id ? { ...v, ...patch } : v,
            ),
          });
        const saved = initial.profiles.some(
          (v) =>
            v.id === p.id && v.provider === p.provider && v.base === p.base,
        );
        return (
          <details
            className="model-account"
            key={p.id}
            open={!saved}
            onInvalidCapture={(e) => (e.currentTarget.open = true)}
          >
            <summary>
              <span>
                <strong>{p.label || "服务 " + (i + 1)}</strong>
                <small>
                  {providers[p.provider]} · {p.model || "待配置"}
                </small>
              </span>
              <ChevronDown />
            </summary>
            <div className="fields">
              <div className="model-grid">
                <label>
                  服务名称
                  <input
                    required
                    maxLength={64}
                    value={p.label}
                    onChange={(e) => set({ label: e.target.value })}
                    placeholder="例如，长文精读"
                  />
                </label>
                <label>
                  平台
                  <select
                    value={p.provider}
                    onChange={(e) =>
                      set({
                        provider: e.target.value as Config["provider"],
                        thinking: undefined,
                        model: "",
                        key: "",
                        base: "",
                      })
                    }
                  >
                    {Object.entries(providers).map(([k, n]) => (
                      <option key={k} value={k}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {p.provider === "custom" && (
                <label>
                  接口基础地址
                  <input
                    type="url"
                    pattern="https://.*"
                    required
                    placeholder="https://example.com/v1"
                    value={p.base}
                    onChange={(e) => set({ base: e.target.value, key: "" })}
                  />
                </label>
              )}
              <div className="model-grid">
                <label>
                  默认模型
                  <input
                    required
                    maxLength={160}
                    value={p.model}
                    onChange={(e) => set({ model: e.target.value })}
                  />
                </label>
                <label>
                  API Key
                  <input
                    required={!saved}
                    maxLength={4096}
                    type="password"
                    autoComplete="new-password"
                    value={p.key ?? ""}
                    placeholder={
                      saved ? "留空保留已存密钥" : "输入此平台的密钥"
                    }
                    onChange={(e) => set({ key: e.target.value.trim() })}
                  />
                </label>
              </div>
              <label>
                思考强度
                <ThinkingSelect
                  label={(p.label || "服务 " + (i + 1)) + "思考强度"}
                  value={defaultLevel(p)}
                  onChange={(thinking) => set({ thinking })}
                />
              </label>
              <button
                type="button"
                className="danger"
                onClick={() => remove(p.id)}
              >
                <Trash2 />
                移除这套服务
              </button>
            </div>
          </details>
        );
      })}
      <div className="model-heading">
        <div>
          <h3>
            <Sparkles /> 按功能分配模型
          </h3>
          <small>
            已单独设置 {Object.keys(routes).length}{" "}
            项。模型名称留空时跟随所选服务。可为每项功能单独设置思考强度。
          </small>
        </div>
      </div>
      <div className="model-matrix">
        {features.map(([task, title]) => {
          const r = routes[task] ?? standard;
          const vision = task === "draft" || task === "annotation";
          const current = profiles.find((p) => p.id === r.profile);
          return (
            <div
              key={task}
              className="model-task"
              data-active={routes[task] !== undefined}
            >
              <span>
                {title}
                {vision && <small>需要视觉模型</small>}
              </span>
              <select
                aria-label={title + "服务"}
                value={r.profile}
                onChange={(e) =>
                  choose(task, { ...r, profile: e.target.value, model: "" })
                }
              >
                <option value="default">
                  默认 · {providers[config.provider]}
                </option>
                {profiles.map((p, i) => (
                  <option key={p.id} value={p.id}>
                    {p.label || "服务 " + (i + 1)}
                  </option>
                ))}
              </select>
              <input
                aria-label={title + "模型"}
                maxLength={160}
                value={r.model}
                placeholder={
                  current
                    ? current.model
                    : (vision && config.visionModel) || config.model
                }
                onChange={(e) => choose(task, { ...r, model: e.target.value })}
              />
              <ThinkingSelect
                label={title + "思考强度"}
                value={r.thinking}
                inherit={defaultLevel(current ?? config)}
                onChange={(thinking) => choose(task, { ...r, thinking })}
              />
            </div>
          );
        })}
      </div>
      <small>
        保存设置后生效。任务材料将发送到选中的服务，调用失败时不会自动改用其他密钥。
      </small>
    </section>
  );
}
