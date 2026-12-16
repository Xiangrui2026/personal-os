export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
let account = "";
export async function api<T>(
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api/" + path, {
      method,
      headers: { "Content-Type": "application/json", "X-Personal-OS": account },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "无法连接服务器，请检查网络后重试");
  }
  const errors: Record<number, string> = {
    400: "请检查填写内容或接口地址",
    401: "登录已过期，请重新登录",
    403: "身份验证失败",
    406: "固定时段重叠或起止时间无效，请调整时间后重试",
    409: "另一台设备已修改内容，请核对最新数据后重试",
    412: "请先在 AI 设置中填写 API Key",
    413: "内容过长，请分段保存",
    422: "数据不完整，或没有可用内容",
    429: "请求过于频繁，请稍后再试",
    502: "服务商未返回有效结果，请检查 API Key、模型与地址",
  };
  if (!res.ok)
    throw new ApiError(
      res.status,
      errors[res.status] || "请求失败，请稍后重试",
    );
  const data = res.status === 204 ? undefined : await res.json();
  if (path === "board") account = data.account;
  return data as T;
}
