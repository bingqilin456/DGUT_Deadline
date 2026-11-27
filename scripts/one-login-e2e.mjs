/**
 * 「只登录一次」端到端验证。
 *
 * 验证目标（用户需求）：用户第一次输过学号密码后，之后**不再需要输入**。
 *
 * 做法：复制用户真实 profile 到隔离目录（其中已有 CASTGC 与登录态），
 * 首次启动应用后直接触发同步，断言：
 *   1. 无需任何交互，两个平台都自动进入 connected
 *   2. 真正读到了作业/考试数据
 *   3. 全程没有弹出登录表单（无 needs_login）
 *
 * 只读：不写用户真实数据；只发 GET。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = process.cwd();
const PORT = 9481;
const REAL_UD = join(process.env['APPDATA'] ?? '', 'dgut-deadline');
const REAL_JSON = join(REAL_UD, 'dgut-deadline.json');
const REAL_LEGACY_LMS = join(REAL_UD, 'browser-profile', 'ulearning');

if (!existsSync(REAL_LEGACY_LMS)) {
  console.log('SKIP: 无已登录的 LMS profile');
  process.exit(0);
}

// 隔离 userData：模拟"用户的机器"，且只有旧版 profile（没有 shared/），以验证迁移逻辑
const userData = mkdtempSync(join(tmpdir(), 'dgut-onelogin-'));
const bp = join(userData, 'browser-profile');
mkdirSync(bp, { recursive: true });
// 只拷 legacy ulearning（不建 shared/，让应用自己迁移）
cpSync(REAL_LEGACY_LMS, join(bp, 'ulearning'), { recursive: true });
if (existsSync(REAL_JSON)) cpSync(REAL_JSON, join(userData, 'dgut-deadline.json'));

mkdirSync(join(ROOT, 'docs', 'screenshots'), { recursive: true });

const electron = (await import('electron')).default;
const env = { ...process.env, NODE_OPTIONS: '' };
delete env.ELECTRON_RUN_AS_NODE;
// 调试开关透传给主进程（DGUT_DEBUG_CONNECT=1 时主进程会打印会话/续期状态）
if (process.env['DGUT_DEBUG_CONNECT']) env.DGUT_DEBUG_CONNECT = process.env['DGUT_DEBUG_CONNECT'];

const child = spawn(
  electron,
  ['.', `--user-data-dir=${userData}`, `--remote-debugging-port=${PORT}`],
  { stdio: ['ignore', 'pipe', 'pipe'], env },
);
let stderr = '';
child.stderr.on('data', (d) => (stderr += d.toString()));
let stdout = '';
child.stdout.on('data', (d) => (stdout += d.toString()));
/**
 * 等待 CDP 端口就绪（最多 40 秒）。
 * 不能固定 sleep：迁移 380MB+ 的 profile 会让首次启动明显变慢。
 */
async function waitForCdp(timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (res.ok) return true;
    } catch {
      /* 还没起来 */
    }
  }
  return false;
}
const cdpReady = await waitForCdp();

const result = { checks: {}, evidence: {}, verdict: 'FAIL' };
if (!cdpReady) {
  result.checks.cdpReady = false;
  result.evidence.stderr = stderr.split('\n').slice(-6);
  console.log(JSON.stringify(result, null, 2));
  console.log('ONE_LOGIN_E2E: FAIL (CDP 未就绪)');
  child.kill();
  process.exit(1);
}
result.checks.cdpReady = true;
const { chromium } = await import('playwright-core');
let browser;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const ctx = browser.contexts()[0];
  const page = ctx.pages().find((p) => !p.url().startsWith('devtools://')) ?? ctx.pages()[0];
  await page.waitForTimeout(2500);

  // 关键：**不点登录**，直接同步
  const snap = await page.evaluate(async () => {
    const t0 = Date.now();
    const s = await window.dgut.syncNow();
    return {
      ms: Date.now() - t0,
      sources: s.sources.map((x) => ({
        source: x.source,
        state: x.session?.state,
        count: x.count,
        msg: (x.session?.message ?? '').slice(0, 120),
      })),
      homework: s.assignments.filter((a) => a.kind === 'homework').length,
      exams: s.assignments.filter((a) => a.kind === 'exam').length,
      total: s.assignments.length,
    };
  });
  result.sync = snap;

  const lms = snap.sources.find((s) => s.source === 'ulearning');
  const hw = snap.sources.find((s) => s.source === 'hw');

  result.checks.ranWithoutInteraction = true;
  // 核心断言：两个平台都应自动连上，而不是 needs_login
  result.checks.lmsConnected = lms?.state === 'connected';
  result.checks.hwConnected = hw?.state === 'connected';
  result.checks.noLoginPrompt = !snap.sources.some((s) => s.state === 'needs_login');
  result.checks.gotHomework = snap.homework > 0;
  result.checks.gotData = snap.total > 0;

  // 迁移是否真的建立了 shared profile
  const sharedDir = join(userData, 'browser-profile', 'shared');
  result.evidence.sharedProfileCreated = existsSync(join(sharedDir, 'Default'));

  await page.screenshot({ path: join(ROOT, 'docs', 'screenshots', 'one-login-result.png') });
  result.verdict = Object.values(result.checks).every(Boolean) ? 'PASS' : 'FAIL';
} catch (e) {
  result.checks.error = String(e).slice(0, 300);
} finally {
  if (browser) await browser.close().catch(() => {});
  child.kill();
  if (stderr.trim()) {
    const rel = stderr.split('\n').filter((l) => /profile|ERR_|Cannot/i.test(l)).slice(0, 4);
    if (rel.length) result.evidence.stderr = rel;
  }
}

writeFileSync(join(ROOT, 'docs', 'screenshots', 'one-login-result.json'), JSON.stringify(result, null, 2));
// 打印主进程诊断日志（排查会话/续期问题必需）
const dbg = (stderr + '\n' + stdout).split('\n').filter((l) => /\[lms\]|\[sync|\[renew|\[hw\]|\[profile\]/.test(l));
if (dbg.length) {
  console.log('\n--- 主进程诊断日志 ---');
  dbg.slice(0, 30).forEach((l) => console.log(l.trim()));
}
console.log(JSON.stringify(result, null, 2).slice(0, 3000));
console.log('ONE_LOGIN_E2E:', result.verdict);
process.exit(result.verdict === 'PASS' ? 0 : 1);
