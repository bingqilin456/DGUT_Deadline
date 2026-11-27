/**
 * 任务清单端到端验证（隔离用户数据，不污染真实数据，不发任何网络请求）。
 *
 * 验证的是「用户真点得动、状态真存得住、红线真守得住」：
 *  1. 第三个 Tab 存在，能进入任务清单；
 *  2. 快速添加 → 立刻出现在「今天」，且**只有日期、时刻为 null**（不补 23:59）；
 *  3. 勾选完成 → 沉到「已完成」，重开页面仍在（落盘到主进程 store，不是内存态）；
 *  4. 编辑 / 删除 / 撤销都有正确反馈；
 *  5. 子任务可展开、可勾选；
 *  6. 「来自平台」候选可加入，且**已提交的作业不出现**；
 *  7. 加入平台任务后，**平台作业的提交状态不变**（红线 1/3 的可见化）；
 *  8. 1180 / 900 / 590 三个宽度无横向溢出、无控件越界。
 *
 * 前置：npm run build
 * 用法：node scripts/checklist-e2e.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = process.cwd();
const userData = mkdtempSync(join(tmpdir(), 'dgut-checklist-e2e-'));
const shotDir = join(ROOT, 'temp-screenshots');
mkdirSync(shotDir, { recursive: true });

const now = new Date();
const p2 = (n) => String(n).padStart(2, '0');
/** 转成 +08:00 ISO（与生产代码一致）。 */
const toLocal = (d) => {
  const sh = new Date(d.getTime() + 8 * 3600 * 1000);
  return `${sh.getUTCFullYear()}-${p2(sh.getUTCMonth() + 1)}-${p2(sh.getUTCDate())}T${p2(sh.getUTCHours())}:${p2(sh.getUTCMinutes())}:00+08:00`;
};
const plus = (h) => new Date(now.getTime() + h * 3600 * 1000);
/** 上海日历日键。 */
const dateKey = (d) => toLocal(d).slice(0, 10);
const iso = () => now.toISOString();

const mkWaiver = (id, title, dueAt, status, precision = 'datetime') => ({
  kind: 'homework',
  source: 'hw',
  sourceAssignmentId: id,
  id: `hw:${id}`,
  courseId: null,
  courseName: '端到端测试课程',
  title,
  detailUrl: 'https://hw.dgut.edu.cn/student/homeworkPlan',
  dueAt,
  duePrecision: precision,
  submissionStatus: status,
  statusEvidence: 'checklist-e2e',
  firstSeenAt: iso(),
  lastSeenAt: iso(),
  lastSyncAt: iso(),
  sourceUpdatedAt: null,
});

const store = {
  schemaVersion: 4,
  settings: {
    thresholds: [{ hours: 24, enabled: true, urgent: false }],
    examThresholds: [{ anchor: 'start', offsetMinutes: 60, enabled: true, urgent: true }],
    examSyncEnabled: false,
    syncIntervalMinutes: 0,
    quietHours: { enabled: false, start: '23:00', end: '07:00' },
    launchAtLogin: false,
    minimizeToTrayOnClose: true,
    notifyUnknownStatus: false,
    theme: 'dark',
    lastSyncAt: iso(),
    endedExamRetentionHours: 24,
    showDemoData: false,
  },
  assignments: {
    ulearning: [],
    hw: [
      // 未提交：应出现在「来自平台」候选里
      mkWaiver('9101', '【E2E】未提交的平台作业', toLocal(plus(50)), 'not_submitted'),
      // 已提交：不应出现在候选里（已经结束的事不该再当待办）
      mkWaiver('9102', '【E2E】已提交的平台作业', toLocal(plus(30)), 'submitted'),
      // 只有日期：加入清单后时刻必须是 null
      mkWaiver('9103', '【E2E】只有日期的平台作业', toLocal(plus(72)), 'not_submitted', 'date'),
    ],
  },
  exams: { ulearning: [], hw: [] },
  lastSuccess: { hw: iso() },
  lastSuccessByKind: { hw: { homework: iso() } },
  sessions: {
    hw: {
      source: 'hw',
      state: 'connected',
      message: 'ok（e2e 夹具）',
      lastSuccessAt: iso(),
      lastAttemptAt: iso(),
      requiresUserAction: false,
    },
  },
  reminders: [],
  overrides: {},
  tasks: [],
};
const storeFile = join(userData, 'dgut-deadline.json');
writeFileSync(storeFile, JSON.stringify(store, null, 2), 'utf8');

