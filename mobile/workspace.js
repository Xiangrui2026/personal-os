// Keep the bridge narrow. Nothing from the IAM page enters the app widget.
const site = "https://os.shitpool.click/";
const iam = "https://iam.shitpool.click/";
function allowed(url) {
  return (
    typeof url === "string" && (url.startsWith(site) || url.startsWith(iam))
  );
}

// A successful HTTP status is not proof React has actually mounted. This script
// runs only in the workspace after onPageFinished. Report an outcome, never text.
const probe = `
(function(){
  if (location.origin!=='https://os.shitpool.click') return;
  var started=Date.now();
  function check(){
    var target=document.querySelector('[data-os-ready],.login,.shell');
    var status=target?(target.getAttribute('data-os-ready')==='error'?'failed':'ready'):'';
    if (!status && Date.now()-started<17500) { setTimeout(check,200); return; }
    window.ReactNativeWebView.postMessage('pos:boot:'+(status||'failed'));
  }
  check();
})();true;`;

function message(event) {
  if (
    !event.url?.startsWith(site) ||
    typeof event.data !== "string" ||
    event.data.length >= 65536
  )
    return null;
  if (event.data === "pos:boot:ready") return { type: "ready" };
  if (event.data === "pos:boot:failed") return { type: "error" };
  try {
    const value = JSON.parse(event.data);
    if (
      value === null ||
      (typeof value?.date === "string" && Array.isArray(value.items))
    ) {
      return { type: "snapshot", payload: event.data };
    }
  } catch {}
  return null;
}

function networkFailure(code) {
  if (code === -11) return "安全连接失败。请检查设备日期、时间与网络。";
  if (code === -2) return "无法解析服务地址。请检查网络或切换至移动数据。";
  if (code === -8) return "连接超时。请检查网络后重试。";
  return "无法连接到工作空间。请检查网络后重试。";
}
module.exports = { site, iam, allowed, probe, message, networkFailure };
