/**
 * STEP 3G — WS-D: alcance del borrado de ronda legacy (ADR-3G-007)
 *
 * Contrato: §11 y AC-3G-11/12 de `docs/PHASE 3 — STEP 3G — ARCHITECTURE CONTRACT.md`.
 *
 * Invariante central: la pertenencia de una nota a una ronda se resuelve con
 * `isScoreInRound` (la MISMA regla que usa el cálculo de resultados), nunca con
 * `score.roundId === round.id`. Una nota legacy SIN `roundId` pertenece a la ronda
 * legacy por defecto de su modalidad; borrar esa ronda dejaría la nota sin contexto
 * histórico, así que se rechaza con 409 `round_content_conflict`.
 *
 * La base es TEMPORAL. `server_db.json` no se toca (se verifica su MD5).
 */

import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import { hashPassword } from '../src/server/auth.ts';
import { INITIAL_CRITERIA } from '../src/types/scoring.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

function md5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

const LEGACY_ROUND_ID = 'round-cat-3gd-mod-3gd';

function legacyState(): any {
  return {
    // SIN schemaVersion: es un estado V1 que la migración convertirá en V3 y
    // sintetizará la ronda legacy `round-cat-3gd-mod-3gd`.
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-admin', username: 'admin3gd', name: 'Admin', role: 'admin', passwordHash: hashPassword('AdminFuerte1x') },
      { id: 'usr-super', username: 'super3gd', name: 'Super', role: 'superadmin', passwordHash: hashPassword('SuperFuerte1x') },
      { id: 'usr-juez-1', username: 'juez3gd', name: 'Juez', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('JuezFuerte1x') },
    ],
    categories: [
      {
        id: 'cat-3gd',
        name: 'Categoría 3GD',
        order: 1,
        modalities: [
          {
            id: 'mod-3gd',
            categoryId: 'cat-3gd',
            name: 'Modalidad 3GD',
            order: 1,
            roundType: 'final',
            assignedJudgeIds: ['usr-juez-1'],
          },
        ],
      },
    ],
    criteria: INITIAL_CRITERIA,
    dancers: [
      { id: 'dan-3gd-1', name: 'Participante 1', categoryId: 'cat-3gd', modalityId: 'mod-3gd' },
    ],
    // Nota LEGACY: sin roundId. Pertenece a la ronda legacy por defecto.
    scores: [
      {
        id: 'sc-legacy-1',
        dancerId: 'dan-3gd-1',
        judgeId: 'usr-juez-1',
        judgeName: 'Juez',
        criteriaScores: Object.fromEntries(INITIAL_CRITERIA.map((c) => [c.id, 8])),
        penalty: 0,
        totalCriteria: 8,
        finalScore: 8,
        timestamp: new Date().toISOString(),
        confirmed: true,
      },
    ],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    auditLog: [],
    scoreReviewRequests: [],
    version: 1,
  };
}

