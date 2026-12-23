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
    .waitForFunction(
      () => !!document.querySelector("[data-os-ready=workspace]"),
      undefined,
      {
        timeout: 4500,
      },
    )
    .catch(() => {});
  expect(errors).toEqual([]);
  await expect(
    page.getByRole("heading", { name: "今日任务", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "速记", exact: true }).click();
  await page.getByLabel("富文本正文", { exact: true }).fill("旧版内核 $x^2$");
  await page
    .getByRole("button", { name: "预览富文本正文", exact: true })
    .click();
  await expect(page.locator(".katex").first()).toBeVisible();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.goto("/#plans");
  await page.getByRole("button", { name: "新建任务", exact: true }).click();
  await page.getByLabel("微任务 1", { exact: true }).fill("检查兼容性");
  await page.getByLabel("勾选微任务 检查兼容性").check();
  await expect(page.locator(".task-steps h3")).toContainText("1 / 1");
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

test.describe("trusted Android", () => {
  test.use({
    userAgent: "Android WebView PersonalOS-Android",
    viewport: { width: 375, height: 780 },
  });
  test("login consent and opt-out target different IAM flows", async ({
    page,
  }) => {
    await page.route("**/api/board", (r) => r.fulfill({ status: 401 }));
    await page.goto("/");
    const login = page.getByRole("link", { name: "通过 IAM 登录" });
    const consent = page.getByRole("checkbox", { name: /保持登录 90 天/ });
    await expect(consent).toBeChecked();
    await expect(login).toBeInViewport();
    await expect(page.getByText(/退出 IAM 不会登出本机/)).toBeVisible();
    await page.screenshot({ path: "test-results/phone-login.png" });
    for (const [width, height] of [
      [320, 568],
      [411, 843],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(login).toBeInViewport({ ratio: 0.99 });
      await expect(consent).toBeInViewport({ ratio: 0.99 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: "test-results/phone-login-" + width + ".png",
      });
    }
    await expect(login).toHaveAttribute("href", "/login?device=android");
    await consent.uncheck();
    await expect(page.getByText(/退出 IAM 不会登出本机/)).toHaveCount(0);
    await expect(login).toHaveAttribute("href", "/login");
    await page.goto("/#drafts");
    await expect(login).toHaveAttribute("href", "/login?page=drafts");
    await consent.check();
    await expect(login).toHaveAttribute(
      "href",
      "/login?device=android&page=drafts",
    );
    await page.goto("/#//other.invalid");
    await expect(login).toHaveAttribute("href", "/login?device=android");
  });
  test("another device can be signed out without closing the current session", async ({
    page,
  }) => {
    let revoked = false;
    await page.route("**/api/devices", (r) =>
      r.fulfill({
        json: revoked
          ? []
          : [
              {
                id: "test-device",
                created: Date.now(),
                expires: Date.now() + 86400000,
                current: false,
              },
            ],
      }),
    );
    await page.route("**/api/devices/test-device", (r) => {
      revoked = r.request().method() === "DELETE";
      return r.fulfill({ status: 204 });
    });
    await page.goto("/#settings");
    page.once("dialog", (d) => d.accept());
    await page
      .getByLabel("已登录的手机")
      .getByRole("button", { name: "撤销" })
      .click();
    await expect(page.getByText("目前没有长期登录的手机")).toBeVisible();
    expect(revoked).toBe(true);
  });
});
