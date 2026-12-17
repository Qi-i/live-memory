import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

// Run Vite with development credentials disabled; this uses local fixtures only.
const target = new URL(process.env.TICKET_WATCH_BROWSER_URL || "http://127.0.0.1:5199/live-memory/?view=ticket-watch");
assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
const browser = await chromium.launch({ headless: true,
  ...(process.env.V3_BROWSER_EXECUTABLE ? { executablePath: process.env.V3_BROWSER_EXECUTABLE } : {}),
});
try {
  const width = Number(process.env.TICKET_WATCH_BROWSER_WIDTH || 390);
  const context = await browser.newContext({ viewport: { width, height: 820 }, timezoneId: "America/Los_Angeles" });
  await context.route(/.*/, route => {
    const url = new URL(route.request().url());
    return url.origin === target.origin ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  await page.goto(target.href);
  await page.getByRole("button", { name: "使用本机档案" }).click();
  await page.getByRole("heading", { name: "演出待抢票" }).waitFor();
  await page.getByRole("button", { name: "新增待抢票" }).click();
  await page.getByLabel("演出名称").fill("合成演出");
  await page.getByLabel("艺人").fill("测试艺人");
  await page.getByLabel("城市").fill("北京");
  await page.getByLabel("状态", { exact: true }).selectOption("announced");
  await page.getByLabel("售票平台").selectOption("票星球");
  await page.getByLabel("代抢备注").fill("测试机密备注");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("heading", { name: "合成演出" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "导出日历提醒" }).count(), 0);
  await page.getByRole("button", { name: "复制公告跟踪任务" }).click();
  await page.getByRole("status").waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "合成演出" }).waitFor();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  const concurrent = await context.newPage();
  await concurrent.goto(target.href);
  await concurrent.getByRole("button", { name: "编辑", exact: true }).click();
  await concurrent.getByLabel("城市").fill("重庆");
  await concurrent.getByRole("button", { name: "保存", exact: true }).click();
  await concurrent.getByText("测试艺人 · 重庆 · 票星球").waitFor();
  await concurrent.close();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: /另一标签页已更改/ }).waitFor();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await page.getByLabel("状态", { exact: true }).selectOption("scheduled");
  await page.getByLabel("开票时间").fill("2038-06-04T10:00");
  await page.getByLabel("自定义提前分钟数").fill("55");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "导出日历提醒" }).click()]);
  const calendar = await readFile(await download.path(), "utf8");
  assert.match(calendar, /DTSTART:20380604T020000Z/);
  assert.match(calendar, /TRIGGER:-PT55M/);
  assert.doesNotMatch(calendar, /测试机密备注/);
  await page.getByRole("button", { name: "删除", exact: true }).click();
  await page.getByRole("button", { name: "确认删除" }).click();
  await page.getByText("还没有待抢票记录。").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.getByRole("link", { name: /返回现场记/ }).click();
  const nav = page.getByRole("link", { name: "待抢票", exact: true });
  await nav.waitFor();
  assert.equal(new URL(await nav.getAttribute("href")).searchParams.get("view"), "ticket-watch");
  const linkBounds = await nav.boundingBox();
  assert.ok(linkBounds && linkBounds.x >= 0 && linkBounds.x + linkBounds.width <= width);
  await nav.click();
  await page.getByRole("heading", { name: "演出待抢票" }).waitFor();
  console.log("ticket watch browser: route, scope gate, save, persist, edit, ICS, confirm delete, mobile layout and nav passed");
} finally {
  await browser.close();
}
