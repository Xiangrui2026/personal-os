const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const {
  site,
  iam,
  probe,
  allowed,
  message,
  networkFailure,
} = require("./workspace");

test("only the workspace may send widget data", () => {
  assert.ok(allowed(site + "#calendar"));
  assert.ok(allowed(iam + "login"));
  for (const url of [
    "https://os.shitpool.click.example.com/",
    "http://os.shitpool.click/",
    "file:///data/",
    "javascript:alert(1)",
  ]) {
    assert.equal(allowed(url), false);
  }
  const data = JSON.stringify({ date: "2026-12-17", items: [] });
  assert.equal(message({ url: iam, data }), null);
  assert.equal(message({ url: site, data: '{"items":1}' }), null);
  assert.deepEqual(message({ url: site, data: "null" }), {
    type: "snapshot",
    payload: "null",
  });
  assert.deepEqual(message({ url: site, data }), {
    type: "snapshot",
    payload: data,
  });
  assert.equal(message({ url: site, data: "pos:boot:failed" }).type, "error");
  assert.match(networkFailure(-2), /解析/);
});

test("ready waits for the workbench, a blank document reports failure and IAM is untouched", () => {
  function load(readyAt, origin = site) {
    let now = 0;
    const sent = [];
    vm.runInNewContext(probe, {
      location: { origin: origin.slice(0, -1) },
      Date: { now: () => now },
      window: { ReactNativeWebView: { postMessage: (v) => sent.push(v) } },
      document: {
        querySelector: () =>
          now >= readyAt ? { getAttribute: () => "workspace" } : null,
      },
      setTimeout: (f, ms) => {
        now += ms;
        assert.ok(now < 18000);
        f();
      },
    });
    return sent;
  }
  assert.deepEqual(load(5000), ["pos:boot:ready"]);
  assert.deepEqual(load(Infinity), ["pos:boot:failed"]);
  assert.deepEqual(load(0, iam), []);
});
test("Android WebMessageListener sends a bare origin without a trailing slash", () => {
  const origin = site.slice(0, -1),
    data = "pos:boot:ready";
  for (const url of [origin, site, site + "#daily"]) {
    assert.equal(message({ url, data })?.type, "ready");
    assert.equal(message({ url, data: "null" })?.type, "snapshot");
  }
  for (const url of [
    undefined,
    null,
    5,
    iam.slice(0, -1),
    origin + ".invalid/",
    origin + "@example.org/",
    origin + ":8443/",
    "http://os.shitpool.click/",
  ]) {
    assert.equal(message({ url, data }), null);
    assert.equal(message({ url, data: "null" }), null);
  }
});
