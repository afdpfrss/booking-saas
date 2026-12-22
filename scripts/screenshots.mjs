// スクリーンショットを docs/images/ に保存する(Playwright + システムの Google Chrome)
// 使い方: BASE=https://booking-saas.suno12.workers.dev node scripts/screenshots.mjs
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const require = createRequire(process.env.PLAYWRIGHT_DIR ?? process.cwd() + '/');
const { chromium } = require('playwright');
const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';
const OUT = new URL('../docs/images/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const desktop = { viewport: { width: 1100, height: 800 } };
const mobile = { viewport: { width: 390, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

async function customerFlow(page, { submit }) {
  await page.goto(`${BASE}/s/hinata-hair`);
  await page.getByRole('button', { name: /^カット\s/ }).first().click();
  // 来月の営業日を選ぶ(デモの初期データの予約が少ない日)
  await page.getByRole('button', { name: '次の月' }).click();
  await page.locator('.cal-day:not([disabled])').nth(2).click();
  await page.waitForSelector('.slot:not([disabled])');
  await page.locator('.slot:not([disabled])').nth(3).click();
  await page.getByLabel('お名前').fill('見本 花子');
  await page.getByLabel(/電話番号/).fill('090-0000-0000');
  await page.waitForTimeout(300);
  return submit;
}

// お客様側(PC)
{
  const ctx = await browser.newContext(desktop);
  const page = await ctx.newPage();
  await page.goto(BASE);
  await page.waitForSelector('.shop-card');
  await page.screenshot({ path: `${OUT}customer-home-pc.png`, fullPage: true });
  await customerFlow(page, {});
  await page.screenshot({ path: `${OUT}customer-booking-pc.png`, fullPage: true });
  await page.getByRole('button', { name: '予約する' }).click();
  await page.waitForSelector('[data-testid=code]');
  await page.screenshot({ path: `${OUT}customer-done-pc.png`, fullPage: true });
  await ctx.close();
}
// お客様側(スマホ)
{
  const ctx = await browser.newContext(mobile);
  const page = await ctx.newPage();
  await customerFlow(page, {});
  await page.screenshot({ path: `${OUT}customer-booking-mobile.png`, fullPage: true });
  await ctx.close();
}
// 管理画面(PC)
async function login(page) {
  await page.goto(`${BASE}/admin/login`);
  await page.getByRole('button', { name: '入力する' }).first().click();
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.waitForSelector('.admin-head');
}
{
  const ctx = await browser.newContext(desktop);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/admin/login`);
  await page.screenshot({ path: `${OUT}admin-login-pc.png`, fullPage: true });
  await login(page);
  await page.waitForSelector('.booking-row, .card .muted');
  await page.screenshot({ path: `${OUT}admin-day-pc.png`, fullPage: true });
  await page.getByRole('button', { name: '週', exact: true }).click();
  await page.waitForSelector('.week');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}admin-week-pc.png`, fullPage: true });
  await page.getByRole('tab', { name: '売上' }).click();
  await page.waitForSelector('svg.chart');
  await page.screenshot({ path: `${OUT}admin-sales-pc.png`, fullPage: true });
  await page.getByRole('tab', { name: '設定' }).click();
  await page.waitForSelector('.hours-row');
  await page.screenshot({ path: `${OUT}admin-settings-pc.png`, fullPage: true });
  await ctx.close();
}
// 管理画面(スマホ)
{
  const ctx = await browser.newContext(mobile);
  const page = await ctx.newPage();
  await login(page);
  await page.waitForSelector('.booking-row, .card .muted');
  await page.screenshot({ path: `${OUT}admin-day-mobile.png`, fullPage: true });
  await page.getByRole('tab', { name: '売上' }).click();
  await page.waitForSelector('svg.chart');
  await page.screenshot({ path: `${OUT}admin-sales-mobile.png`, fullPage: true });
  await ctx.close();
}
await browser.close();
console.log('done');
