import { test, expect, type Page } from "@playwright/test";
import {
  add,
  day,
  rows,
  rank,
  slices,
  span,
  tick,
  midnight,
  quadrant,
  type Board,
} from "../src/model";
const empty: Board = {
  goals: [],
  groups: [],
  tasks: [],
  plans: [],
  habits: [],
  ticks: [],
  choices: [],
  logs: [],
  ideas: [],
  diary: [],
  topics: [],
};
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const save = async (p: Page) => {
  await button(p, "保存").click();
  await expect(p.getByRole("dialog")).not.toBeVisible();
};
test.beforeEach(async ({ page, request }) => {
  const current = await (await request.get("/api/board")).json();
  expect(current.demo).toBe(true);
  const res = await request.put("/api/board", {
    headers: {
      Origin: "http://127.0.0.1:8065",
      "X-Personal-OS": current.account,
    },
    data: { version: current.version, board: empty },
  });
  expect(res.ok()).toBe(true);
  page.on("pageerror", (e) => {
    throw e;
  });
});
test("midnight continues the same timer and task without copying a plan", async () => {
  const today = day();
  const start = midnight(today);
  const yesterday = add(today, -1);
  const log = {
    id: "timer",
    item: "task",
    title: "夜读",
    start: start - 600000,
    end: null as number | null,
    note: "笔记",
  };
  const board: Board = {
    ...empty,
    tasks: [
      {
        id: "task",
        title: "夜读",
        group: "g",
        deadline: null,
        done: false,
        finished: null,
      },
    ],
    plans: [{ task: "task", date: yesterday, time: "23:50" }],
    logs: [log],
  };
  expect(rows(board, today, true)).toMatchObject([
    { id: "task", time: "00:00" },
  ]);
  expect(rows(board, today)).toHaveLength(1);
  expect(rows(board, add(today, 1))).toHaveLength(0);
  expect(slices(board, yesterday, start + 300000)).toMatchObject([
    { to: start, live: false },
  ]);
  expect(slices(board, today, start)).toMatchObject([
    { id: "timer", from: start, live: true },
  ]);
  log.end = start + 300000;
  expect(slices(board, today, log.end)).toMatchObject([
    { from: start, to: log.end, live: false },
  ]);
  expect(rows(board, add(today, 1), true)).toHaveLength(0);
  log.end = start;
  expect(rows(board, today, true)).toHaveLength(0);
  expect(board.plans).toHaveLength(1);
});
test("AI moves persist and only a new task or explicit click invokes classification", async ({
  page: p,
}) => {
  const calls: string[][] = [];
  await p.route("**/api/settings", async (route) => {
    const result = await route.fetch();
    const settings = await result.json();
    await route.fulfill({
      json: {
        ...settings,
        configured: true,
        config: { ...settings.config, autoSort: true },
      },
    });
  });
  await p.route("**/api/classify", async (route) => {
    const { items, force } = route.request().postDataJSON();
    calls.push(items.map((t: { title: string }) => t.title));
    const value = items.map(() => (force ? 0 : 3));
    await route.fulfill({
      contentType: "text/event-stream",
      body: "data: " + JSON.stringify({ type: "done", value }) + "\n\n",
    });
  });
  await p.goto("/#daily");
  for (const title of ["写提纲", "校对"]) {
    await button(p, "新建任务").click();
    await p.getByLabel("任务名称").fill(title);
    await save(p);
    await expect(p.locator(".q3").getByText(title)).toBeVisible();
    if (title === "写提纲") {
      await button(p, "调整 写提纲").click();
      await p.getByLabel("调整象限").selectOption("2");
      await save(p);
    }
  }
  await p.reload();
  await expect(p.locator(".q2").getByText("写提纲")).toBeVisible();
  await expect(p.locator(".q3").getByText("校对")).toBeVisible();
  await p.waitForTimeout(900);
  expect(calls).toEqual([["写提纲"], ["校对"]]);
  await p.locator(".ai-action").click();
  await expect(p.locator(".q0 .taskline")).toHaveCount(2);
  expect(calls).toHaveLength(3);
  await p.reload();
  await expect(p.locator(".q0 .taskline")).toHaveCount(2);
});
test("consecutive saves retain the account with a version-only server response", async ({
  page: p,
  request,
}) => {
  const { account } = await (await request.get("/api/board")).json();
  const writes: string[] = [];
  await p.route("**/api/board", async (route) => {
    const req = route.request();
    if (req.method() !== "PUT") return route.continue();
    const sent = req.headers()["x-personal-os"];
    writes.push(sent);
    if (sent !== account) return route.fulfill({ status: 401 });
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    const { version } = await response.json();
    // Older deployments only acknowledged the new version.
    await route.fulfill({ json: { version } });
  });
  await p.goto("/#plans");
  const names = ["读书计划", "练习计划", "写作计划"];
  for (const name of names) {
    await button(p, "新建目标").click();
    await p.getByLabel("目标名称").fill(name);
    await save(p);
    expect(writes[writes.length - 1]).toBe(account);
    await expect(p.getByText("登录工作空间")).toHaveCount(0);
  }
  expect(writes).toHaveLength(names.length);
  await p.reload();
  for (const name of names) await expect(button(p, name)).toBeVisible();
  const updated = await (await request.get("/api/board")).json();
  expect(updated.account).toBe(account);
  expect(updated.board.goals).toHaveLength(names.length);
});
test("goals, independent groups, scheduling and manual overrides", async ({
  page: p,
}) => {
  await p.goto("/#plans");
  await button(p, "新建目标").click();
  await p.getByLabel("目标名称").fill("完成课题");
  await button(p, "加粗").click();
  await expect(p.getByLabel("富文本正文", { exact: true })).toBeFocused();
  await p
    .getByLabel("富文本正文", { exact: true })
    .pressSequentially("Research");
  await save(p);
  await button(p, "完成课题").click();
  await expect(
    p
      .locator("strong")
      .getByText("Research", { exact: true })
      .or(p.locator("strong").filter({ hasText: "Research" })),
  ).toBeVisible();
  await button(p, "新建任务组").click();
  await p.getByLabel("任务组名称").fill("实验材料");
  await p.getByLabel("不清理已完成任务").check();
  await save(p);
  await button(p, "新建任务").click();
  await p.getByLabel("任务名称").fill("整理样本");
  await button(p, "时间与循环").click();
  await p.getByLabel("截止日期").fill(add(day(), 3));
  await p.getByLabel("安排日期").fill(day());
  await save(p);
  await button(p, "编辑任务组 实验材料").click();
  await expect(p.getByLabel("不清理已完成任务")).toBeChecked();
  await p.getByLabel("所属目标").selectOption("");
  await save(p);
  await button(p, "独立任务组").click();
  await expect(p.locator(".group-origin")).toContainText("不清理");
  await expect(p.getByText("0 / 1")).toBeVisible();
  await button(p, "日历").click();
  await p.locator(".daylist").getByText("整理样本").click();
  await p.getByLabel("调整象限").selectOption("2");
  await save(p);
  await p.goto("/#daily");
  await expect(p.locator(".q2").getByText("整理样本")).toBeVisible();
  await p.getByLabel("完成 整理样本").click();
  await expect(p.getByLabel("撤销完成 整理样本")).toBeVisible();
  await p.reload();
  await p.goto("/#plans");
  await button(p, "独立任务组").click();
  await expect(p.getByText("1 / 1")).toBeVisible();
});
test("goal cards reflect the grouped tasks and today's recurring completion", async ({
  page: p,
  request,
}) => {
  const { version, account } = await (await request.get("/api/board")).json();
  const board: Board = {
    ...empty,
    goals: [
      "数学复习",
      "复习英语",
      "读书计划",
      "课程报告",
      "一个很长的目标名称".repeat(5),
      "六",
      "七",
      "八",
      "最后一个长目标".repeat(8),
    ].map((title, i) => ({ id: "g" + i, title, body: "" })),
    groups: [
      { id: "a", goal: "g0", title: "代数" },
      { id: "b", goal: "g0", title: "几何" },
      { id: "c", goal: null, title: "其他" },
    ],
    tasks: [
      {
        id: "t1",
        group: "a",
        title: "课后题",
        done: false,
        finished: null,
        deadline: null,
      },
      {
        id: "t2",
        group: "b",
        title: "复习公式",
        done: false,
        finished: null,
        deadline: null,
        repeat: { since: add(day(), -1), until: null, check: true, time: "" },
      },
      {
        id: "t3",
        group: "c",
        title: "打印讲义",
        done: false,
        finished: null,
        deadline: null,
      },
    ],
    ticks: [{ habit: "t2", date: day(), status: "done" }],
  };
  const write = await request.put("/api/board", {
    headers: { Origin: "http://127.0.0.1:8065", "X-Personal-OS": account },
    data: { version, board },
  });
  expect(write.status()).toBe(200);
  await p.goto("/#plans");
  const goal = button(p, "数学复习");
  await expect(goal).toContainText("2 个任务组");
  await expect(goal).toContainText("已完成 1/2");
  await expect(goal).toContainText("50%");
  await expect(p.locator(".goal-card")).toHaveCount(8);
  await expect(p.locator(".group")).toHaveCount(0);
  await goal.click();
  await expect(p.locator(".goal-card,.taskline")).toHaveCount(0);
  await expect(p.locator(".group")).toHaveCount(2);
  await button(p, "代数").click();
  await expect(p.locator(".group")).toHaveCount(0);
  await p.getByRole("checkbox", { name: "完成 课后题" }).click();
  await button(p, "全部目标").click();
  await expect(goal).toContainText("100%");
  await button(p, "全部任务组").click();
  await expect(button(p, "全部任务组")).toHaveAttribute("aria-pressed", "true");
  await expect(p.locator(".group")).toHaveCount(3);
  await button(p, "独立任务组").click();
  await expect(p.locator(".group")).toHaveCount(1);
  await button(p, "其他").click();
  await expect(p.locator(".task-page")).toContainText("打印讲义");
  await button(p, "全部目标").click();

  await p.setViewportSize({ width: 320, height: 730 });
  await expect(p.locator(".phone")).toBeVisible();
  const cards = await p
    .locator(".goal-card")
    .evaluateAll((nodes) =>
      nodes.map((n) => n.getBoundingClientRect().toJSON()),
    );
  expect(cards[0].top).toBe(cards[1].top);
  expect(cards[2].top).toBeGreaterThan(cards[0].bottom);
  await button(p, "下一页").click();
  const last = button(p, board.goals[8].title);
  await last.click();
  await expect(p.locator(".goal-focus h2")).toHaveText(board.goals[8].title);
  await button(p, "‹ 返回目标").click();
  await expect(last).toBeVisible();
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await button(p, "新建目标").click();
  await p.getByRole("textbox", { name: "目标名称" }).fill("后来添加的目标");
  await save(p);
  await expect(button(p, "后来添加的目标")).toBeVisible();
});

