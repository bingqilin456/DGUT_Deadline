import type { LoginCredentials } from '../browser/login-form.js';

const LMS_BASE = 'https://lms.dgut.edu.cn';
const PORTAL_BASE = 'https://application.dgut.edu.cn';
const PORTAL_BOOTSTRAP = `${PORTAL_BASE}/application`;
const LOGIN_URL = `${PORTAL_BASE}/appapi/user/login/app`;
const REFRESH_URL = `${PORTAL_BASE}/appapi/user/check?alias=application`;
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0';

export interface UlearningHttpResult {
  status: number;
  body: unknown;
}

export type UlearningAuthErrorKind = 'needs_login' | 'network' | 'maintenance' | 'error';

export class UlearningAuthError extends Error {
  constructor(
    readonly kind: UlearningAuthErrorKind,
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'UlearningAuthError';
  }
}

export interface UlearningAuthClientOptions {
  getCredentials: () => LoginCredentials | null;
  getToken: () => string | null;
  saveToken: (token: string) => void;
  clearToken: () => void;
  fetchImpl?: typeof fetch;
}

/**
 * 优学院后台 API 客户端。
 *
 * 认证流程来自 `优学院助手/version 4 分发版/main.py` 的真实现：
 *  - 首次或票据失效时，用账号密码 POST 应用中心登录接口；
 *  - 登录成功从 Set-Cookie 取 AUTHORIZATION；
 *  - 后续 LMS 只读接口始终把票据放在 Authorization 头，并带 version: 1。
 *
 * 与参考脚本的区别：密码由 Electron safeStorage 保存，票据也只保存在同一个
 * 系统加密保险箱中。本文件不输出、不记录任何账号、密码或票据。
 */
export class UlearningAuthClient {
  private readonly fetchImpl: typeof fetch;
  private cachedToken: string | null | undefined;

  constructor(private readonly opts: UlearningAuthClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  /** 从加密保险箱重新读取票据（用于把受控浏览器里的新票据导入后台客户端）。 */
  reloadStoredToken(): void {
    this.cachedToken = undefined;
  }

  /**
   * 发起一个带优学院票据的 GET。
   *
   * 票据过期时最多刷新一次，避免把单次竞态变成登录循环。刷新仍失败则抛出
   * needs_login，由适配器显示明确的重新登录提示。
   */
  async get(path: string): Promise<UlearningHttpResult> {
    let token = await this.acquireToken();
    let result = await this.getWithToken(path, token);

    if (!isAuthenticationFailure(result)) return result;

    this.invalidateToken();
    token = await this.loginWithSavedCredentials();
    result = await this.getWithToken(path, token);
    if (isAuthenticationFailure(result)) {
      this.invalidateToken();
      throw new UlearningAuthError(
        'needs_login',
        '优学院拒绝了新登录票据，请点击「登录」在受控浏览器中完成验证',
        result.status,
      );
    }
    return result;
  }

  private async acquireToken(): Promise<string> {
    if (this.cachedToken === undefined) {
      this.cachedToken = this.opts.getToken();
    }
    if (this.cachedToken) return this.cachedToken;
    return this.loginWithSavedCredentials();
  }

  private async loginWithSavedCredentials(): Promise<string> {
    const credentials = this.opts.getCredentials();
    if (!credentials) {
      throw new UlearningAuthError(
        'needs_login',
        '尚未配置莞工统一认证账号，无法在后台续期优学院登录',
      );
    }

    /**
     * 应用中心会按浏览器会话执行首屏初始化。先访问入口页并带上它下发的
     * JSESSIONID 等 Cookie，再提交表单；这与社区脚本的实际请求顺序一致。
     */
    let cookieHeader = '';
    try {
      const bootstrap = await this.fetchSafely(PORTAL_BOOTSTRAP, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': BROWSER_USER_AGENT,
        },
      });
      cookieHeader = extractCookieHeader(bootstrap.headers);
      await bootstrap.body?.cancel();
    } catch {
      // 初始化失败仍尝试登录；错误会在 POST 结果中更准确地暴露。
    }

    const commonHeaders = {
      Accept: 'text/html,application/xhtml+xml',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': BROWSER_USER_AGENT,
      Origin: PORTAL_BASE,
      Referer: PORTAL_BOOTSTRAP,
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    };

