import { describe, expect, it } from 'vitest';
import { EDGE_PERSISTENT_ARGS } from './session';

describe('persistent Edge session options', () => {
  it('restores the last browser session after an app restart', () => {
    expect(EDGE_PERSISTENT_ARGS).toContain('--restore-last-session');
  });
});