test("a first task under an empty goal stays in that goal", async ({
  page: p,
  request,
}) => {
  await p.goto("/#plans");
  await button(p, "新建任务组").click();
  await p.getByLabel("任务组名称").fill("之前的独立组");
  await save(p);
  await button(p, "新建目标").click();
  await p.getByLabel("目标名称").fill("新目标");
  await save(p);
  await expect(p.locator(".plans")).not.toContainText("0/0");
  await button(p, "新目标").click();
  await button(p, "新建任务").click();
  await expect(p.getByLabel("所属任务组")).toContainText(
    "在「新目标」下新建任务组",
  );
  await p.getByLabel("所属任务组").click();
  await p.getByLabel("搜索目标或任务组").fill("之前");
  await expect(p.locator(".group-options")).toContainText("之前的独立组");
  await p.getByLabel("搜索目标或任务组").press("Escape");
  await p.getByLabel("任务组名称").fill("新章节");
  await p.getByLabel("任务名称").fill("梳理背景");
  await save(p);
  await button(p, "全部目标").click();
  await expect(button(p, "新目标")).toContainText("已完成 0/1");
  await button(p, "新目标").click();
  await expect(p.locator(".group")).toHaveCount(1);
  await button(p, "新章节").click();
  await expect(p.locator(".task-page")).toContainText("梳理背景");
  const { board }: { board: Board } = await (
    await request.get("/api/board")
  ).json();
  expect(board.groups.find((g) => g.id === board.tasks[0].group)?.goal).toBe(
    board.goals[0].id,
  );
});

