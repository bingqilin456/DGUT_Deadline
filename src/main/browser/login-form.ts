import type { Page } from 'playwright-core';

export interface LoginCredentials {
  username: string;
  password: string;
}

/**
 * 尝试填写学校统一认证表单。
 *
 * 学校页面由平台维护，字段选择器没有稳定的公开契约，因此这里只使用
 * 常见的语义属性作为候选。找不到表单时保留人工登录路径，不把失败伪装成成功。
 */
export async function fillLoginForm(page: Page, credentials: LoginCredentials): Promise<boolean> {
  const username = await firstVisible(page, [
    'input[autocomplete="username"]',
    'input[name*="user" i]',
    'input[name*="account" i]',
    'input[id*="user" i]',
    'input[id*="account" i]',
    'input[type="text"]',
  ]);
  const password = await firstVisible(page, [
    'input[autocomplete="current-password"]',
    'input[type="password"]',
    'input[name*="pass" i]',
    'input[id*="pass" i]',
  ]);
  if (!username || !password) return false;

  await username.fill(credentials.username);
  await password.fill(credentials.password);
  return true;
}

async function firstVisible(page: Page, selectors: string[]) {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    try {
      if (await locator.isVisible()) return locator;
    } catch {
      // 页面跳转或选择器不适用时继续尝试下一个候选。
    }
  }
  return null;
}
