import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';

test('serves uploaded posters from a hidden storage directory with the correct visibility', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gbz-image-routes-'));
  const originalDirectory = env.uploadDirectory;
  const originalPrisma = globalThis.__prisma;
  env.uploadDirectory = path.join(directory, '.local', 'uploads');

  let competition = { id: 'demo', name: 'Demo', isPublished: true };
  globalThis.__prisma = {
    $queryRaw: async () => [{ bytes: 0 }],
    adminSession: {
      findUnique: async () => ({
        expiresAt: new Date(Date.now() + 60_000),
        admin: { id: 'test-admin', role: 'ADMIN', isActive: true },
      }),
    },
    competition: {
      findUnique: async () => competition,
      findFirst: async ({ where }) => where.posterStoragePath === competition.posterStoragePath ? competition : null,
      update: async ({ data }) => {
        competition = { ...competition, ...data };
        return competition;
      },
    },
  };
  const server = createApp().listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    globalThis.__prisma = originalPrisma;
    env.uploadDirectory = originalDirectory;
    await rm(directory, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const session = { Cookie: `gbz_admin_session=${'a'.repeat(43)}` };

  const image = await sharp({
    create: { width: 20, height: 30, channels: 3, background: '#f15a24' },
  }).jpeg().toBuffer();
  const form = new FormData();
  form.append('poster', new Blob([image], { type: 'image/jpeg' }), 'demo.jpg');
  const upload = await fetch(`${base}/api/admin/competitions/demo/poster`, {
    method: 'POST', headers: session, body: form,
  });
  assert.equal(upload.status, 200);
  const { competition: uploaded } = await upload.json();
  const posterUrl = `${base}${uploaded.posterUrl}`;

  const publicPoster = await fetch(posterUrl);
  assert.equal(publicPoster.status, 200);
  assert.equal(publicPoster.headers.get('content-type'), 'image/jpeg');
  assert.match(publicPoster.headers.get('cache-control'), /^public/);
  assert.deepEqual(Buffer.from(await publicPoster.arrayBuffer()), image);

  competition.isPublished = false;
  const hiddenPoster = await fetch(posterUrl);
  assert.equal(hiddenPoster.status, 404);
  assert.equal(hiddenPoster.headers.get('cache-control'), null);
  await hiddenPoster.body.cancel();

  const adminPoster = await fetch(posterUrl, { headers: session });
  assert.equal(adminPoster.status, 200);
  assert.equal(adminPoster.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await adminPoster.arrayBuffer()), image);
});