test("daily skip, restore and timer across clients", async ({
  page: p,
  context,
}) => {
  await p.goto("/#habits");
  await button(p, "新建打卡").click();
  await p.getByLabel("打卡名称").fill("每日阅读");
  await save(p);
  await p.getByLabel("打卡 每日阅读").click();
  await expect(p.locator(".heat-grid button")).toHaveCount(84);
  await expect(p.locator(".heat-grid [aria-current]")).toHaveAttribute(
    "data-state",
    "已完成",
  );
  await expect(p.getByText("当日已打卡")).toBeVisible();
  await button(p, "移出当天 每日阅读").click();
  await expect(p.getByText("当日已移出，未打卡")).toBeVisible();
  await p.reload();
  await button(p, "后一天").click();
  await expect(p.getByLabel("打卡 每日阅读")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await button(p, "前一天").click();
  await button(p, "恢复").click();
  await button(p, "记录时间").click();
  await p.getByLabel("活动名称").fill("阅读");
  await button(p, "开始计时").click();
  await expect(p.locator(".timer.live")).toBeVisible();
  const next = await context.newPage();
  await next.goto("/#timeline");
  await next.locator(".timer.live").click();
  await next.getByLabel("随笔", { exact: true }).fill("读完第一章");
  await button(next, "结束并保存").click();
  await expect(next.getByText("读完第一章")).toBeVisible();
});
test("ideas and diary persist across clients", async ({ page: p, context }) => {
  await p.goto("/#diary");
  await button(p, "速记").click();
  await p.getByLabel("富文本正文", { exact: true }).fill("一条想法");
  await save(p);
  await button(p, "添加主题").click();
  await p.getByLabel("新主题").fill("读书手记");
  await button(p, "添加").click();
  await p.getByLabel("读书手记", { exact: true }).fill("试着把节奏放慢");
  await p.setViewportSize({ width: 375, height: 776 });
  await expect(p.locator(".phone-dock")).toBeVisible();
  await expect(p.getByLabel("读书手记", { exact: true })).toHaveValue(
    "试着把节奏放慢",
  );
  await p.setViewportSize({ width: 1080, height: 780 });
  await expect(p.locator(".phone-dock")).toHaveCount(0);
  await p.locator("header").getByText("保存日记").click();
  await expect(button(p, "已保存")).toBeVisible();
  const next = await context.newPage();
  await next.goto("/#diary");
  await expect(next.getByLabel("读书手记", { exact: true })).toHaveValue(
    "试着把节奏放慢",
  );
  await next.goto("/#ideas");
  await expect(next.getByText("一条想法")).toBeVisible();
});
test("mobile navigation and login design", async ({ page: p }) => {
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto("/");
  await p
    .getByRole("navigation", { name: "主导航" })
    .getByRole("button", { name: "日历" })
    .click();
  await expect(p.getByRole("heading", { name: "日历" })).toBeVisible();
  for (const path of [
    "plans",
    "daily",
    "timeline",
    "habits",
    "ideas",
    "diary",
    "reviews",
    "drafts",
    "settings",
  ]) {
    await p.goto("/#" + path);
    await p.waitForTimeout(100);
    expect(
      await p.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  }
  await p.route("**/api/board", (r) => r.fulfill({ status: 401 }));
  await p.reload();
  await expect(p.getByText("通过 IAM 登录")).toHaveAttribute(
    "href",
    "/login?page=settings",
  );
  await p.setViewportSize({ width: 1360, height: 830 });
  await p.screenshot({ path: "test-results/login.png" });
});
test("sample and responsive matrix", async ({ page: p }) => {
  await p.goto("/");
  await button(p, "载入示例，体验一天的安排").click();
  await button(p, "载入示例").click();
  await expect(p.locator(".day-review pre")).toContainText("提交实验数据初稿");
  await expect(
    p.locator(".quadrants").getByText("提交实验数据初稿", { exact: true }),
  ).toBeVisible();
  await p.waitForTimeout(4200);
  await p.screenshot({ path: "test-results/daily.png", fullPage: true });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.screenshot({ path: "test-results/mobile.png", fullPage: true });
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});
test("calendar recurrence and midnight split", () => {
  const board = structuredClone(empty);
  const date = "2026-12-31";
  board.habits.push({
    id: "h",
    title: "test",
    since: date,
    time: "",
    until: null,
  });
  tick(board, "h", date, "done");
  tick(board, "h", date, "skip");
  expect(rows(board, date)).toHaveLength(0);
  expect(rows(board, add(date, 1))[0].done).toBe(false);
  expect(span(date, "quarter").end).toBe(date);
  rank(board, "h", date, 3);
  rank(board, "h", date, 0);
  expect(board.choices).toEqual([{ item: "h", q: 0, date }]);
  const midnightMs = midnight(add(date, 1));
  board.logs.push({
    id: "x",
    title: "t",
    note: "",
    start: midnightMs - 1000,
    end: midnightMs + 2000,
  });
  for (const [d, ms] of [
    [date, 1000],
    [add(date, 1), 2000],
  ] as const) {
    const [slice] = slices(board, d, midnightMs + 3000);
    expect(slice.to - slice.from).toBe(ms);
  }
});
test("per-section templates, formulas and history", async ({ page: p }) => {
  await p.goto("/#diary");
  await button(p, "编辑模板 感受与思考").click();
  const value =
    "## {{日期}} · {{星期}}\n\n$E=mc^2$\n\n$$\n\\frac{1}{2}\n$$\n\n| a | b |\n|---|---|\n|1|2|";
  await p.getByLabel("模板内容", { exact: true }).fill(value);
  await button(p, "预览模板内容").click();
  await expect(p.locator(".template .katex")).toHaveCount(2);
  await expect(p.locator(".template table")).toHaveCount(1);
  await button(p, "保存模板").click();
  const field = p.getByLabel("感受与思考", { exact: true });
  await expect(field).toHaveValue(new RegExp(day()));
  await field.fill("保存原文 $x^2$");
  await p.locator("header").getByText("保存日记").click();
  await expect(button(p, "已保存")).toBeVisible();
  await button(p, "后一天").click();
  await expect(field).toHaveValue(new RegExp(add(day(), 1)));
  await button(p, "编辑模板 感受与思考").click();
  await p.getByLabel("模板内容", { exact: true }).fill("新提示");
  await button(p, "保存模板").click();
  await expect(field).toHaveValue("新提示");
  await p.reload();
  await expect(field).toHaveValue("保存原文 $x^2$");
  await expect(p.getByLabel("今天发生了什么", { exact: true })).toHaveValue("");
});
test("timeline shows colored task segments and per-task percentages", async ({
  page: p,
  request,
}) => {
  const current = await (await request.get("/api/board")).json();
  const date = add(day(), -1),
    t = midnight(date);
  const logs = [0, 1, 2].map((i) => ({
    id: "log" + i,
    item: i === 1 ? "beta" : "alpha",
    title: i === 1 ? "B" : "A",
    note: "",
    start: t + i * 3600000,
    end: t + (i + 1) * 3600000,
  }));
  const res = await request.put("/api/board", {
    headers: {
      Origin: "http://127.0.0.1:8065",
      "X-Personal-OS": current.account,
    },
    data: { version: current.version, board: { ...empty, logs } },
  });
  expect(res.ok()).toBe(true);
  await p.goto("/#timeline");
  await button(p, "前一天").click();
  const segments = p.locator(".day-track button");
  await expect(segments).toHaveCount(3);
  const colors = await segments.evaluateAll((els) =>
    els.map((e) => getComputedStyle(e).backgroundColor),
  );
  expect(colors[0]).toBe(colors[2]);
  expect(colors[0]).not.toBe(colors[1]);
  await expect(p.getByText("66.7%")).toBeVisible();
  await expect(p.getByText("33.3%")).toBeVisible();
  await p.screenshot({ path: "test-results/time.png" });
});
test("time views split shared minutes and count each tag once", async ({
  page: p,
  request,
}) => {
  const { account, version } = await (await request.get("/api/board")).json();
  const t = midnight(add(day(), -1)) + 9 * 3600000;
  const board: Board = {
    ...empty,
    groups: [{ id: "g", title: "项目", goal: null }],
    tasks: ["阅读", "写作"].map((title, i) => ({
      id: "t" + i,
      title,
      group: "g",
      done: false,
      deadline: null,
      finished: null,
    })),
    logs: [
      {
        id: "l1",
        title: "文献研读",
        item: "t0",
        additionalItems: ["t1"],
        tag: "研究",
        start: t,
        end: t + 3600000,
        note: "",
      },
      {
        id: "l2",
        title: "阅读",
        item: "t0",
        start: t + 3600000,
        end: t + 7200000,
        note: "",
      },
    ],
  };
  const res = await request.put("/api/board", {
    headers: { Origin: "http://127.0.0.1:8065", "X-Personal-OS": account },
    data: { version, board },
  });
  expect(res.ok()).toBe(true);
  await p.goto("/#timeline");
  await button(p, "前一天").click();
  const bars = p.locator(".day-track button");
  const rows = p.locator(".shares .share");
  await expect(rows.filter({ hasText: "阅读" })).toContainText("75.0%");
  await expect(rows.filter({ hasText: "写作" })).toContainText("25.0%");
  await expect(bars.last()).toHaveCSS("background-image", /linear-gradient/);
  await button(p, "标签视图").click();
  await expect(rows.filter({ hasText: "研究" })).toContainText("50.0%");
  await expect(rows.filter({ hasText: "未分类" })).toContainText("50.0%");
  await expect(bars.last()).toHaveCSS("background-image", "none");
  await bars.first().click();
  await button(p, "研究").click();
  await p.getByLabel("关联任务").selectOption({ label: "写作" });
  await save(p);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("100.0%");
  await p.reload();
  await button(p, "前一天").click();
  await expect(rows.locator("strong")).toHaveText(["50.0%", "50.0%"]);
  await bars.first().click();
  await expect(p.getByLabel("分类标签")).toHaveValue("研究");
  await button(p, "移除关联 阅读").click();
  await p.getByLabel("分类标签").fill("新标签");
  await save(p);
  await button(p, "标签视图").click();
  await expect(rows.filter({ hasText: "新标签" })).toContainText("50.0%");
  await p.setViewportSize({ width: 390, height: 844 });
  await expect(p.locator(".time-views")).toBeInViewport();
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBeTruthy();
  if (!process.env.CI)
    await p.screenshot({ path: "test-results/tag-view.png" });
});
test("a repeating task shares check-in state and a linked timer, once per day", async ({
  page: p,
  request,
}) => {
  await p.goto("/#plans");
  await button(p, "新建任务").click();
  await p.getByLabel("任务名称").fill("练琴");
  await button(p, "时间与循环").click();
  await p.getByLabel("每日循环").check();
  await p.getByLabel("加入每日打卡").check();
  await p.getByLabel("时间（可选）", { exact: true }).fill("09:20");
  await save(p);
  await button(p, "日历").click();
  await expect(p.locator(".daylist").getByText("练琴")).toHaveCount(1);
  await p.getByLabel("完成 练琴").click();
  await expect(p.getByLabel("撤销完成 练琴")).toBeVisible();
  await p.goto("/#habits");
  await expect(p.getByText("当日已打卡")).toBeVisible();
  await button(p, "后一天").click();
  await expect(p.getByLabel("打卡 练琴")).toBeDisabled();
  await button(p, "移出当天 练琴").click();
  await expect(p.getByText("当日已移出，未打卡")).toBeVisible();
  await button(p, "前一天").click();
  await expect(p.getByText("当日已打卡")).toBeVisible();
  await button(p, "记录时间").click();
  await p.getByLabel("关联任务").selectOption({ label: "练琴" });
  await expect(p.getByLabel("活动名称")).toHaveValue("练琴");
  await button(p, "开始计时").click();
  await p.locator(".timer.live").click();
  await p.getByLabel("随笔", { exact: true }).fill("练了音阶");
  await button(p, "切换活动").click();
  await p.getByLabel("活动名称").fill("喝水");
  await button(p, "开始计时").click();
  await expect(p.getByRole("dialog")).not.toBeVisible();
  const { board: b } = await (await request.get("/api/board")).json();
  expect(b.logs[0]).toMatchObject({ item: b.tasks[0].id, note: "练了音阶" });
  expect(b.logs[0].end).toBe(b.logs[1].start);
  expect(b.logs[1].item).toBeNull();
  expect(rows(b, add(day(), 1), true)).toHaveLength(0);
  expect(rows(b, add(day(), 2), true)[0].done).toBe(false);
});
test("fixed windows allow adjacent slots and reject overlapping saves", async ({
  page: p,
}) => {
  await p.goto("/#plans");
  const create = async (title: string, start: string, stop: string) => {
    await button(p, "新建任务").click();
    await p.getByLabel("任务名称").fill(title);
    await button(p, "时间与循环").click();
    await p.getByLabel("安排日期").fill(add(day(), 2));
    await p.getByLabel("时间（可选）", { exact: true }).fill(start);
    await p.getByLabel("结束时间（可选）").fill(stop);
  };
  await create("早读", "08:00", "08:30");
  await save(p);
  await create("晨会", "08:10", "09:00");
  await button(p, "保存").click();
  await expect(p.getByRole("dialog").getByText(/固定时段重叠/)).toBeVisible();
  await p.getByLabel("时间（可选）", { exact: true }).fill("08:30");
  await save(p);
  await p.goto("/#calendar");
  if (add(day(), 2).slice(0, 7) !== day().slice(0, 7))
    await button(p, "下月").click();
  await button(p, add(day(), 2)).click();
  await expect(p.locator(".daylist")).toContainText("08:00–08:30");
  await expect(p.locator(".daylist")).toContainText("08:30–09:00");
});
test("daily board previews all inputs, shows the cloud report and separates prompt settings", async ({
  page: p,
}) => {
  await p.goto("/#daily");
  await button(p, "速记").click();
  await p.getByLabel("富文本正文", { exact: true }).fill("日复盘材料示例");
  await save(p);
  const panel = p.getByRole("region", { name: "每日复盘" });
  await panel.getByText("查看当天复盘材料").click();
  await expect(panel.locator("pre")).toContainText("日复盘材料示例");
  await panel.getByLabel("我的复盘正文", { exact: true }).fill("补充事实");
  await button(p, "设置复盘服务").click();
  await p.getByText("查看每日复盘主提示词").click();
  await expect(p.getByText(/你是 Personal OS 的每日复盘助手/)).toBeVisible();
  await p.getByLabel("每日复盘补充提示词").fill("关注阅读时长");
  await p.route("**/api/daily?*", (r) =>
    r.fulfill({
      json: {
        material: "当天材料",
        report: {
          key: "day:" + day(),
          body: "**当天整体情况**",
          extra: "资料",
          created: Date.now(),
        },
      },
    }),
  );
  await p.goto("/#daily");
  await expect(panel.locator("strong")).toContainText("当天整体情况");
  await expect(panel.getByLabel("我的复盘正文", { exact: true })).toHaveValue(
    "资料",
  );
  await button(p, "历史复盘").click();
  await button(p, "每日复盘").click();
  await expect(p.locator(".review-layout h2")).toHaveText("每日复盘");
});
test("daily reviews show the Beijing midnight schedule and retain the reviewed date", async ({
  page: p,
}) => {
  await p.route("**/api/settings", async (route) => {
    const original = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...original,
        configured: true,
        config: { ...original.config, autoReview: true, autoSort: false },
      },
    });
  });
  await p.goto("/#daily");
  const panel = p.getByRole("region", { name: "每日复盘" });
  await expect(panel).toContainText("次日 00:00");
  await expect(button(p, "生成当天复盘")).toBeEnabled();
  await p.goto("/#settings");
  await expect(
    p.getByText(/每天北京时间 00:00 开始生成前一天的日报/),
  ).toBeVisible();
  await p.goto("/#reviews");
  await expect(p.getByText(/前一天的日报，其他复盘/)).toContainText(
    "北京时间 00:00",
  );
  await p.route("**/api/daily?*", (r) => {
    const date = new URL(r.request().url()).searchParams.get("date")!;
    return r.fulfill({
      json: {
        material: "晚间记录",
        report: {
          key: "day:" + date,
          body: "昨晚的工作",
          extra: "",
          created: midnight(add(date, 1)) + 120_000,
        },
      },
    });
  });
  await p.setViewportSize({ width: 375, height: 812 });
  await p.goto("/#daily");
  await expect(panel).toContainText("昨晚的工作");
  await expect(panel.locator(".row small")).toHaveText(
    day() + " · 次日 00:02 生成",
  );
});