const electron = (await import('electron')).default;
const childEnv = { ...process.env, NODE_OPTIONS: '' };
delete childEnv['ELECTRON_RUN_AS_NODE'];

const { spawn } = await import('node:child_process');
const PORT = 9371;
const child = spawn(electron, ['.', `--user-data-dir=${userData}`, `--remote-debugging-port=${PORT}`], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: childEnv,
});
let stderr = '';
child.stderr.on('data', (d) => (stderr += d.toString()));
await new Promise((r) => setTimeout(r, 9000));

const { chromium } = await import('playwright-core');
const checks = [];
const errors = [];
let browser;
const result = { verdict: 'FAIL', checks, steps: [] };

try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const ctx = browser.contexts()[0];
  const page = ctx.pages().find((p) => p.url().includes('index.html')) ?? ctx.pages()[0];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForTimeout(2500);

  const snap = () => page.evaluate(() => window.dgut.getSnapshot());
  const tasksFromStore = () => {
    const raw = JSON.parse(readFileSync(storeFile, 'utf8'));
    return raw.tasks ?? [];
  };

  // ── 1. 进入任务清单 ─────────────────────────────────────
  await page.getByRole('button', { name: '任务清单', exact: true }).click();
  await page.locator('.checklist-page').waitFor({ timeout: 5000 });
  checks.push('任务清单 Tab 可进入');

  // 空状态：必须明确说"清单还是空的"，而不是空白一片
  await page.getByText('清单还是空的', { exact: false }).waitFor();
  checks.push('空状态有明确文案');

  // ── 2. 快速添加：只有日期，不补 23:59 ───────────────────
  const quick = page.getByRole('textbox', { name: '快速添加任务' });
  await quick.fill('E2E 快速添加的任务');
  await quick.press('Enter');
  await page.waitForTimeout(500);

  const todayKey = dateKey(now);
  let stored = tasksFromStore();
  const quickTask = stored.find((t) => t.title === 'E2E 快速添加的任务');
  assert.ok(quickTask, '快速添加的任务应已落盘');
  assert.equal(quickTask.dueDate, todayKey, '快速添加应落在今天');
  assert.equal(quickTask.dueTime, null, '【红线】快速添加不得补时刻（23:59 / 00:00 都不行）');
  assert.equal(quickTask.done, false);
  checks.push('快速添加落盘：今天 + 时刻为 null（未补 23:59）');

  const row = page.locator('.task', { hasText: 'E2E 快速添加的任务' });
  await row.waitFor();
  assert.match(await row.innerText(), /今天内完成/);
  assert.match(await row.innerText(), /仅日期/);
  checks.push('只有日期的任务显示「今天内完成」+「仅日期」');

  // ── 3. 勾选完成 → 沉到已完成 → 刷新仍在 ────────────────
  await row.getByRole('checkbox').click();
  await page.waitForTimeout(700); // 等 360ms 完成动画
  stored = tasksFromStore();
  assert.equal(stored.find((t) => t.title === 'E2E 快速添加的任务')?.done, true, '完成状态应已落盘');

  await page.reload();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: '任务清单', exact: true }).click();
  await page.waitForTimeout(500);
  const doneHead = page.locator('.done-head');
  await doneHead.waitFor();
  await doneHead.click(); // 展开已完成
  await page.waitForTimeout(400);
  const doneRow = page.locator('.task', { hasText: 'E2E 快速添加的任务' });
  await doneRow.waitFor();
  assert.match(await doneRow.innerText(), /已完成/);
  checks.push('勾选完成 → 重开页面仍在「已完成」（真落盘）');

  // 取消完成 → 回到未完成
  await doneRow.getByRole('checkbox').click();
  await page.waitForTimeout(500);
  assert.equal(tasksFromStore().find((t) => t.title === 'E2E 快速添加的任务')?.done, false);
  checks.push('取消完成可恢复');

  // ── 4. 子任务：从 0 个子任务开始加第一条，再勾选 ──────────
  await page.getByRole('button', { name: '新建任务', exact: true }).click();
  await page.getByLabel('任务内容').fill('E2E 带子任务的任务');
  await page.getByLabel('截止日期（可选）').fill(todayKey);
  await page.getByLabel('截止时间（可选）').fill('18:00');
  await page.getByRole('button', { name: '添加', exact: true }).click();
  await page.waitForTimeout(600);

  stored = tasksFromStore();
  const withTime = stored.find((t) => t.title === 'E2E 带子任务的任务');
  assert.ok(withTime, '对话框建的任务应落盘');
  assert.equal(withTime.dueTime, '18:00', '显式填了时刻就该保留');
  assert.equal(withTime.subtasks.length, 0, '新建任务默认没有子任务');
  checks.push('对话框新建：日期 + 时刻都正确落盘，子任务为空');

  // 关键回归：0 个子任务的行必须能加第一个子任务（原型阶段漏了这个入口）
  const subRow = page.locator('.task', { hasText: 'E2E 带子任务的任务' });
  await subRow.hover();
  await subRow.getByRole('button', { name: '为此任务添加子任务' }).click();
  await page.waitForTimeout(300);
  await page.locator('.sub-add-input').fill('第一个子任务');
  await page.locator('.sub-add-input').press('Enter');
  await page.waitForTimeout(600);
  let subStored = tasksFromStore().find((t) => t.title === 'E2E 带子任务的任务');
  assert.equal(subStored.subtasks.length, 1, '第一个子任务应已落盘');
  assert.equal(subStored.subtasks[0].title, '第一个子任务');
  checks.push('0 子任务的行可以加第一个子任务（补上原型缺口）');

  // 输入框在回车后保持打开（便于连续加），直接再写一条
  await page.locator('.sub-add-input').fill('第二个子任务');
  await page.locator('.sub-add-input').press('Enter');
  await page.waitForTimeout(600);

  await subRow.locator('.sub-check').first().click();
  await page.waitForTimeout(500);
  subStored = tasksFromStore().find((t) => t.title === 'E2E 带子任务的任务');
  assert.equal(subStored.subtasks.length, 2);
  assert.equal(subStored.subtasks[0].done, true, '子任务勾选应落盘');
  assert.match(await subRow.innerText(), /子任务 1\/2/);
  checks.push('子任务可勾选，行内计数正确（1/2）');

  // 收起后子任务区不显示，但数据还在
  await subRow.locator('.sub-toggle').click();
  await page.waitForTimeout(300);
  assert.equal(await subRow.locator('.subtasks').count(), 0, '收起后不渲染子任务区');
  assert.equal(tasksFromStore().find((t) => t.title === 'E2E 带子任务的任务').subtasks.length, 2);
  checks.push('子任务可收起，数据不丢');

  // ── 5. 编辑与删除 + 撤销 ───────────────────────────────
  await subRow.hover();
  await subRow.getByRole('button', { name: '编辑任务' }).click();
  await page.getByLabel('任务内容').fill('E2E 改过标题的任务');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.waitForTimeout(600);
  assert.ok(
    tasksFromStore().some((t) => t.title === 'E2E 改过标题的任务'),
    '编辑后的标题应落盘',
  );
  checks.push('编辑任务生效');

  const editedRow = page.locator('.task', { hasText: 'E2E 改过标题的任务' });
  await editedRow.hover();
  await editedRow.getByRole('button', { name: '删除任务' }).click();
  await page.waitForTimeout(500);
  assert.ok(
    !tasksFromStore().some((t) => t.title === 'E2E 改过标题的任务'),
    '删除后应从存储里消失',
  );
  // 撤销
  await page.locator('.app-toast-action').click();
  await page.waitForTimeout(600);
  assert.ok(
    tasksFromStore().some((t) => t.title === 'E2E 改过标题的任务'),
    '撤销后应恢复',
  );
  checks.push('删除 + 撤销生效');

  // ── 6. 来自平台：已提交的不出现 ────────────────────────
  const importTexts = await page.locator('.imp-title').allInnerTexts();
  assert.ok(
    importTexts.some((t) => t.includes('未提交的平台作业')),
    '未提交的平台作业应出现在候选里',
  );
  assert.ok(
    !importTexts.some((t) => t.includes('已提交的平台作业')),
    '【关键】已提交的作业不应出现在候选里',
  );
  checks.push('「来自平台」候选排除已提交条目');

  // 加入「只有日期」的平台作业：时刻必须仍是 null
  const dateOnlyImp = page.locator('.imp', { hasText: '只有日期的平台作业' });
  await dateOnlyImp.getByRole('button', { name: /加入/ }).click();
  await page.waitForTimeout(700);
  const joined = tasksFromStore().find((t) => t.title.includes('只有日期的平台作业'));
  assert.ok(joined, '平台任务应已加入清单');
  assert.equal(joined.source, 'hw', '来源应标为作业平台');
  assert.ok(joined.linkedItemId?.startsWith('hw:'), '应记录来源条目 id');
  assert.equal(joined.dueTime, null, '【红线】平台只给日期时，加入清单也不得补时刻');
  checks.push('加入平台任务：来源标记正确，且时刻保持 null');

  // ── 7. 【红线】平台提交状态不因本地完成而改变 ──────────
  const joinedRow = page.locator('.task', { hasText: '只有日期的平台作业' });
  await joinedRow.getByRole('checkbox').click();
  await page.waitForTimeout(700);
  const afterSnap = await snap();
  const platformHw = afterSnap.assignments.find((a) => a.id === 'hw:9103');
  assert.ok(platformHw, '平台作业还在');
  assert.equal(
    platformHw.submissionStatus,
    'not_submitted',
    '【红线 1/3】本地勾选完成绝不能改动平台的提交状态',
  );
  checks.push('【红线】本地完成不改平台提交状态');

  // ── 7b. 任务提醒开关：默认关闭，可显式打开 ──────────────
  const settingsOf = () => JSON.parse(readFileSync(storeFile, 'utf8')).settings;

  // 老 store 是 v4 夹具，迁移后必须是「关闭」——这是本轮最关键的一条
  assert.equal(
    settingsOf().taskReminderEnabled,
    false,
    '【关键】任务提醒必须默认关闭，迁移绝不能补成 true',
  );
  checks.push('【关键】任务提醒默认关闭（v4 → v5 迁移后仍是 false）');

  // 进设置页打开开关
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.waitForTimeout(600);
  const taskReminderToggle = page.locator('.settings .field', { hasText: '任务清单提醒' }).locator('input[type=checkbox]');
  await taskReminderToggle.waitFor();
  assert.equal(await taskReminderToggle.isChecked(), false, 'UI 上开关初始必须是未勾选');
  await taskReminderToggle.check();
  await page.waitForTimeout(800);
  assert.equal(settingsOf().taskReminderEnabled, true, '打开开关应落盘');
  // 打开后才显示阈值表
  await page.getByText('任务清单的提醒时间', { exact: false }).waitFor();
  assert.match(await page.locator('.settings').innerText(), /到期前 1 天/);
  checks.push('任务提醒开关可打开，阈值表随之出现');

  // 再关掉，确认能关（用户随时可撤回）
  await taskReminderToggle.uncheck();
  await page.waitForTimeout(800);
  assert.equal(settingsOf().taskReminderEnabled, false, '关闭开关应落盘');
  checks.push('任务提醒开关可再次关闭');

  await page.getByRole('button', { name: '任务清单', exact: true }).click();
  await page.waitForTimeout(500);

  // ── 8. 窄宽度不溢出 ────────────────────────────────────
  for (const [w, h] of [
    [1180, 780],
    [900, 700],
    [590, 640],
  ]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(350);
    const probe = await page.evaluate(() => {
      const doc = document.documentElement;
      const bad = [...document.querySelectorAll('.checklist-page button, .checklist-page input')]
        .filter((el) => {
          const b = el.getBoundingClientRect();
          return b.width > 0 && (b.left < -1 || b.right > innerWidth + 1);
        })
        .map((el) => el.outerHTML.slice(0, 80));
      return { docOverflow: doc.scrollWidth > innerWidth + 1, bad };
    });
    assert.equal(probe.docOverflow, false, `${w}px 出现横向溢出`);
    assert.deepEqual(probe.bad, [], `${w}px 有控件越界`);
    await page.screenshot({ path: join(shotDir, `checklist-${w}.png`) });
  }
  checks.push('1180 / 900 / 590 宽度无溢出、无控件越界');

  // 截图存档（1180）
  await page.setViewportSize({ width: 1180, height: 780 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shotDir, 'checklist-1180.png'), timeout: 15000 }).catch(() => {});

  assert.deepEqual(errors, [], '渲染进程不应有未捕获异常');
  checks.push('无渲染进程异常');

  result.verdict = 'PASS';
  result.finalTaskCount = tasksFromStore().length;
  console.log(JSON.stringify(result, null, 2));
} catch (e) {
  result.error = e instanceof Error ? e.message : String(e);
  result.errorsSeen = errors;
  result.stderrTail = stderr.slice(-800);
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  child.kill();
}



