import { useEffect, useState } from "react";
import { Smartphone } from "lucide-react";
import { api } from "./api";
import { day, clock } from "./model";
import { useOS } from "./ui";

type Device = {
  id: string;
  created: number;
  expires: number;
  current: boolean;
};
export function Devices() {
  const { notice } = useOS();
  const [devices, setDevices] = useState<Device[]>();
  const [busy, working] = useState(false);
  const [failed, setFailed] = useState(false);
  async function refresh() {
    try {
      setDevices(await api<Device[]>("devices"));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function revoke(d: Device) {
    if (
      !confirm(
        d.current
          ? "要退出这台手机吗？"
          : "撤销后，这台手机需要重新通过 IAM 登录。确定撤销？",
      )
    )
      return;
    working(true);
    try {
      if (d.current) {
        await api("logout", {});
        location.replace("/");
      } else {
        await api("devices/" + d.id, undefined, "DELETE");
        await refresh();
        notice("已撤销手机登录");
      }
    } catch (e) {
      notice((e as Error).message);
      await refresh();
    } finally {
      working(false);
    }
  }
  return (
    <section
      className="panel wide token-panel fields"
      aria-label="已登录的手机"
    >
      <h2>已登录的手机</h2>
      <p className="muted">
        这里列出选择了保持登录 90 天的 Android
        设备。丢失或换机时，可以单独撤销。
      </p>
      {failed ? (
        <button onClick={refresh}>重新获取设备</button>
      ) : !devices ? (
        <small>正在查看设备…</small>
      ) : !devices.length ? (
        <small>目前没有长期登录的手机</small>
      ) : (
        devices.map((d) => (
          <div className="device-grant" key={d.id}>
            <Smartphone />
            <div>
              <b>
                {d.current ? "本机 · " : ""}Android · {d.id.slice(0, 5)}
              </b>
              <small>
                {day(d.created)} {clock(d.created)} 登录 · {day(d.expires)} 到期
              </small>
            </div>
            <button
              className="danger"
              disabled={busy}
              onClick={() => revoke(d)}
            >
              {d.current ? "退出本机" : "撤销"}
            </button>
          </div>
        ))
      )}
    </section>
  );
}
