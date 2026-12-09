import assert from 'node:assert/strict';
import test from 'node:test';
import { checkAgeEligibility } from '../src/utils/ageEligibility.js';

test('competition age limits include and exclude the correct boundaries', () => {
  const cases = [
    ['Above 40 years of age', 40, false],
    ['Above 40 years of age', 41, true],
    ['Below 18 years', 17, true],
    ['Below 18 years', 18, false],
    ['Under 25', 25, false],
    ['Up to 25', 25, true],
    ['At least 18', 18, true],
    ['18+', 17, false],
    ['Between 18 and 25', 18, true],
    ['Between 18 and 25', 25, true],
    ['Between 18 and 25', 26, false],
    ['Above 18 and below 30', 18, false],
    ['Above 18 and below 30', 29, true],
    ['Above 18 and below 30', 30, false],
    ['20 to 25', 19, false],
    ['20 to 25', 20, true],
    ['20 to 25', 25, true],
    ['20 to 25', 26, false],
  ];
  for (const [rule, age, expected] of cases) {
    assert.equal(checkAgeEligibility(rule, age).eligible, expected, `${rule}: ${age}`);
  }
  assert.equal(checkAgeEligibility(null, 40, 'Masters').eligible, false);
  assert.equal(checkAgeEligibility(null, 41, 'Masters').eligible, true);
});
