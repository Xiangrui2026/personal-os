import { useEffect, useState, type FormEvent } from "react";
import { Copy, KeyRound, Trash2 } from "lucide-react";
import { api } from "./api";
import { day, clock } from "./model";
import { useOS } from "./ui";

type Token = {
  id: string;
  label: string;
  write: boolean;
  uploadOnly: boolean;
  readingOnly: boolean;
  expires: number;
};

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
        uploadOnly: fields.get("scope") === "upload",
        readingOnly: fields.get("scope") === "reading",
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
        "确定撤销「" +
          item.label +
          "」？使用此令牌的设备或助手将立即失去权限。",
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
      <h2>CLI 与快捷指令访问令牌</h2>
      <p className="muted">
        每台设备或助手使用单独的
        AccessToken。只读可查看工作台和日记，读写还可修改数据、上传草稿。iPad
        可按用途选择「仅上传草稿」或「仅上传阅读批注」，均无法读取文件或个人记录。令牌不能管理密钥或直接调用
        AI。CLI 使用环境变量 <code>PERSONAL_OS_TOKEN</code>。
      </p>
      <details className="system-prompt">
        <summary>用 iPad 快捷指令上传草稿纸</summary>
        <p>
          添加「获取 URL 内容」，选择 POST，网址为{" "}
          <code>https://os.shitpool.click/api/drafts</code>。在请求头填写{" "}
          <code>Authorization</code>，值为 <code>Bearer </code>{" "}
          加令牌。请求体选「文件」。PDF 每份最多 50 页、100 MiB，JPEG、PNG、WebP
          每张最多 16 MiB。默认按北京时间归入今天，每天合计最多 100 页。
        </p>
      </details>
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
              <option value="upload">仅上传草稿</option>
              <option value="reading">仅上传阅读批注</option>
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
              {item.readingOnly
                ? "仅上传阅读批注"
                : item.uploadOnly
                  ? "仅上传草稿"
                  : item.write
                    ? "读写"
                    : "只读"}{" "}
              · {day(item.expires)} {clock(item.expires)} 过期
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
