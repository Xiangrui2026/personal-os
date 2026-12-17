import { test, expect } from "@playwright/test";

test("cold start on a WebView without newer built-ins", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    for (const [obj, field] of [
      [Object, "hasOwn"],
      [String.prototype, "replaceAll"],
      [Array.prototype, "flatMap"],
      [window, "structuredClone"],
      [Crypto.prototype, "randomUUID"],
    ] as const) {
      Object.defineProperty(obj, field, {
        configurable: true,
        writable: true,
        value: undefined,
      });
    }
  });
  await page.setViewportSize({ width: 384, height: 790 });
  await page.goto("/");
  await page
    .waitForFunction(() => !!document.querySelector(".shell"), undefined, {
      timeout: 4500,
    })
    .catch(() => {});
  expect(errors).toEqual([]);
  await expect(
    page.getByRole("heading", { name: "今天", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "速记", exact: true }).click();
  await page.getByLabel("富文本正文", { exact: true }).fill("旧版内核 $x^2$");
  await page
    .getByRole("button", { name: "预览富文本正文", exact: true })
    .click();
  await expect(page.locator(".katex").first()).toBeVisible();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(errors).toEqual([]);
});

test("a missing application asset still shows recovery instructions", async ({
  page,
}) => {
  await page.route("**/assets/index-*.js", (r) => r.abort());
  await page.goto("/");
  await expect(page.getByText("Personal OS", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "重新加载" })).toBeVisible();
});

test("a stalled initial request times out and allows a retry", async ({
  page,
}) => {
  await page.clock.install();
  await page.route("**/api/board", () => {});
  await page.goto("/");
  await expect(page.getByText("正在同步工作空间…")).toBeVisible();
  await page.clock.fastForward(16000);
  await expect(page.getByText(/连接工作空间超时/)).toBeVisible();
  await page.unroute("**/api/board");
  await page.getByRole("button", { name: "重新连接" }).click();
  await expect(page.locator("[data-os-ready=workspace]")).toBeVisible();
});
