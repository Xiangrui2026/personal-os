import { test, expect } from "@playwright/test";
test("reading library keeps Markdown, searches notes and opens a mobile detail", async ({
  page: p,
  request,
}) => {
  const { demo, account } = await (await request.get("/api/board")).json();
  expect(demo).toBe(true);
  const headers = { Origin: "http://127.0.0.1:8065", "X-Personal-OS": account };
  for (const [i, title] of [
    "透过冰晶看分子世界",
    "晶体生长中的界面现象",
    "Raman spectroscopy of molecular crystals",
  ].entries()) {
    const r = await request.post("/api/library", {
      headers,
      data: {
        kind: i ? "paper" : "book",
        sourceKey: i ? "zotero:samplenew" + i : "book:samplenew",
        title,
        categories: [i ? "材料" : "科普"],
        tags: i === 2 ? ["拉曼", "光谱"] : ["入门"],
        abstractEn:
          i === 2
            ? "Low-temperature Raman measurements of molecular crystals."
            : "",
        abstractZh: i === 2 ? "低温条件下分子晶体的拉曼光谱。" : "",
        year: "2025",
        authors: i ? "A. Chen, J. Li" : "杨清",
        url: "https://example.org/article",
      },
    });
    expect(r.ok()).toBe(true);
  }
  await p.goto("/#library");
  await p.getByLabel("按分类筛选").selectOption("材料");
  await p.getByLabel("按标签筛选").selectOption("拉曼");
  await p.getByLabel("搜索文献与书籍").fill("MEASUREMENTS 低温");
  await expect(p.locator(".lib-hit")).toHaveCount(1);
  await p.getByRole("button", { name: /Raman spectroscopy/ }).click();
  await expect(p.getByText("English abstract")).toBeVisible();
  await p.getByRole("button", { name: "写记录" }).click();
  const dialog = p.getByRole("dialog");
  await dialog.getByLabel("页码").fill("12");
  const phrase = "晶格中的振动模式";
  await dialog
    .locator("textarea")
    .first()
    .fill("**" + phrase + "**\n\n在低温下比较 $E=h\\nu$ 与实验值。");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await p.getByLabel("搜索文献与书籍").fill(phrase);
  await expect(p.locator(".lib-hit")).toHaveCount(1);
  await expect(p.locator(".lib-note").first()).toContainText("第 12 页");
  await expect(p.locator(".lib-note .katex").first()).toBeVisible();
  await p.getByLabel("按分类筛选").selectOption("");
  await p.getByLabel("按标签筛选").selectOption("");
  await p.getByLabel("搜索文献与书籍").fill("");
  await expect(p.locator(".lib-hit").first()).toBeVisible();
  await expect(p.getByRole("button", { name: /透过冰晶/ })).toBeVisible();
  const sidebar = p.locator(".sidebar");
  for (const height of [720, 800]) {
    await p.setViewportSize({ width: 1280, height });
    expect(
      await sidebar.evaluate((el) => el.scrollHeight - el.clientHeight),
    ).toBe(0);
  }
  if (!process.env.CI) await p.screenshot({ path: "test-results/library.png" });
  await p.setViewportSize({ width: 1152, height: 520 });
  await expect(sidebar).toHaveCSS("scrollbar-width", "none");
  const logout = sidebar.getByRole("button", { name: "退出登录" });
  await logout.focus();
  await expect(logout).toBeInViewport();
  await p.setViewportSize({ width: 375, height: 800 });
  await p.reload();
  await p.getByRole("button", { name: /Raman spectroscopy/ }).click();
  await expect(
    p.getByRole("heading", { name: /Raman spectroscopy/ }),
  ).toBeVisible();
  await expect(p.locator(".lib-note").first()).toContainText(phrase);
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  if (!process.env.CI)
    await p.screenshot({ path: "test-results/lib-phone.png" });
  await p.getByRole("button", { name: "iPad 收件" }).click();
  await expect(p.getByLabel("快捷指令地址")).toHaveValue(/\/inbox$/);
  await p.getByRole("button", { name: "返回书目" }).click();
  await p.getByRole("button", { name: /透过冰晶/ }).click();
  await expect(p.getByText("原始下载链接")).toBeVisible();
});