test("a personal AccessToken is displayed once, scoped, and revocable", async ({
  page: p,
  request,
}) => {
  await p.goto("/#settings");
  const section = p.getByRole("region", { name: "访问令牌" });
  await section.getByLabel("令牌名称").fill("测试助手");
  await button(p, "创建访问令牌").click();
  const input = section.getByLabel(/令牌仅显示一次/);
  const token = await input.inputValue();
  expect(token.startsWith("pos_")).toBe(true);
  const headers = { Authorization: "Bearer " + token };
  expect((await request.get("/api/board", { headers })).ok()).toBe(true);
  expect((await request.get("/api/settings", { headers })).status()).toBe(403);
  await button(p, "已保存，隐藏").click();
  await p.reload();
  await expect(section.getByText("测试助手")).toBeVisible();
  await expect(input).toHaveCount(0);
  p.once("dialog", (dialog) => dialog.accept());
  await section
    .locator(".token-row")
    .filter({ hasText: "测试助手" })
    .getByText("撤销")
    .click();
  await expect(section.getByText("测试助手")).toHaveCount(0);
  expect((await request.get("/api/board", { headers })).status()).toBe(401);
});
test("native capture opens an idea without discarding another draft", async ({
  page: p,
}) => {
  await p.goto("/#daily");
  await button(p, "新建任务").click();
  await p.getByLabel("任务名称").fill("正在编辑");
  const capture = () =>
    p.evaluate(() => window.dispatchEvent(new Event("personal-os:capture")));
  await capture();
  await expect(p.getByLabel("任务名称")).toHaveValue("正在编辑");
  await button(p, "取消").click();
  await capture();
  await expect(p.getByRole("dialog", { name: "Idea 速记" })).toBeVisible();
  const snapshot = await p.evaluate(() => window.osSnapshot);
  expect(snapshot).toMatchObject({
    account: "local-test",
    version: expect.any(Number),
  });
  expect(snapshot).not.toHaveProperty("diary");
});
test("a minimized desktop can refresh its widget when a phone updates the board", async ({
  page: p,
  request,
}) => {
  await p.goto("/#daily");
  await expect(
    p.getByRole("heading", { name: "今天", exact: true }),
  ).toBeVisible();
  const state = await (await request.get("/api/board")).json();
  state.board.habits.push({
    id: "widget",
    title: "从手机更新",
    since: day(),
    time: "08:00",
    until: null,
  });
  const update = await request.put("/api/board", {
    headers: {
      Origin: "http://127.0.0.1:8065",
      "X-Personal-OS": state.account,
    },
    data: { board: state.board, version: state.version },
  });
  expect(update.ok()).toBe(true);
  await p.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      value: true,
      configurable: true,
    });
    window.dispatchEvent(new Event("personal-os:refresh"));
  });
  await expect
    .poll(() => p.evaluate(() => window.osSnapshot))
    .toMatchObject({
      items: [{ title: "从手机更新", time: "08:00", done: false }],
    });
});
test("unplanned tasks stay off the calendar until dropped or assigned", async ({
  page: p,
  request,
}) => {
  await p.goto("/#plans");
  await button(p, "新建任务").click();
  await p.getByLabel("任务名称").fill("选一篇论文");
  await button(p, "时间与循环").click();
  await expect(p.getByLabel("截止日期")).toHaveValue("");
  await expect(p.getByLabel("安排日期")).toHaveValue("");
  await save(p);
  await button(p, "新建任务").click();
  await p.getByLabel("任务名称").fill("整理摄影器材");
  await button(p, "时间与循环").click();
  await p.getByLabel("截止日期").fill(add(day(), 10));
  await save(p);
  await button(p, "待安排 · 2").click();
  const queue = p.getByRole("region", { name: "待安排任务" });
  const item = queue.locator(".queued-task").filter({ hasText: "选一篇论文" });
  await expect(item).toBeVisible();
  await expect(p.locator(".daylist .taskline")).toHaveCount(0);
  const d = +day().slice(-2) > 25 ? add(day(), -1) : add(day(), 1);
  await p.screenshot({ path: "test-results/queue.png", fullPage: true });
  await item.dragTo(button(p, d));
  await expect(p.locator(".daylist").getByText("选一篇论文")).toBeVisible();
  await expect(item).toHaveCount(0);
  await button(p, "撤销排期").click();
  await expect(item).toBeVisible();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.screenshot({ path: "test-results/queue-mobile.png", fullPage: true });
  await button(p, "将 选一篇论文 安排到 " + d).click();
  await expect(item).toHaveCount(0);
  await p.reload();
  await button(p, d).click();
  await expect(p.locator(".daylist").getByText("选一篇论文")).toBeVisible();
  await p.locator(".daylist").getByLabel("调整 选一篇论文").click();
  await p
    .getByRole("dialog")
    .getByText(/^移出 /)
    .click();
  await expect(item).toBeVisible();
  const { board } = await (await request.get("/api/board")).json();
  expect(board.plans).toHaveLength(0);
  expect(board.tasks[0].deadline).toBeNull();
  expect(board.tasks[1].deadline).toBe(add(day(), 10));
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test.describe("touch calendar", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 912 },
  });
  test("dragging by the handle assigns one date and cancelling a drag keeps the task pending", async ({
    page: p,
    request,
  }) => {
    await p.goto("/#calendar");
    await button(p, "添加待安排任务").tap();
    await p.getByLabel("任务名称").fill("联系导师");
    await button(p, "时间与循环").click();
    await expect(p.getByLabel("安排日期")).toHaveValue("");
    await save(p);
    await p.evaluate(() => window.scrollTo(0, 0));
    const item = p.locator(".queued-task").filter({ hasText: "联系导师" });
    const target = day().slice(0, 8) + "15";
    const start = await item.locator(".grip").boundingBox();
    const dest = await button(p, target).boundingBox();
    if (!start || !dest) throw new Error("Expected task handle and date cell");
    const session = await p.context().newCDPSession(p);
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
      pos?: { x: number; y: number; width: number; height: number },
    ) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: pos
          ? [{ x: pos.x + pos.width / 2, y: pos.y + pos.height / 2 }]
          : [],
      });
    await touch("touchStart", start);
    await touch("touchMove", dest);
    await expect(button(p, target)).toHaveAttribute("data-over", "yes");
    await touch("touchCancel");
    await expect(p.locator(".drag-preview")).toHaveCount(0);
    await expect(item).toBeVisible();
    await touch("touchStart", start);
    await touch("touchMove", dest);
    await expect(button(p, target)).toHaveAttribute("data-over", "yes");
    await p.screenshot({ path: "test-results/drag-touch.png" });
    await touch("touchEnd");
    await expect(item).toHaveCount(0);
    await expect(p.locator(".daylist").getByText("联系导师")).toBeVisible();
    const { board } = await (await request.get("/api/board")).json();
    expect(board.plans).toEqual([
      expect.objectContaining({
        task: board.tasks[0].id,
        date: target,
        time: "",
      }),
    ]);
    await session.detach();
  });
});

