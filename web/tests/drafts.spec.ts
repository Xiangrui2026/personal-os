import { test, expect } from "@playwright/test";

test("a shortcut token accepts a PDF and retries but cannot access any page", async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  const api = "/api/drafts?date=2020-04-05";
  const board = await (await request.get("/api/board")).json();
  expect(board.demo).toBe(true);
  const session = {
    Origin: "http://127.0.0.1:8065",
    "X-Personal-OS": board.account,
  };
  await page.goto("/#settings");
  const tokens = page.getByRole("region", { name: "访问令牌" });
  await tokens.getByLabel("令牌名称").fill("iPad 草稿");
  await tokens.getByLabel("访问权限").selectOption("upload");
  await tokens.getByRole("button", { name: "创建访问令牌" }).click();
  const key = await tokens.getByLabel(/令牌仅显示一次/).inputValue();
  const headers = { Authorization: "Bearer " + key };
  await tokens.getByRole("button", { name: "已保存，隐藏" }).click();
  const record = tokens
    .locator(".token-row")
    .filter({ hasText: "iPad 草稿" })
    .first();
  await expect(record).toContainText("仅上传草稿");
  // The printable fixture contains only synthetic paper. Do not include the settings page.
  const paper = await page.context().newPage();
  await paper.setContent(
    '<h2>Small test</h2><p style="break-before:page">second page</p>',
  );
  const pdf = await paper.pdf({ format: "A5" });
  await paper.close();
  const result = await request.post(api, {
    headers,
    data: pdf,
    timeout: 70000,
  });
  expect(result.status()).toBe(201);
  const { date, id, pages } = await result.json();
  expect(date).toBe("2020-04-05");
  expect(pages).toBe(2);
  const doc = "/api/drafts/" + id;
  const receipt = await request.post(api, {
    headers,
    multipart: {
      file: { name: "page.pdf", mimeType: "application/pdf", buffer: pdf },
    },
  });
  expect(receipt.status()).toBe(200);
  expect(await receipt.json()).toMatchObject({ duplicate: true, id, pages });
  for (const url of [
    api,
    doc + "/original",
    doc + "/pages/1",
    "/api/board",
    "/api/reviews",
  ]) {
    expect((await request.get(url, { headers })).status()).toBe(403);
  }
  expect((await request.delete(doc, { headers })).status()).toBe(403);
  expect(await (await request.get(doc + "/original")).body()).toEqual(pdf);
  const rendered = await request.get(doc + "/pages/2");
  expect(rendered.headers()["content-type"]).toBe("image/jpeg");
  expect((await rendered.body()).length).toBeGreaterThan(1000);
  expect((await request.delete(doc, { headers: session })).status()).toBe(204);
  expect((await request.get(doc + "/pages/1")).status()).toBe(404);
  page.once("dialog", (dialog) => dialog.accept());
  await record.getByRole("button", { name: "撤销" }).click();
  await expect(
    tokens.locator(".token-row").filter({ hasText: "iPad 草稿" }),
  ).toHaveCount(0);
  expect((await request.post(api, { headers, data: pdf })).status()).toBe(401);
});

