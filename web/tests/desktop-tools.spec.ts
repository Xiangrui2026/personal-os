import { test, expect } from "@playwright/test";

test("Windows tools stay in the sidebar and their relevant pages", async ({
  page,
}) => {
  await page.goto("/#library");
  const sidebar = page.locator(".sidebar");
  const trigger = sidebar.getByRole("button", { name: "桌面工具" });
  const menu = page.locator("#desktop-tools");
  await expect(sidebar).toBeVisible();
  await expect(page.locator("[data-desktop-action]")).toHaveCount(0);
  // Simulate the flags the isolated Qt script publishes. Native action
  // delivery is tested separately through the Qt WebEngine UI.
  await page.evaluate(() => {
    document.documentElement.dataset.osDesktop = "ready";
    document.dispatchEvent(new Event("personal-os:desktop"));
  });
  await expect(trigger).toBeVisible();
  for (const height of [720, 800, 900]) {
    await page.setViewportSize({ width: 1280, height });
    expect(
      await sidebar.evaluate((el) => el.scrollHeight - el.clientHeight),
    ).toBe(0);
    await trigger.click();
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect(menu.getByRole("button")).toHaveCount(4);
    if (height === 800 && !process.env.CI)
      await page.screenshot({ path: "test-results/windows-tools.png" });
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  }
  await trigger.click();
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.getByRole("button", { name: "速记", exact: true }).click();
  await page
    .locator("dialog")
    .getByRole("button", { name: "关闭", exact: true })
    .click();
  await trigger.click();
  await menu.getByRole("button", { name: "同步到 Obsidian" }).click();
  await expect(menu).toBeHidden();
  await trigger.click();
  await page.locator("main").click({ position: { x: 4, y: 4 } });
  await expect(menu).toBeHidden();
  for (const [hash, title] of [
    ["library", "Zotero 与书架"],
    ["calendar", "显示桌面小组件"],
    ["diary", "同步到 Obsidian"],
    ["reviews", "同步到 Obsidian"],
  ]) {
    await page.goto("/#" + hash);
    await expect(
      page.locator("main").getByRole("button", { name: title }),
    ).toBeVisible();
  }
  await page.goto("/#daily");
  await page.setViewportSize({ width: 1280, height: 540 });
  await expect(page.locator("html")).toHaveCSS("scrollbar-width", "none");
  await expect(sidebar).toHaveCSS("scrollbar-width", "none");
  await page.mouse.move(840, 350);
  await page.mouse.wheel(0, 360);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
  await page.keyboard.press("End");
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollHeight - innerHeight - scrollY,
      ),
    )
    .toBeLessThanOrEqual(1);
  await page.keyboard.press("Home");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.goto("/#reviews");
  await page.setViewportSize({ width: 820, height: 540 });
  await page.getByRole("button", { name: "导航菜单" }).click();
  await trigger.click();
  await expect(menu).toBeInViewport({ ratio: 1 });
  if (!process.env.CI)
    await page.screenshot({ path: "test-results/windows-small.png" });
  await menu.getByRole("button", { name: "Vault 设置" }).click();
  await expect(menu).toBeHidden();
  await expect(sidebar).not.toBeInViewport();
  await expect(page.locator("html")).toHaveCSS("scrollbar-width", "none");
  await page.evaluate(() => {
    delete document.documentElement.dataset.osDesktop;
    document.dispatchEvent(new Event("personal-os:desktop"));
  });
  await expect(page.locator("[data-desktop-action]")).toHaveCount(0);
  await expect(page.locator("html")).toHaveCSS("scrollbar-width", "auto");
});
