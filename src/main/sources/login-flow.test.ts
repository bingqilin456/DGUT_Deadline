import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserSession } from '../browser/session.js';
import { HwAssignmentSource } from './hw-source.js';
import { UlearningAssignmentSource } from './ulearning-source.js';

describe('automatic sync login flow', () => {
  afterEach(() => vi.restoreAllMocks());

  it('does not launch Edge during a homework session probe', async () => {
    const launch = vi.spyOn(BrowserSession.prototype, 'ensureContext');
    const source = new HwAssignmentSource({ userDataDir: 'C:/tmp/login-flow-hw', headless: true });

    const status = await source.checkSession();

    expect(status.state).toBe('needs_login');
    expect(launch).not.toHaveBeenCalled();
  });

  it('does not launch Edge during an LMS session probe', async () => {
    const launch = vi.spyOn(BrowserSession.prototype, 'ensureContext');
    const source = new UlearningAssignmentSource({ userDataDir: 'C:/tmp/login-flow-lms', headless: true });

    const status = await source.checkSession();

    expect(status.state).toBe('needs_login');
    expect(launch).not.toHaveBeenCalled();
  });
});