test("drafts page keeps unsaved text and shows only authenticated images in Markdown", async ({
  page: p,
  request,
}) => {
  test.setTimeout(75000);
  const state = await (await request.get("/api/board")).json();
  expect(state.demo).toBe(true);
  const headers = {
    Origin: "http://127.0.0.1:8065",
    "X-Personal-OS": state.account,
  };
  const paper = await p.context().newPage();
  await paper.setViewportSize({ width: 640, height: 480 });
  await paper.setContent(
    '<body style="background:repeating-linear-gradient(0deg,white,white 39px,#d8e8ff 40px);padding:20px 30px;color:#1d3760;font:24px Georgia"><h2>Notes  /  01</h2><p>f(x) = x² + 1</p><p style="margin-top:78px">Idea → Compare with the linear case</p></body>',
  );
  const buffer = await paper.screenshot();
  await paper.close();
  await p.goto("/#daily");
  await p
    .getByRole("region", { name: "每日复盘" })
    .getByRole("button", { name: /复盘草稿/ })
    .click();
  await expect(p).toHaveURL(/#drafts$/);
  const upload = p.waitForResponse(
    (r) => r.url().includes("/api/drafts?") && r.request().method() === "POST",
  );
  await p
    .getByLabel("选择草稿文件")
    .setInputFiles({ name: "paper.png", mimeType: "image/png", buffer });
  const { id, date } = await (await upload).json();
  const root = "/api/drafts/" + id;
  try {
    await expect(p.getByText("等待整理")).toBeVisible();
    await p.getByRole("button", { name: "查看原页", exact: true }).click();
    await expect(p.getByRole("dialog").getByAltText("草稿原页")).toBeVisible();
    await p.getByRole("button", { name: "关闭原页" }).click();
    await p.getByRole("button", { name: "手动整理" }).click();
    const input = p.getByLabel("草稿正文", { exact: true });
    const md =
      "## 函数笔记\n\n$f(x) = x^2 + 1$\n\n![原稿](" +
      root +
      "/pages/1)\n\n![外部资源](https://example.org/tracker.png)\n\n![其他接口](/api/board)";
    await input.fill(md);
    await p
      .getByRole("navigation")
      .getByRole("button", { name: "日记", exact: true })
      .click();
    await p
      .getByRole("navigation")
      .getByRole("button", { name: "复盘草稿", exact: true })
      .click();
    await expect(input).toHaveValue(md);
    await p.getByRole("button", { name: "保存草稿" }).click();
    await expect(p.locator(".draft-note .katex")).toBeVisible();
    await expect(p.locator(".draft-note .markdown img")).toHaveCount(1);
    await expect(p.locator(".draft-note .markdown img")).toHaveAttribute(
      "src",
      root + "/pages/1",
    );
    await p.reload();
    await expect(p.locator(".draft-text .markdown")).toContainText("函数笔记");
    const daily = await (await request.get("/api/daily?date=" + date)).json();
    expect(daily.material).toContain("函数笔记");
    expect(daily.material).not.toContain(root);
    expect(daily.drafts.pages).toBeGreaterThan(0);
    await p.screenshot({ path: "test-results/drafts.png" });
    await p.setViewportSize({ width: 360, height: 800 });
    await expect(p.locator(".phone-dock")).toBeVisible();
    await expect(p.locator(".draft-note .katex")).toBeVisible();
    expect(
      await p.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(360);
    await p.screenshot({ path: "test-results/drafts-mobile.png" });
    await p.getByRole("button", { name: "编辑", exact: true }).click();
    await expect(input).toHaveValue(md);
    expect(
      await p.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(360);
    // Simulate an acknowledgement arriving while the user is still typing.
    let finish!: () => void;
    const response = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await p.route("**" + root + "/pages/1", async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      const result = await route.fetch();
      await response;
      await route.fulfill({ response: result });
    });
    await input.fill("初稿");
    const sent = p.waitForRequest(
      (r) => r.method() === "PUT" && r.url().endsWith(root + "/pages/1"),
    );
    const save = p.getByRole("button", { name: "保存草稿" });
    await save.click();
    await sent;
    try {
      await input.fill("继续补写");
    } finally {
      finish();
    }
    await expect(save).toBeEnabled();
    await expect(input).toHaveValue("继续补写");
    await save.click();
    await expect(p.locator(".draft-text .markdown")).toContainText("继续补写");
    await p.getByRole("button", { name: "编辑", exact: true }).click();
    const other = await request.put(root + "/pages/1", {
      headers,
      data: { version: 4, markdown: "来自其他客户端" },
    });
    expect(other.status()).toBe(200);
    await input.fill("我的笔记");
    await p.getByRole("button", { name: "保存草稿" }).click();
    await expect(p.getByRole("alert")).toContainText("其他设备已经更新");
    await expect(input).toHaveValue("我的笔记");
    await p.getByRole("button", { name: "取消编辑" }).click();
    await expect(p.locator(".draft-text")).toContainText("来自其他客户端");
    p.once("dialog", (d) => d.accept());
    await p.getByRole("button", { name: "删除本份文件" }).click();
    await expect(p.getByText("这一天还没有草稿")).toBeVisible();
  } finally {
    await request.delete(root, { headers });
  }
});

test("vision progress is streamed and a failed page can be retried with no duplicate extraction", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 390, height: 844 });
  await p.route("**/api/settings", async (route) => {
    const cfg = await (await route.fetch()).json();
    await route.fulfill({ json: { ...cfg, configured: true } });
  });
  let called = 0;
  const id = "e".repeat(32);
  await p.route("**/api/drafts?date=*", (r) =>
    r.fulfill({
      json: {
        date: new URL(r.request().url()).searchParams.get("date"),
        history: [],
        drafts: [
          {
            id,
            created: Date.now(),
            size: 1234,
            mime: "image/png",
            pages: [
              {
                page: 1,
                version: 1,
                markdown: called > 1 ? "**已整理图像**" : null,
                error: called === 1 ? "需要重试" : null,
                ideas: [],
              },
            ],
          },
        ],
      },
    }),
  );
  await p.route("**/api/drafts/" + id + "/pages/1", (r) =>
    r.fulfill({
      status: 200,
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    }),
  );
  await p.route("**/api/drafts/recognize", (r) => {
    expect(r.request().headers().accept).toContain("text/event-stream");
    called++;
    const events = [
      { type: "stage", label: "识别草稿纸" },
      { type: "progress", count: 42 },
      {
        type: "done",
        value: {
          processed: called > 1 ? 1 : 0,
          failed: called === 1 ? 1 : 0,
          ideas: 0,
        },
      },
    ];
    return r.fulfill({
      contentType: "text/event-stream",
      body: events.map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""),
    });
  });
  await p.goto("/#drafts");
  await p.getByRole("button", { name: "立即识别" }).click();
  await expect(p.getByText("已保留原页")).toBeVisible();
  await p.getByRole("button", { name: "重试识别" }).click();
  await expect(p.locator(".draft-text")).toContainText("已整理图像");
  await expect(
    p.getByRole("button", { name: /重试识别|立即识别/ }),
  ).toHaveCount(0);
  expect(called).toBe(2);
});