describe('STEP 3G — WS-D: alcance del borrado de ronda legacy', () => {
  let tempDbPath = '';
  let server: http.Server | null = null;
  let baseUrl = '';
  let officialBefore = '';

  const start = async (state: any) => {
    if (server) await stop();
    fs.writeFileSync(tempDbPath, JSON.stringify(state, null, 2), 'utf-8');
    const app = createApp({ dbPath: tempDbPath, isProduction: false });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server!.address() as any).port}`;
  };

  const stop = async () => {
    if (!server) return;
    (server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  };

  const login = async (username: string, password: string) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200, `login ${username}`);
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  };

  const readState = async (cookie: string) =>
    (await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookie } })).json()) as any;

  const del = async (cookie: string, roundId: string, body?: any) => {
    const res = await fetch(`${baseUrl}/api/rounds/${encodeURIComponent(roundId)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  before(async () => {
    officialBefore = md5(OFFICIAL_DB_PATH);
    tempDbPath = path.join(
      os.tmpdir(),
      `step3g_delete_scope_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
    );
  });

  after(async () => {
    await stop();
    try {
      if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
    } catch {}
    assert.equal(md5(OFFICIAL_DB_PATH), officialBefore, 'server_db.json intacto');
    assert.equal(officialBefore, EXPECTED_OFFICIAL_MD5, 'MD5 oficial esperado');
  });

  it('D-01: la ronda legacy con nota SIN roundId no se puede borrar (409 round_content_conflict)', async () => {
    await start(legacyState());
    const admin = await login('admin3gd', 'AdminFuerte1x');

    const before = await readState(admin);
    const legacyRound = before.rounds.find((r: any) => r.id === LEGACY_ROUND_ID);
    assert.ok(legacyRound, 'la migración debe sintetizar la ronda legacy');
    assert.equal(legacyRound.legacyRoundKey, 'cat-3gd_mod-3gd');
    assert.equal(legacyRound.rulesetVersionId, 'ruleset-legacy-v1');

    const res = await del(admin, LEGACY_ROUND_ID);
    assert.equal(res.status, 409, JSON.stringify(res.data));
    assert.equal(res.data.code, 'round_content_conflict', JSON.stringify(res.data));
    assert.equal(res.data.conflict.scope, 'round_content');
    assert.equal(res.data.conflict.resolution, 'isScoreInRound');
    assert.ok(res.data.conflict.blockingScoreCount >= 1);
    assert.ok(res.data.conflict.blockingScoreIds.includes('sc-legacy-1'));

    const afterState = await readState(admin);
    assert.ok(
      afterState.rounds.some((r: any) => r.id === LEGACY_ROUND_ID),
      'la ronda debe sobrevivir al rechazo'
    );
    assert.equal(afterState.scores.length, 1, 'la nota histórica no se pierde');
  });

  it('D-02: una ronda MODERNA sin notas sí se puede borrar (200)', async () => {
    await start(legacyState());
    const admin = await login('admin3gd', 'AdminFuerte1x');
    const state = await readState(admin);
    const legacyRound = state.rounds.find((r: any) => r.id === LEGACY_ROUND_ID);
    assert.ok(legacyRound);

    // Los cupos/orden son editables en DRAFT; creamos una ronda moderna limpia.
    const created = await fetch(`${baseUrl}/api/rounds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({
        categoryId: 'cat-3gd',
        modalityId: 'mod-3gd',
        name: 'Ronda sin notas',
        type: 'preliminary',
      }),
    });
    const createdBody = await created.json();
    assert.equal(created.status, 201, JSON.stringify(createdBody));
    const roundId = createdBody.round.id;

    const res = await del(admin, roundId);
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.success, true);

    const afterState = await readState(admin);
    assert.ok(!afterState.rounds.some((r: any) => r.id === roundId), 'la ronda limpia se borró');
  });

  it('D-03: un juez no puede borrar (403) y la ronda sobrevive', async () => {
    await start(legacyState());
    const judge = await login('juez3gd', 'JuezFuerte1x');
    const res = await del(judge, LEGACY_ROUND_ID);
    assert.equal(res.status, 403, JSON.stringify(res.data));

    const admin = await login('admin3gd', 'AdminFuerte1x');
    const state = await readState(admin);
    assert.ok(state.rounds.some((r: any) => r.id === LEGACY_ROUND_ID));
  });

  it('D-04: versión obsoleta se rechaza como round_version_conflict (antes que el contenido)', async () => {
    await start(legacyState());
    const admin = await login('admin3gd', 'AdminFuerte1x');
    const state = await readState(admin);
    const legacyRound = state.rounds.find((r: any) => r.id === LEGACY_ROUND_ID);
    assert.ok(legacyRound);
    const currentVersion = legacyRound.version ?? 0;

    const res = await del(admin, LEGACY_ROUND_ID, { expectedVersion: currentVersion + 99 });
    assert.equal(res.status, 409, JSON.stringify(res.data));
    assert.equal(res.data.code, 'round_version_conflict', JSON.stringify(res.data));
  });
});
