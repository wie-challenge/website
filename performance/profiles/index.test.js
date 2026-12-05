import assert from 'node:assert/strict';
import test from 'node:test';
import { selectProfile } from './index.js';

test('advanced profile parsing does not require preflight before launcher orchestration', () => {
  assert.doesNotThrow(() => selectProfile('stress', { PERF_APPROVE_ADVANCED: 'yes' }));
});