test("typed importance survives editing, influences the matrix and can be cleared", async ({
  page: p,
  request,
}) => {
  await p.goto("/#daily");
  await button(p, "新建任务").click();
  await p.getByLabel("任务名称").fill("回收包装");
  await button(p, "时间与循环").click();
  await expect(p.getByLabel("重要性")).toHaveValue("");
  await p.getByLabel("重要性").selectOption("low");
  await p.getByLabel("截止日期").fill(day());
  await save(p);
  await expect(p.locator(".q2").getByText("回收包装")).toBeVisible();
  await p.reload();
  await button(p, "目标与任务").click();
  await button(p, "全部任务").click();
  await p
    .locator(".task-page .taskline")
    .getByText("回收包装", { exact: true })
    .click();
  await button(p, "时间与循环").click();
  await expect(p.getByLabel("重要性")).toHaveValue("low");
  await p.getByLabel("重要性").selectOption("high");
  await save(p);
  await p.getByRole("button", { name: /^每日看板/ }).click();
  await expect(p.locator(".q0").getByText("回收包装")).toBeVisible();
  await button(p, "目标与任务").click();
  await button(p, "全部任务").click();
  await p
    .locator(".task-page .taskline")
    .getByText("回收包装", { exact: true })
    .click();
  await button(p, "时间与循环").click();
  await p.getByLabel("重要性").selectOption("");
  await save(p);
  const { board } = await (await request.get("/api/board")).json();
  expect(board.tasks[0]).not.toHaveProperty("importance");
});

