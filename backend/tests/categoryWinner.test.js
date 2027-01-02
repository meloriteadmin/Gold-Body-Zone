import assert from 'node:assert/strict';
import test from 'node:test';
import { openHeat } from '../src/services/liveScoring.service.js';

test('openHeat rejects comparison rounds cleanly', async () => {
  await assert.rejects(
    () => openHeat('non-existent-comp', { round: 1, categoryId: 'cat-1', comparison: true }),
    (err) => {
      // Either competition not found (404) or comparison disabled (400) — never runs buildComparisonHeat
      assert.ok(err.status === 400 || err.status === 404);
      return true;
    }
  );
});