test("the vision override persists independently and clears when changing providers", async ({
  page: p,
}) => {
  let config: Record<string, unknown> | undefined;
  await p.route("**/api/settings", async (r) => {
    if (r.request().method() === "PUT") {
      const body = r.request().postDataJSON();
      expect(body.key).toBe("");
      config = body.config;
      return r.fulfill({ status: 204 });
    }
    const defaults = await (await r.fetch()).json();
    return r.fulfill({
      json: {
        ...defaults,
        configured: true,
        config: config ?? defaults.config,
      },
    });
  });
  await p.goto("/#settings");
  const vision = p.getByLabel(/草稿视觉模型/);
  await vision.fill("fixture-vision");
  await p.getByRole("button", { name: "保存设置" }).click();
  await expect(p.getByText("设置已保存")).toBeVisible();
  await p.reload();
  await expect(vision).toHaveValue("fixture-vision");
  await expect(p.getByLabel("模型名称")).not.toHaveValue("fixture-vision");
  await p
    .getByRole("combobox", { name: "服务商", exact: true })
    .selectOption("openai");
  await expect(vision).toHaveValue("");
  await expect(
    p.locator('form.settings input[type="password"]'),
  ).toHaveAttribute("required", "");
});

test("phone PDF limits, upload stages and direct navigation to page fifty", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 320, height: 640 });
  let uploaded = false;
  let requests = 0;
  let finish!: () => void;
  const ready = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const id = "f".repeat(32);
  await p.route("**/api/drafts?date=*", async (r) => {
    const req = r.request();
    const date = new URL(req.url()).searchParams.get("date");
    if (req.method() === "POST") {
      requests++;
      expect(req.headers()["x-personal-os"]).toBe("local-test");
      expect(req.headers()["content-type"]).toBe("application/octet-stream");
      await ready;
      uploaded = true;
      await r.fulfill({
        status: 201,
        json: { id, date, pages: 50, duplicate: false },
      });
      return;
    }
    await r.fulfill({
      json: {
        date,
        history: [],
        drafts: uploaded
          ? [
              {
                id,
                created: Date.now(),
                size: 100 * 1024 * 1024,
                mime: "application/pdf",
                pages: Array.from({ length: 50 }, (_, i) => ({
                  page: i + 1,
                  version: 1,
                  markdown: "笔记 " + (i + 1),
                  ideas: [],
                  error: null,
                })),
              },
            ]
          : [],
      },
    });
  });
  await p.route("**/api/drafts/" + id + "/pages/*", (r) =>
    r.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    }),
  );
  await p.goto("/#drafts");
  const input = p.getByLabel("选择草稿文件");
  await expect(p.getByText(/单份 PDF 最多 50 页/)).toBeVisible();
  // Only exercise client-side file size checks here. The renderer test builds
  // a full-size PDF and the separate shortcut test performs a real upload.
  const choose = (type: string, size: number) =>
    input.evaluate(
      (el, { type, size }) => {
        const file = new File(
          ["%PDF-1.4"],
          type === "application/pdf" ? "paper.PDF" : "paper.png",
          { type },
        );
        Object.defineProperty(file, "size", { value: size });
        const dt = new DataTransfer();
        dt.items.add(file);
        (el as HTMLInputElement).files = dt.files;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      },
      { type, size },
    );
  await choose("image/png", 16 * 1024 * 1024 + 1);
  await expect(p.getByRole("alert")).toContainText("16 MiB");
  await choose("application/pdf", 100 * 1024 * 1024 + 1);
  await expect(p.getByRole("alert")).toContainText("100 MiB");
  expect(requests).toBe(0);
  try {
    await choose("application/pdf", 100 * 1024 * 1024);
    await expect(p.getByRole("button", { name: "上传草稿" })).toBeDisabled();
    // Playwright intercepts the request before network transmission.
    await expect(
      p.getByRole("progressbar", { name: "上传进度" }),
    ).toBeVisible();
    await expect(p.locator(".draft-status")).toContainText("正在上传");
    await expect(p.getByText("这一天还没有草稿")).toHaveCount(0);
    await p.screenshot({
      path: "test-results/phone-upload.png",
      animations: "disabled",
    });
  } finally {
    finish();
  }
  const picker = p.getByLabel("跳转到草稿页");
  await expect(picker).toBeVisible();
  await expect(
    p.getByRole("button", { name: "上一页", exact: true }),
  ).toBeDisabled();
  await picker.selectOption(id + "-50");
  await expect(p.locator(".draft-text")).toContainText("笔记 50");
  await expect(
    p.getByRole("button", { name: "下一页", exact: true }),
  ).toBeDisabled();
  await expect(
    p
      .getByRole("complementary", { name: "草稿页列表" })
      .locator('[aria-pressed="true"]'),
  ).toBeInViewport();
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await p.screenshot({
    path: "test-results/phone-pdf-50.png",
    animations: "disabled",
  });
  await p.getByRole("button", { name: "上一页", exact: true }).click();
  await expect(p.locator(".draft-text")).toContainText("笔记 49");
  await p.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(picker).toHaveValue(id + "-50");
  expect(requests).toBe(1);
});