async function fillBacklog(p: Page) {
  await p.goto("/#plans");
  for (const [i, title] of [
    "整理封面",
    "联系导师",
    "提交申请",
    "核对表格",
  ].entries()) {
    await button(p, "新建任务").click();
    await p.getByLabel("任务名称").fill(title);
    await button(p, "时间与循环").click();
    if (i === 0) await p.getByLabel("重要性").selectOption("low");
    if (i === 1) await p.getByLabel("重要性").selectOption("high");
    if (i === 2) await p.getByLabel("截止日期").fill(day());
    await save(p);
  }
  await button(p, "日历").click();
}

test("deadline and importance suggestions are optional, reversible and scoped to one day", async ({
  page: p,
  request,
}) => {
  await fillBacklog(p);
  await button(p, "推荐任务").click();
  const queue = p.getByRole("region", { name: "待安排任务" });
  await expect(queue.getByText("规则推荐 · 3 项")).toBeVisible();
  await expect(queue.locator(".queued-task strong")).toHaveText([
    "提交申请",
    "联系导师",
    "核对表格",
  ]);
  await expect(queue.locator(".pick-reason").first()).toHaveText("当天截止");
  const board = async () =>
    (await (await request.get("/api/board")).json()).board;
  expect((await board()).plans).toHaveLength(0);
  await p.screenshot({ path: "test-results/recommended.png", fullPage: true });
  await queue.getByRole("button", { name: /将这 3 项排入/ }).click();
  await expect(p.locator(".daylist .taskline")).toHaveCount(3);
  expect((await board()).plans.map((v: { date: string }) => v.date)).toEqual([
    day(),
    day(),
    day(),
  ]);
  await button(p, "撤销排期").click();
  await expect(queue.locator(".queued-task")).toHaveCount(4);
  expect((await board()).plans).toHaveLength(0);
});

test("AI picks support individual placement, and switching dates clears stale results", async ({
  page: p,
  request,
}) => {
  await p.route("**/api/settings", async (route) => {
    const original = await route.fetch();
    await route.fulfill({
      json: { ...(await original.json()), configured: true },
    });
  });
  await fillBacklog(p);
  const { board, version } = await (await request.get("/api/board")).json();
  let calls = 0;
  await p.route("**/api/recommend", async (route) => {
    const data = route.request().postDataJSON();
    expect(data).toEqual({ date: day(), version, ai: true, force: false });
    calls++;
    await route.fulfill({
      json: {
        date: data.date,
        version,
        source: "ai",
        openCount: 0,
        fixedMinutes: 0,
        items: [
          { id: board.tasks[1].id, reason: "对课题进度重要，适合提前沟通" },
          { id: board.tasks[2].id, reason: "今天截止，留出提交时间" },
        ],
      },
    });
  });
  await button(p, "AI 推荐").click();
  await expect(p.getByText("AI 推荐 · 2 项")).toBeVisible();
  await expect(p.locator(".pick-reason").first()).toHaveText(
    "对课题进度重要，适合提前沟通",
  );
  await p.setViewportSize({ width: 390, height: 920 });
  await p.screenshot({
    path: "test-results/recommended-mobile.png",
    fullPage: true,
  });
  await button(p, "将 联系导师 安排到 " + day()).click();
  await expect(p.locator(".daylist").getByText("联系导师")).toBeVisible();
  await expect(p.getByText("AI 推荐 · 1 项")).toBeVisible();
  await button(p, add(day(), 1)).click();
  await expect(p.locator(".pick-reason")).toHaveCount(0);
  await expect(p.locator(".queued-task")).toHaveCount(3);
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  expect(calls).toBe(1);
});

