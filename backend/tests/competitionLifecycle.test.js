import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { createCompetition, toggleCompetitionCompletion } from '../src/controllers/admin.controller.js';

const originalPrisma = globalThis.__prisma;
after(() => { globalThis.__prisma = originalPrisma; });

async function invoke(controller, body, id = 'event-1') {
  let result;
  let error;
  const res = {
    status(code) { result = { status: code }; return this; },
    json(data) { result = { ...result, ...data }; return this; },
  };
  await controller({ params: { id }, body }, res, (err) => { error = err; });
  return { result, error };
}

describe('competition lifecycle', () => {
  it('makes a newly created competition public immediately', async () => {
    let createdData;
    globalThis.__prisma = {
      competition: {
        async create({ data }) {
          createdData = data;
          return { id: 'event-1', ...data, categories: [], registrations: [] };
        },
      },
    };
    const { result, error } = await invoke(createCompetition, {
      name: 'Nashik Championship', competitionType: 'Bodybuilding',
      categories: [], isPublished: false,
    });
    assert.equal(error, undefined);
    assert.equal(result.status, 201);
    assert.equal(createdData.isPublished, true);
    assert.ok(createdData.publishedAt instanceof Date);
    assert.equal(result.competition.status, 'PUBLISHED');
  });

  it('closes an event regardless of judging state and restores its previous settings on undo', async () => {
    const competition = {
      id: 'event-1', name: 'Nashik Championship', competitionType: 'Bodybuilding',
      isPublished: true, isRegistrationClosed: false, registrationClosedAt: null, isCompleted: false,
    };
    let stored = competition;
    globalThis.__prisma = {
      competition: {
        async findUnique() { return stored; },
        async update({ data }) { stored = { ...stored, ...data, categories: [], registrations: [] }; return stored; },
      },
    };

    const finished = await invoke(toggleCompetitionCompletion, { isCompleted: true });
    assert.equal(finished.error, undefined);
    assert.equal(finished.result.competition.status, 'COMPLETED');
    assert.equal(finished.result.competition.isPublished, false);
    assert.equal(finished.result.competition.isRegistrationClosed, true);

    const reopened = await invoke(toggleCompetitionCompletion, { isCompleted: false });
    assert.equal(reopened.error, undefined);
    assert.equal(reopened.result.competition.isCompleted, false);
    assert.equal(reopened.result.competition.isPublished, true);
    assert.equal(reopened.result.competition.isRegistrationClosed, false);
    assert.equal(reopened.result.competition.registrationClosedAt, null);
  });

  it('restores a hidden competition with already closed registrations', async () => {
    const closedAt = new Date('2026-12-01T00:00:00.000Z');
    let stored = {
      id: 'event-1', name: 'Hidden event', competitionType: 'Bodybuilding',
      isPublished: false, isRegistrationClosed: true, registrationClosedAt: closedAt, isCompleted: false,
    };
    globalThis.__prisma = {
      competition: {
        async findUnique() { return stored; },
        async update({ data }) { stored = { ...stored, ...data, categories: [], registrations: [] }; return stored; },
      },
    };

    await invoke(toggleCompetitionCompletion, { isCompleted: true });
    const reopened = await invoke(toggleCompetitionCompletion, { isCompleted: false });
    assert.equal(reopened.error, undefined);
    assert.equal(reopened.result.competition.isPublished, false);
    assert.equal(reopened.result.competition.isRegistrationClosed, true);
    assert.equal(reopened.result.competition.registrationClosedAt, closedAt.toISOString());
  });
});
