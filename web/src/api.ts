export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
function failure(status: number) {
  const errors: Record<number, string> = {
    400: "请检查填写内容或接口地址",
    401: "登录已过期，请重新登录",
    403: "身份验证失败",
    406: "固定时段重叠或起止时间无效，请调整时间后重试",
    409: "另一台设备已修改内容，请核对最新数据后重试",
    412: "请先在 AI 设置中填写 API Key",
    413: "内容过长，请分段保存",
    415: "暂时只支持 PDF、JPEG、PNG 和 WebP",
    507: "草稿页数或存储空间已满，请先清理不再需要的文件",
    422: "数据不完整，或没有可用内容",
    429: "请求过于频繁，请稍后再试",
    502: "服务商未返回有效结果，请检查 API Key、模型与地址",
  };
  return new ApiError(status, errors[status] || "请求失败，请稍后重试");
}
export type LiveEvent =
  | { type: "delta"; text: string }
  | { type: "progress"; count: number }
  | { type: "stage"; label: string };
export type LiveHandler = (event: LiveEvent) => void;
async function receive<T>(res: Response, update: LiveHandler): Promise<T> {
  const reader = res.body?.getReader();
  const broken = () => new ApiError(0, "生成过程已中断，请稍后重试");
  if (!reader) throw broken();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const event = JSON.parse(line.slice(5));
        if (event.type === "done") return event.value as T;
        if (event.type === "error") throw failure(event.status);
        if (["delta", "stage", "progress"].includes(event.type)) update(event);
      }
      if (chunk.done) throw broken();
    }
  } catch (e) {
    throw e instanceof ApiError ? e : broken();
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export function aiRequest<T>(path: string, body: unknown, update: LiveHandler) {
  return api<T>(path, body, "POST", update);
}
// The active workspace owns this binding. A successful save can return
// just a version and must never replace the account used by later writes.
let account = "";
export function bindAccount(id: string) {
  account = id;
}
export async function api<T>(
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
  live?: LiveHandler,
  signal?: AbortSignal,
): Promise<T> {
  let res: Response;
  try {
    const file = body instanceof Blob;
    res = await fetch("/api/" + path, {
      method,
      signal,
      headers: {
        "Content-Type": file ? "application/octet-stream" : "application/json",
        "X-Personal-OS": account,
        ...(live ? { Accept: "text/event-stream" } : {}),
      },
      body: file ? body : body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "无法连接服务器，请检查网络后重试");
  }
  if (!res.ok) throw failure(res.status);
  if (live && res.headers.get("content-type")?.includes("text/event-stream"))
    return receive<T>(res, live);
  const data = res.status === 204 ? undefined : await res.json();
  return data as T;
}
