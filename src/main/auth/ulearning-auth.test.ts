import { describe, expect, it, vi } from 'vitest';
import { UlearningAuthClient } from './ulearning-auth.js';

const CREDENTIALS = { username: 'student', password: 'secret' };
const LMS_COURSES = 'https://lms.dgut.edu.cn/courseapi/courses/students';
const PORTAL_LOGIN = 'https://application.dgut.edu.cn/appapi/user/login/app';
const PORTAL_BOOTSTRAP = 'https://application.dgut.edu.cn/application';
const PORTAL_REFRESH = 'https://application.dgut.edu.cn/appapi/user/check?alias=application';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function cookieResponse(token: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      location: 'https://application.dgut.edu.cn/',
      'set-cookie': `AUTHORIZATION=${token}; Domain=.dgut.edu.cn; Path=/; HttpOnly`,
    },
  });
}

describe('UlearningAuthClient', () => {
  it('uses a saved token without sending the password again', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ courseList: [] }));
    const client = new UlearningAuthClient({
      getCredentials: () => CREDENTIALS,
      getToken: () => 'saved-token',
      saveToken: vi.fn(),
      clearToken: vi.fn(),
      fetchImpl,
    });

    const result = await client.get('/courseapi/courses/students');

    expect(result.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[0].toString()).toBe(`${LMS_COURSES}`);
    const headers = new Headers(fetchImpl.mock.calls[0]?.[1]?.headers);
    expect(headers.get('authorization')).toBe('saved-token');
    expect(headers.get('version')).toBe('1');
  });

  it('renews an expired token with the encrypted credentials and retries once', async () => {
    let apiCalls = 0;
    const saveToken = vi.fn();
    const clearToken = vi.fn();
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = input.toString();
      if (url === PORTAL_BOOTSTRAP) {
        return new Response('', {
          status: 200,
          headers: { 'set-cookie': 'JSESSIONID=portal-session; Path=/' },
        });
      }
      if (url === PORTAL_LOGIN) {
        const body = new URLSearchParams(String(init?.body));
        expect(body.get('loginName')).toBe(CREDENTIALS.username);
        expect(body.get('password')).toBe(CREDENTIALS.password);
        const headers = new Headers(init?.headers);
        expect(headers.get('origin')).toBe('https://application.dgut.edu.cn');
        expect(headers.get('referer')).toBe(PORTAL_BOOTSTRAP);
        expect(headers.get('cookie')).toBe('JSESSIONID=portal-session');
        return cookieResponse('fresh-token');
      }
      if (url === PORTAL_REFRESH) return new Response(null, { status: 200 });
      if (url.startsWith(LMS_COURSES)) {
        apiCalls++;
        const auth = new Headers(init?.headers).get('authorization');
        if (auth === 'expired-token') return jsonResponse({ code: 2001 }, 401);
        if (auth === 'fresh-token') return jsonResponse({ courseList: [] });
      }
      throw new Error(`unexpected request: ${url}`);
    });
    const client = new UlearningAuthClient({
      getCredentials: () => CREDENTIALS,
      getToken: () => 'expired-token',
      saveToken,
      clearToken,
      fetchImpl,
    });

    const result = await client.get('/courseapi/courses/students');

    expect(result.status).toBe(200);
    expect(apiCalls).toBe(2);
    expect(clearToken).toHaveBeenCalledTimes(1);
    expect(saveToken).toHaveBeenCalledWith('fresh-token');
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });

  it('reports needs_login instead of calling the network when no credentials or token exist', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = new UlearningAuthClient({
      getCredentials: () => null,
      getToken: () => null,
      saveToken: vi.fn(),
      clearToken: vi.fn(),
      fetchImpl,
    });

    await expect(client.get('/courseapi/courses/students')).rejects.toMatchObject({
      kind: 'needs_login',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports needs_login when the platform rejects the saved password', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      if (input.toString() === PORTAL_BOOTSTRAP) return new Response('', { status: 200 });
      if (input.toString() === PORTAL_REFRESH) return new Response(null, { status: 200 });
      if (input.toString() === PORTAL_LOGIN) {
        return new Response('captcha required', { status: 200 });
      }
      return new Response(null, { status: 401 });
    });
    const client = new UlearningAuthClient({
      getCredentials: () => CREDENTIALS,
      getToken: () => 'expired-token',
      saveToken: vi.fn(),
      clearToken: vi.fn(),
      fetchImpl,
    });

    await expect(client.get('/courseapi/courses/students')).rejects.toMatchObject({
      kind: 'needs_login',
    });
  });
});