    // 参考脚本优先用轻量 check 接口续票；有些会话在该接口就能直接拿到新票据。
    const refresh = await this.fetchSafely(REFRESH_URL, {
      method: 'POST',
      redirect: 'manual',
      headers: commonHeaders,
      body: new URLSearchParams({
        loginName: credentials.username,
        password: credentials.password,
      }),
    });
    const refreshedToken = extractAuthorizationToken(refresh.headers);
    await refresh.body?.cancel();
    if ((refresh.status === 302 || refresh.status === 200) && refreshedToken) {
      this.cachedToken = refreshedToken;
      this.opts.saveToken(refreshedToken);
      return refreshedToken;
    }

    const response = await this.fetchSafely(LOGIN_URL, {
      method: 'POST',
      redirect: 'manual',
      headers: commonHeaders,
      body: new URLSearchParams({
        loginName: credentials.username,
        password: credentials.password,
      }),
    });

    const token = extractAuthorizationToken(response.headers);
    if ((response.status === 302 || response.status === 200) && token) {
      this.cachedToken = token;
      this.opts.saveToken(token);
      return token;
    }

    if (response.status === 503) {
      throw new UlearningAuthError('maintenance', '优学院登录服务维护中，请稍后重试', 503);
    }
    if (response.status === 500) {
      throw new UlearningAuthError(
        'needs_login',
        '优学院拒绝了后台登录（HTTP 500）；账号密码可能已变更，或平台要求验证码/短信验证，请点击「登录」在 Edge 中完成认证',
        500,
      );
    }
    if (response.status === 401 || response.status === 403 || response.status === 200) {
      throw new UlearningAuthError(
        'needs_login',
        '后台登录需要验证码、短信验证，或账号密码已变更，请点击「登录」在 Edge 中完成认证',
        response.status,
      );
    }
    throw new UlearningAuthError(
      'error',
      `优学院后台登录失败（HTTP ${response.status}）`,
      response.status,
    );
  }

  private async getWithToken(path: string, token: string): Promise<UlearningHttpResult> {
    const url = /^https?:\/\//i.test(path) ? path : new URL(path, LMS_BASE).toString();
    const response = await this.fetchSafely(url, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'application/json',
        Authorization: token,
        version: '1',
        'User-Agent': BROWSER_USER_AGENT,
      },
    });

    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? (JSON.parse(text) as unknown) : null;
    } catch {
      body = null;
    }
    return { status: response.status, body };
  }

  private async fetchSafely(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    try {
      return await this.fetchImpl(url, init);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new UlearningAuthError('network', `无法连接学校平台：${message.slice(0, 160)}`);
    }
  }

  private invalidateToken(): void {
    this.cachedToken = null;
    this.opts.clearToken();
  }
}

/** 判断 LMS 是否明确返回了“票据无效/缺失”，而不是普通的接口错误。 */
export function isAuthenticationFailure(result: UlearningHttpResult): boolean {
  if (result.status === 401 || result.status === 403) return true;
  if (typeof result.body !== 'object' || result.body === null) return false;
  const code = (result.body as { code?: unknown }).code;
  return code === 2001 || code === 2101 || code === 2201;
}

/**
 * 从登录响应的 Set-Cookie 中提取 AUTHORIZATION。
 *
 * Node 与 Electron 的 Headers 版本可能分别提供 getSetCookie() 或只有一个合并值，
 * 两种形态都处理；只返回票据本身，不读取或解析 USERINFO。
 */
export function extractAuthorizationToken(headers: Headers): string | null {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  const values =
    typeof withGetSetCookie.getSetCookie === 'function'
      ? withGetSetCookie.getSetCookie()
      : [headers.get('set-cookie')].filter((value): value is string => Boolean(value));

  for (const value of values) {
    const match = /(?:^|,\s*)AUTHORIZATION=([^;,\s]+)/i.exec(value);
    if (match?.[1]) return decodeURIComponent(match[1]);
  }
  return null;
}

/** 把 Set-Cookie 里各个 cookie 的 name=value 拼成下一次请求要带的 Cookie 头。 */
export function extractCookieHeader(headers: Headers): string {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  const values =
    typeof withGetSetCookie.getSetCookie === 'function'
      ? withGetSetCookie.getSetCookie()
      : [headers.get('set-cookie')].filter((value): value is string => Boolean(value));
  return values
    .map((value) => value.split(';', 1)[0]?.trim() ?? '')
    .filter(Boolean)
    .join('; ');
}