test("review displays streamed Markdown before completion, drops interrupted output and keeps the saved report", async ({
  page: p,
}) => {
  await p.route("**/api/settings", async (route) => {
    const original = await route.fetch();
    await route.fulfill({
      json: { ...(await original.json()), configured: true },
    });
  });
  await p.route("**/api/daily?*", (r) =>
    r.fulfill({
      json: {
        material: "内容",
        report: {
          key: "day:" + day(),
          body: "完整的旧版",
          extra: "",
          created: Date.now(),
        },
      },
    }),
  );
  await p.addInitScript(() => {
    const original = window.fetch;
    window.fetch = async (input, opts) => {
      if (String(input) !== "/api/reviews" || opts?.method !== "POST")
        return original(input, opts);
      if (new Headers(opts.headers).get("Accept") !== "text/event-stream")
        throw new Error("Missing SSE request");
      const bytes = new TextEncoder().encode(
        'data: {"type":"stage","label":"生成复盘"}\r\n\r\ndata: {"type":"delta","text":"**实时中文**"}\n\n',
      );
      const stream = new ReadableStream({
        start(c) {
          c.enqueue(
            new TextEncoder().encode(
              'data: {"type":"thinking","bytes":1234}\n\n',
            ),
          );
          window.addEventListener(
            "test:visible",
            () => {
              c.enqueue(bytes.slice(0, bytes.length - 11));
              c.enqueue(bytes.slice(bytes.length - 11));
            },
            { once: true },
          );
          window.addEventListener("test:close", () => c.close(), {
            once: true,
          });
        },
      });
      return new Response(stream, {
        headers: { "Content-Type": "text/event-stream; charset=UTF-8" },
      });
    };
  });
  await p.goto("/#daily");
  const panel = p.getByRole("region", { name: "每日复盘" });
  await button(p, "更新当天复盘").click();
  const thinking = panel.getByRole("progressbar", { name: "AI 处理进度" });
  await expect(thinking).toBeVisible();
  await expect(thinking).not.toHaveAttribute("value", /.*/);
  await expect(panel.locator(".review-stream")).toContainText(
    "模型正在思考 · 1,234 字节",
  );
  await expect(panel.locator(".review-stream time")).not.toHaveText("0:00");
  await p.evaluate(() => window.dispatchEvent(new Event("test:visible")));
  await expect(panel.locator(".review-stream strong")).toHaveText("实时中文");
  await p.evaluate(() => {
    window.dispatchEvent(new Event("test:close"));
  });
  await expect(panel.getByRole("alert")).toContainText("已中断");
  await expect(panel.getByText("完整的旧版")).toBeVisible();
  await expect(panel.locator(".review-stream")).toHaveCount(0);
});
test.describe("phone dashboard", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
    userAgent: "Android WebView PersonalOS-Android",
  });
  test("all four quadrants stay visible and actionable even with no tasks", async ({
    page: p,
  }) => {
    await p.goto("/");
    await expect(p.locator(".sidebar")).toHaveCount(0);
    const tiles = p.locator(".phone-tile");
    await expect(tiles).toHaveCount(4);
    for (const [width, height] of [
      [390, 844],
      [360, 740],
      [320, 568],
      [412, 840],
    ]) {
      await p.setViewportSize({ width, height });
      await expect(p.getByRole("heading", { name: "今日任务" })).toBeVisible();
      const positions = await tiles.evaluateAll((nodes) =>
        nodes.map((n) => n.getBoundingClientRect().toJSON()),
      );
      const dock = (await p.locator(".phone-dock").boundingBox())!;
      expect(positions[0].top).toBe(positions[1].top);
      expect(positions[2].top).toBe(positions[3].top);
      expect(positions[0].right).toBeLessThan(positions[1].left);
      expect(positions[1].bottom).toBeLessThan(positions[2].top);
      expect(positions[3].bottom).toBeLessThanOrEqual(dock.y);
      for (const [i, name] of quadrant.entries()) {
        await expect(
          tiles.nth(i).getByRole("button", { name: "添加" + name + "任务" }),
        ).toBeInViewport({ ratio: 0.98 });
        await expect(tiles.nth(i)).toContainText("添加任务");
      }
      expect(
        await p.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      if (width === 390 || width === 320)
        await p.screenshot({
          path: "test-results/phone-empty-" + width + ".png",
        });
    }
    await button(p, "更多").tap();
    const menu = p.getByRole("dialog", { name: "更多" });
    await expect(menu).toBeVisible();
    const settings = (await button(p, "设置").boundingBox())!;
    const logout = (await button(p, "退出登录").boundingBox())!;
    expect(settings.x + settings.width + 12).toBeLessThanOrEqual(logout.x);
    await menu.getByRole("button", { name: "复盘草稿", exact: true }).tap();
    await expect(button(p, "上传草稿")).toBeVisible();
    await expect(p.getByText("这一天还没有草稿")).toBeVisible();
    await button(p, "更多").tap();
    await button(p, "设置").tap();
    await expect(p.getByLabel("已登录的手机")).toBeVisible();
    await button(p, "快速新建").tap();
    await expect(p.getByRole("dialog", { name: "快速新建" })).toBeVisible();
    await p.screenshot({
      path: "test-results/phone-add.png",
      animations: "disabled",
    });
    await button(p, "待安排任务").tap();
    await p
      .getByRole("textbox", { name: "任务名称", exact: true })
      .fill("先放入待安排");
    await save(p);
    await p.getByRole("navigation").getByRole("button", { name: "今天" }).tap();
    await expect(p.locator(".tile-empty")).toHaveCount(4);
  });
  test("adding in a quadrant, completion, manual moves, overflow and date changes persist", async ({
    page: p,
  }) => {
    await p.goto("/");
    const task = async (index: number, title: string) => {
      await button(p, "添加" + quadrant[index] + "任务").tap();
      await p.getByLabel("任务名称").fill(title);
      await save(p);
    };
    const tiles = p.locator(".phone-tile");
    const titles = [
      "校对明天汇报的数字",
      "精读论文并标出公式",
      "预约打印",
      "挑选周末照片",
    ];
    for (const [i, title] of titles.entries()) {
      await task(i, title);
      await expect(tiles).toHaveCount(4);
      await expect(tiles.nth(i)).toContainText(title);
    }
    await task(1, "整理下周的会议纪要");
    await task(
      1,
      "这是一段很长的安排，检查小屏手机里的文字换行和操作区域是否会重叠",
    );
    await p.getByRole("checkbox", { name: "完成 " + titles[0] }).tap();
    await expect(p.getByLabel("已完成 1 / 6")).toBeVisible();
    await expect(
      p.getByRole("status").filter({ hasText: "已保存" }),
    ).not.toBeVisible();
    await p.screenshot({ path: "test-results/phone-tasks.png" });
    await button(p, "隐藏已完成").tap();
    await expect(tiles.nth(0)).toContainText("已完成 1 项");
    await button(p, "显示全部").tap();
    await tiles
      .nth(1)
      .getByRole("button", { name: /另 1 项/ })
      .tap();
    await expect(p.getByRole("dialog").locator(".phone-task")).toHaveCount(3);
    await p
      .getByRole("dialog")
      .getByRole("button", { name: /调整 这是一段/ })
      .tap();
    await p.getByLabel("调整象限").selectOption("3");
    await save(p);
    await p.reload();
    await expect(tiles.nth(3)).toContainText("这是一段很长的安排");
    await expect(p.getByLabel("已完成 1 / 6")).toBeVisible();
    await p
      .locator(".phone-date")
      .getByLabel("选择日期", { exact: true })
      .fill(add(day(), 1));
    await expect(p.locator(".tile-empty")).toHaveCount(4);
    await button(p, "回今天").tap();
    await expect(tiles.nth(0)).toContainText(titles[0]);
    await p.setViewportSize({ width: 320, height: 568 });
    expect(
      await p.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await p.screenshot({ path: "test-results/phone-tiny.png" });
    await p.setViewportSize({ width: 844, height: 390 });
    await expect(p.locator(".phone-tile")).toHaveCount(4);
    await expect(p.locator(".sidebar")).toHaveCount(0);
  });
});
test("idea previews align and open the complete text across pages", async ({
  page: p,
  request,
}) => {
  const { account, version } = await (await request.get("/api/board")).json();
  const ideas = Array.from({ length: 13 }, (_, i) => ({
    id: "idea" + i,
    created: Date.now() - i,
    body: i ? "第" + i + "张卡" : "长文".repeat(300) + "结尾标记",
  }));
  expect(
    (
      await request.put("/api/board", {
        headers: { Origin: "http://127.0.0.1:8065", "X-Personal-OS": account },
        data: { version, board: { ...empty, ideas } },
      })
    ).ok(),
  ).toBe(true);
  await p.goto("/#ideas");
  const cards = p.locator(".idea-cards article");
  await expect(cards).toHaveCount(12);
  expect(
    new Set(
      await cards.evaluateAll((nodes) => nodes.map((el) => el.clientHeight)),
    ).size,
  ).toBe(1);
  await p.locator(".idea-preview").first().click();
  await expect(p.getByRole("dialog")).toContainText("结尾标记");
  await p.keyboard.press("Escape");
  await button(p, "下一页").click();
  await expect(cards).toHaveCount(1);
});
test("SOP templates keep rich notes, draft choices and separate micro tasks", async ({
  page: p,
  request,
}) => {
  await p.goto("/#plans");
  await button(p, "新建任务组").click();
  await p.getByLabel("任务组名称").fill("研究");
  await p.getByLabel("任务组备注", { exact: true }).fill("**资料说明**");
  await save(p);
  await button(p, "SOP").click();
  await button(p, "新建 SOP").click();
  await p.getByLabel("SOP 名称").fill("读文献");
  await p.getByLabel("SOP 内容", { exact: true }).fill("**读方法**");
  await p.getByLabel("微任务 1", { exact: true }).fill("摘录");
  await p.getByLabel("勾选微任务 摘录").check();
  await button(p, "添加微任务").click();
  await p.getByLabel("微任务 2", { exact: true }).fill("评述");
  await save(p);
  await button(p, "新建任务").click();
  await p.getByLabel("任务名称").fill("临时想法");
  await p.locator(".sop-choice summary").click();
  await button(p, "读文献").click();
  await expect(p.getByLabel("勾选微任务 摘录")).not.toBeChecked();
  await p.getByLabel("微任务 2", { exact: true }).fill("写摘要");
  await p.locator(".sop-choice summary").click();
  await button(p, "从头写").click();
  await expect(p.getByLabel("任务名称")).toHaveValue("临时想法");
  await p.locator(".sop-choice summary").click();
  await button(p, "读文献").click();
  await p.getByLabel("勾选微任务 写摘要").check();
  await save(p);
  await p.reload();
  await button(p, "全部任务组").click();
  await button(p, "研究").click();
  await expect(p.locator(".group-note strong")).toHaveText("资料说明");
  await expect(p.locator(".task-page")).toContainText("微任务 1/2");
  const { board } = await (await request.get("/api/board")).json();
  expect(board.tasks[0].checklist).toEqual([
    { title: "摘录", done: false },
    { title: "写摘要", done: true },
  ]);
  expect(board.tasks[0].note).not.toContain("写摘要");
  expect(board.tasks[0].note).toContain("**读方法**");
  expect(board.sops[0].body).toContain("- [x] 摘录");
  expect(board.sops[0].body).toContain("评述");
  await button(p, "SOP").click();
  await button(p, "编辑 SOP 读文献").click();
  await button(p, "删除").click();
  await button(p, "确认删除").click();
  await expect(p.locator(".sop-entry")).toHaveCount(0);
});
test("daily micro tasks reset without losing history or changing SOP copies", async ({
  page: p,
  request,
}) => {
  const yesterday = add(day(), -1);
  const { account, version } = await (await request.get("/api/board")).json();
  const board = {
    ...empty,
    groups: [{ id: "g", title: "复习", goal: null }],
    tasks: [
      {
        id: "r",
        title: "练习微积分",
        group: "g",
        done: false,
        edited: yesterday,
        repeat: { since: yesterday, time: "", check: true },
        note: "**每日**\n- [x] 求导\n- [ ] 订正",
      },
    ],
  };
  expect(
    (
      await request.put("/api/board", {
        headers: { Origin: "http://127.0.0.1:8065", "X-Personal-OS": account },
        data: { version, board },
      })
    ).ok(),
  ).toBe(true);
  await p.goto("/#plans");
  await button(p, "全部任务").click();
  const row = p.locator(".task-page .linebody");
  await expect(row).toContainText("微任务 0/2");
  await row.click();
  await expect(p.getByLabel("勾选微任务 求导")).not.toBeChecked();
  await p.getByLabel("微任务 2", { exact: true }).fill("重做");
  await p.getByLabel("勾选微任务 重做").check();
  await save(p);
  await expect(row).toContainText("微任务 1/2");
  await row.click();
  await button(p, "历史记录").click();
  await p.getByLabel("微任务记录日期").fill(yesterday);
  await expect(p.locator(".micro-history")).toContainText("☑ 求导");
  await expect(p.locator(".micro-history")).toContainText("☐ 订正");
  await button(p, "提取为 SOP").click();
  await expect(p.getByLabel("提取的 SOP 内容", { exact: true })).toHaveValue(
    "**每日**\n- [ ] 求导\n- [ ] 重做",
  );
  await button(p, "保存到 SOP 库").click();
  await expect(button(p, "提取为 SOP")).toBeVisible();
  await button(p, "关闭").click();
  const current = await (await request.get("/api/board")).json();
  expect(current.board.sops[0].title).toBe("练习微积分");
  expect(current.board.tasks[0].microDays[day()].done).toEqual([1]);
  const material = async (d: string) =>
    (await (await request.get("/api/daily?date=" + d)).json()).material;
  expect(await material(yesterday)).toContain("- [x] 求导\n- [ ] 订正");
  expect(await material(day())).toContain("- [ ] 求导\n- [x] 重做");
  expect(await material(add(day(), 1))).toContain("已勾选 0/2");
  await p.goto("/#daily");
  await p
    .locator(".quadrants")
    .getByText("练习微积分", { exact: true })
    .click();
  await p.route("**/api/board", async (route) => {
    if (route.request().method() === "PUT")
      await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  const check = p.getByRole("dialog").getByLabel("求导", { exact: true });
  await check.check();
  await expect(check).toBeChecked();
  await expect(check).toBeEnabled();
  await expect(check).toBeChecked();
  await expect.poll(() => material(day())).toContain("已勾选 2/2");
  expect(await material(yesterday)).toContain("已勾选 1/2");
});
test("task editor separates steps and notes and keeps actions in view", async ({
  page: p,
  request,
}) => {
  await p.goto("/#plans");
  await button(p, "新建任务").click();
  await p.getByLabel("任务名称").fill("阅读两本《无机化学》结构化学部分");
  await p.getByLabel("任务组名称").fill("复习化学原理与结构基础");
  await p.getByLabel("微任务 1", { exact: true }).fill("整理概念");
  await p.getByLabel("微任务 1", { exact: true }).press("Enter");
  await p.getByLabel("微任务 2", { exact: true }).fill("阅读章节");
  await p.getByLabel("勾选微任务 整理概念").check();
  await button(p, "排序微任务 2").dragTo(button(p, "排序微任务 1"));
  await expect(p.getByLabel("微任务 1", { exact: true })).toHaveValue(
    "阅读章节",
  );
  await button(p, "排序微任务 1").press("ArrowDown");
  await expect(p.getByLabel("微任务 1", { exact: true })).toHaveValue(
    "整理概念",
  );
  await button(p, "排序微任务 2").press("ArrowUp");
  await expect(p.getByLabel("微任务 1", { exact: true })).toHaveValue(
    "阅读章节",
  );
  await p.getByLabel("任务备注", { exact: true }).fill("**参考书** · 第 3 章");
  await button(p, "时间与循环").click();
  await p.getByLabel("每日循环").check();
  await button(p, "任务内容").click();
  await expect(p.getByLabel("勾选微任务 整理概念")).toBeChecked();
  await save(p);
  await button(p, "全部任务").click();
  await p.locator(".task-page .linebody").click();
  await expect(p.getByLabel("任务备注", { exact: true })).toHaveValue(
    "**参考书** · 第 3 章",
  );
  await expect(p.getByLabel("微任务 2", { exact: true })).toHaveValue(
    "整理概念",
  );
  const dialog = p.getByRole("dialog");
  await dialog.screenshot({ path: "test-results/editor-wide.png" });
  await p.setViewportSize({ width: 375, height: 720 });
  await dialog.screenshot({ path: "test-results/editor-phone.png" });
  await expect(button(p, "保存")).toBeInViewport();
  await expect(dialog).toHaveCSS("width", "375px");
  for (let i = 0; i < 10; i++) await button(p, "添加微任务").click();
  await expect(button(p, "保存")).toBeInViewport();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await save(p);
  const { board } = await (await request.get("/api/board")).json();
  expect(board.tasks[0].checklist).toHaveLength(2);
  expect(board.tasks[0].microDays[day()].done).toEqual([1]);
});
test("personal reflections save without AI, insert sections and stay scoped to each period", async ({
  page: p,
  request,
}) => {
  await p.goto("/#daily");
  const editor = p.getByLabel("我的复盘正文", { exact: true });
  await expect(editor).toBeVisible();
  await p.waitForLoadState("networkidle");
  await editor.fill("开头");
  await editor.press("End");
  await button(p, "复盘").click();
  await expect(editor).toBeFocused();
  await p.keyboard.insertText("阅读总结");
  await editor.press("Control+End");
  await p.keyboard.insertText("完成精读");
  await button(p, "复盘").click();
  await p.keyboard.insertText("明日计划");
  const text = await editor.inputValue();
  expect(text).toContain("开头\n# 阅读总结\n\n完成精读\n# 明日计划");
  await button(p, "保存复盘").click();
  await expect(p.locator(".personal-review [role=status]")).toHaveText(
    "已保存",
  );
  await p.reload();
  await expect(editor).toHaveValue(text);
  await button(p, "预览我的复盘正文").click();
  await expect(p.locator(".personal-review h1")).toHaveCount(2);
  await p.goto("/#reviews");
  await p.waitForLoadState("networkidle");
  const week = "本周回顾 " + Date.now();
  await editor.fill(week);
  await button(p, "保存复盘").click();
  await expect(p.locator(".personal-review [role=status]")).toHaveText(
    "已保存",
  );
  await p.reload();
  await expect(editor).toHaveValue(week);
  await button(p, "每日复盘").click();
  await expect(editor).toHaveValue(text);
  const entry = (await (await request.get("/api/daily?date=" + day())).json())
    .report;
  expect(entry.extra).toBe(text);
  expect(entry.body).toBe("");
});
