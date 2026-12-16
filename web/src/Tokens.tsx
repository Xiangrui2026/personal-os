import { useEffect, useState, type FormEvent } from "react";
import { Copy, KeyRound, Trash2 } from "lucide-react";
import { api } from "./api";
import { day, clock } from "./model";
import { useOS } from "./ui";

type Token = { id: string; label: string; write: boolean; expires: number };

export function Tokens() {
  const { notice } = useOS();
  const [items, setItems] = useState<Token[]>([]);
  const [busy, wait] = useState(false);
  const [issued, show] = useState<{ id: string; token: string }>();
  async function load() {
    try {
      setItems(await api<Token[]>("tokens"));
    } catch (e) {
      notice((e as Error).message);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fields = new FormData(form);
    wait(true);
    try {
      const result = await api<{ id: string; token: string }>("tokens", {
        label: String(fields.get("label")).trim(),
        write: fields.get("scope") === "write",
        days: Number(fields.get("days")),
      });
      show(result);
      form.reset();
      await load();
    } catch (e) {
      notice((e as Error).message);
    } finally {
      wait(false);
    }
  }
  async function revoke(item: Token) {
    if (
      !confirm(
        "确定撤销「" + item.label + "」？使用它的 CLI 会立即失去访问权限。",
      )
    )
      return;
    wait(true);
    try {
      await api("tokens/" + item.id, undefined, "DELETE");
      if (item.id === issued?.id) show(undefined);
      await load();
      notice("访问令牌已撤销");
    } catch (e) {
      notice((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="panel wide token-panel fields" aria-label="访问令牌">
      <h2>CLI 访问令牌</h2>
      <p className="muted">
        为每个 AI 助手单独创建 AccessToken，放入环境变量{" "}
        <code>PERSONAL_OS_TOKEN</code>
        。可读取个人工作台、日记和复盘。读写令牌还可修改或删除工作台数据。令牌无法管理密钥、签发令牌或直接调用
        AI 接口。
      </p>
      <form className="fields" onSubmit={create}>
        <label>
          令牌名称
          <input
            name="label"
            placeholder="例如，笔记助手"
            required
            maxLength={64}
          />
        </label>
        <div className="split">
          <label>
            访问权限
            <select name="scope">
              <option value="read">只读</option>
              <option value="write">读写</option>
            </select>
          </label>
          <label>
            有效期
            <select name="days" defaultValue="30">
              {[1, 7, 30, 90, 365].map((n) => (
                <option key={n} value={n}>
                  {n} 天
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="actions">
          <button className="btn" disabled={busy || !!issued}>
            <KeyRound />
            创建访问令牌
          </button>
        </div>
      </form>
      {issued && (
        <div className="issued fields">
          <label>
            令牌仅显示一次，请立即保存
            <input
              value={issued.token}
              readOnly
              autoComplete="off"
              spellCheck={false}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <div className="actions">
            <button
              className="primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(issued.token);
                  notice("已复制，请妥善保管");
                } catch {
                  notice("请选中令牌后手动复制");
                }
              }}
            >
              <Copy />
              复制
            </button>
            <button className="btn" onClick={() => show(undefined)}>
              已保存，隐藏
            </button>
          </div>
        </div>
      )}
      {items.map((item) => (
        <div className="row token-row" key={item.id}>
          <div>
            <strong>{item.label}</strong>
            <small>
              {item.write ? "读写" : "只读"} · {day(item.expires)}{" "}
              {clock(item.expires)} 过期
            </small>
          </div>
          <button
            className="danger"
            disabled={busy}
            onClick={() => revoke(item)}
          >
            <Trash2 />
            撤销
          </button>
        </div>
      ))}
    </section>
  );
}
