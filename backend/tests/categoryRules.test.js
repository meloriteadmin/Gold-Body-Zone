import assert from 'node:assert/strict';
import { test } from 'node:test';
import { categoryMatchesMeasurements, matchingCategory } from '../src/services/categoryRules.js';

test('weight and height categories work with or without unit text', () => {
  assert.equal(categoryMatchesMeasurements({ categoryType: 'WEIGHT', name: '0-55' }, 56, null), false);
  assert.equal(categoryMatchesMeasurements({ categoryType: 'WEIGHT', name: '0-55' }, 55, null), true);
  assert.equal(categoryMatchesMeasurements({ categoryType: 'HEIGHT', name: '150-170 cm' }, null, 171), false);
  assert.equal(categoryMatchesMeasurements({ categoryType: 'OPEN', name: 'Open' }, 120, 190), true);
});

test('an edited participant moves only when there is one matching category', () => {
  const categories = [
    { id: 'light', categoryType: 'WEIGHT', gender: 'MALE', name: '0-55' },
    { id: 'heavy', categoryType: 'WEIGHT', gender: 'MALE', name: '56-70' },
  ];
  assert.equal(matchingCategory(categories, categories[0], 62, null, 'MALE')?.id, 'heavy');
  assert.equal(matchingCategory(categories, categories[0], 62, null, 'FEMALE'), null);
});
