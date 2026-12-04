import { describe, expect, it } from 'vitest';
import { EDGE_PERSISTENT_ARGS, isBrowserClosedError } from './session';

describe('persistent Edge session options', () => {
  it('restores the last browser session after an app restart', () => {
    expect(EDGE_PERSISTENT_ARGS).toContain('--restore-last-session');
  });
});

describe('browser close detection', () => {
  it('recognizes Playwright errors caused by a user-closed context', () => {
    expect(isBrowserClosedError(new Error('browserContext.newPage: Target page, context or browser has been closed'))).toBe(true);
  });
});
