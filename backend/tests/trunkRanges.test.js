import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { requireAdmin } from '../src/middleware/requireAdmin.js';
import {
  parseOptionalTrunkRange,
  validateCompetitionTrunkRangesPayload,
} from '../src/services/trunkRange.service.js';

const baseCompetition = {
  id: 'comp-bb',
  name: 'Bodybuilding',
  isPublished: true,
  isCompleted: false,
  categories: [
    { id: 'cat-w', name: 'Weight', trunkStart: null, trunkEnd: null },
    { id: 'cat-h', name: 'Height', trunkStart: null, trunkEnd: null },
  ],
};

describe('Assign Trunk Number ranges validation', () => {
  it('accepts valid non-overlapping competition and category ranges', () => {
    const result = validateCompetitionTrunkRangesPayload({
      competition: baseCompetition,
      otherActiveCompetitions: [
        { id: 'comp-mp', name: "Men's Physique", trunkStart: 101, trunkEnd: 150 },
      ],
      body: {
        start: 1,
        end: 100,
        categories: [
          { categoryId: 'cat-w', start: 1, end: 50 },
          { categoryId: 'cat-h', start: 51, end: 100 },
        ],
      },
    });
    assert.equal(result.trunkStart, 1);
    assert.equal(result.trunkEnd, 100);
    assert.deepEqual(
      result.categories.map((c) => [c.id, c.start, c.end]),
      [
        ['cat-w', 1, 50],
        ['cat-h', 51, 100],
      ]
    );
  });

  it('accepts valid main range for a competition with no categories', () => {
    const result = validateCompetitionTrunkRangesPayload({
      competition: { ...baseCompetition, categories: [] },
      otherActiveCompetitions: [],
      body: { start: 1, end: 40, categories: [] },
    });
    assert.equal(result.trunkStart, 1);
    assert.equal(result.trunkEnd, 40);
    assert.deepEqual(result.categories, []);
  });

  it('rejects overlapping category ranges and names the conflict', () => {
    assert.throws(
      () =>
        validateCompetitionTrunkRangesPayload({
          competition: baseCompetition,
          otherActiveCompetitions: [],
          body: {
            start: 1,
            end: 50,
            categories: [
              { categoryId: 'cat-h', start: 15, end: 25 },
              { categoryId: 'cat-w', start: 11, end: 20 },
            ],
          },
        }),
      (err) => {
        assert.equal(err.statusCode, 409);
        assert.match(err.message, /15-25 overlaps with Weight \(11-20\)/);
        return true;
      }
    );
  });

  it('rejects overlapping active competition ranges and names the conflict', () => {
    assert.throws(
      () =>
        validateCompetitionTrunkRangesPayload({
          competition: baseCompetition,
          otherActiveCompetitions: [
            { id: 'comp-mp', name: "Men's Physique", trunkStart: 80, trunkEnd: 120 },
          ],
          body: {
            start: 1,
            end: 100,
            categories: [],
          },
        }),
      (err) => {
        assert.equal(err.statusCode, 409);
        assert.match(err.message, /1-100 overlaps with Men's Physique \(80-120\)/);
        return true;
      }
    );
  });

  it('rejects category range outside the competition range', () => {
    assert.throws(
      () =>
        validateCompetitionTrunkRangesPayload({
          competition: baseCompetition,
          otherActiveCompetitions: [],
          body: {
            start: 10,
            end: 50,
            categories: [{ categoryId: 'cat-w', start: 5, end: 20 }],
          },
        }),
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /must be inside Bodybuilding \(10-50\)/);
        return true;
      }
    );
  });

  it('rejects category range when competition main range is empty', () => {
    assert.throws(
      () =>
        validateCompetitionTrunkRangesPayload({
          competition: baseCompetition,
          otherActiveCompetitions: [],
          body: {
            start: null,
            end: null,
            categories: [{ categoryId: 'cat-w', start: 1, end: 20 }],
          },
        }),
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /Set a trunk number range for Bodybuilding/);
        return true;
      }
    );
  });

  it('rejects reversed numbers (From > To)', () => {
    assert.throws(
      () => parseOptionalTrunkRange({ start: 25, end: 10 }, 'Bodybuilding'),
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /From \(25\) cannot be greater than To \(10\)/);
        return true;
      }
    );
  });

  it('rejects non-whole numbers and values below 1', () => {
    assert.throws(
      () => parseOptionalTrunkRange({ start: 0, end: 10 }, 'Bodybuilding'),
      (err) => err.statusCode === 400
    );
    assert.throws(
      () => parseOptionalTrunkRange({ start: '1.5', end: 10 }, 'Bodybuilding'),
      (err) => err.statusCode === 400
    );
  });

  it('rejects logged-out requests with 401 via requireAdmin', async () => {
    let capturedError = null;
    await requireAdmin({ headers: {}, method: 'GET' }, {}, (err) => {
      capturedError = err;
    });
    assert.equal(capturedError?.statusCode, 401);
  });
});
