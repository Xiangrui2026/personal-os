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
