/**
 * 原型截图：用 Edge 打开 docs/prototype/task-checklist.html，截暗/亮两套图。
 * 仅本地验证视觉用，不属于应用产物。
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const OUT = join(ROOT, 'temp-screenshots');
mkdirSync(OUT, { recursive: true });

const file = pathToFileURL(join(ROOT, 'docs', 'prototype', 'task-checklist.html')).href;
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const browser = await chromium.launch({ executablePath: edge, headless: true });
const page = await browser.newPage({ viewport: { width: 1180, height: 780 }, deviceScaleFactor: 1.5 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto(file);
await page.waitForTimeout(700);
await page.evaluate(() => localStorage.removeItem('dgut-checklist-proto-v1'));
await page.reload();
await page.waitForTimeout(600);
await page.screenshot({ path: join(OUT, 'proto-dark-1180.png') });

await page.evaluate(() => document.querySelector('#themeBtn').click());
await page.waitForTimeout(350);
await page.screenshot({ path: join(OUT, 'proto-light-1180.png') });

await page.evaluate(() => document.querySelector('#themeBtn').click());
await page.waitForTimeout(200);
await page.setViewportSize({ width: 760, height: 900 });
await page.waitForTimeout(300);
await page.screenshot({ path: join(OUT, 'proto-narrow-760.png') });

// 交互抽查
await page.setViewportSize({ width: 1180, height: 780 });
await page.waitForTimeout(200);
await page.locator('[data-act="subtoggle"][aria-expanded="false"]').first().click();
await page.waitForTimeout(250);
const firstCheck = page.locator('.task .check').first();
await firstCheck.click();
await page.waitForTimeout(500);
await page.locator('[data-act="subadd"]').first().click();
await page.waitForTimeout(250);
await page.keyboard.type('截图验证子任务');
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
await page.screenshot({ path: join(OUT, 'proto-interact.png') });

const stats = await page.evaluate(() => ({
  tasks: document.querySelectorAll('.task').length,
  groups: [...document.querySelectorAll('.group-head .g-label')].map((n) => n.textContent.trim()),
  ring: document.querySelector('#ringPct')?.textContent,
  toast: document.querySelector('#toast')?.hidden,
  subtasks: document.querySelectorAll('.subtask').length,
}));
console.log('stats', JSON.stringify(stats));
console.log('errors', JSON.stringify(errors));
await browser.close();
