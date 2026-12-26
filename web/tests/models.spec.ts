import { test, expect } from "@playwright/test";
test("per-task services persist without exposing keys", async ({
  page: p,
  request,
}) => {
  const account = await (await request.get("/api/board")).json();
  expect(account.demo).toBe(true);
  const headers = {
    Origin: "http://127.0.0.1:8065",
    "X-Personal-OS": account.account,
  };
  const clear = async () => {
    const { config } = await (await request.get("/api/settings")).json();
    expect(
      (
        await request.put("/api/settings", {
          headers,
          data: { config, remove: true, key: "" },
        })
      ).ok(),
    ).toBeTruthy();
  };
  await clear();
  try {
    await p.goto("/#settings");
    await p
      .getByRole("textbox", { name: "模型名称", exact: true })
      .fill("small");
    await p.locator("input[type=password]").first().fill("demo-primary");
    await p.locator("form.settings .opt input").first().uncheck();
    await p.getByRole("button", { name: "添加密钥" }).click();
    const more = p.locator(".model-account");
    await more.getByLabel("服务名称").fill("长文精读");
    await more.getByLabel("默认模型").fill("large");
    await p.getByLabel("默认服务思考强度").selectOption("off");
    await more.getByLabel("长文精读思考强度").selectOption("medium");
    await p.getByLabel("每日复盘思考强度").selectOption("high");
    await more.locator("input[type=password]").fill("demo-alternate");
    await p.getByLabel("逐句翻译服务").selectOption({ label: "长文精读" });
    await p.getByLabel("每日复盘模型").fill("strong");
    await p.getByRole("button", { name: "保存设置" }).click();
    await expect(p.getByText("设置已保存")).toBeVisible();
    const data = await (await request.get("/api/settings")).json();
    expect(JSON.stringify(data)).not.toContain("demo-");
    expect(data.config.thinking).toBe("off");
    expect(data.models.profiles[0].thinking).toBe("medium");
    expect(data.models.routes.daily.thinking).toBe("high");
    expect(data.models.routes.translate.profile).toBe(
      data.models.profiles[0].id,
    );
    await p.setViewportSize({ width: 375, height: 812 });
    await p.reload();
    await expect(p.getByLabel("每日复盘模型")).toHaveValue("strong");
    await expect(p.getByLabel("每日复盘思考强度")).toHaveValue("high");
    await expect(
      p.getByLabel("逐句翻译思考强度").locator("option:checked"),
    ).toHaveText("跟随服务 · 中");
    await expect(p.getByLabel("逐句翻译服务")).toHaveValue(
      data.models.profiles[0].id,
    );
    expect(
      await p.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(375);
    if (!process.env.CI)
      await p
        .locator(".model-hub")
        .screenshot({ path: "test-results/models.png" });
  } finally {
    await clear();
  }
});
