import { describe, expect, it } from 'vitest';
import { fillLoginForm } from './login-form';

describe('fillLoginForm', () => {
  it('fills the first visible username and password fields', async () => {
    const fields = new Map([
      ['input[autocomplete="username"]', { visible: true, value: '', fill(v: string) { this.value = v; } }],
      ['input[type="password"]', { visible: true, value: '', fill(v: string) { this.value = v; } }],
    ]);
    const page = {
      locator(selector: string) {
        const field = fields.get(selector);
        return {
          first: () => ({
            isVisible: async () => Boolean(field?.visible),
            fill: async (value: string) => field?.fill(value),
          }),
        };
      },
    };

    await expect(fillLoginForm(page as never, { username: 'student', password: 'secret' })).resolves.toBe(true);
    expect(fields.get('input[autocomplete="username"]')?.value).toBe('student');
    expect(fields.get('input[type="password"]')?.value).toBe('secret');
  });

  it('keeps manual login available when no matching form exists', async () => {
    const page = { locator: () => ({ first: () => ({ isVisible: async () => false }) }) };
    await expect(fillLoginForm(page as never, { username: 'student', password: 'secret' })).resolves.toBe(false);
  });
});
