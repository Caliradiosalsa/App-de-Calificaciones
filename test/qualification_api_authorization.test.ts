/**
 * STEP 3F — CUALIFICACIÓN: autorización de `GET /api/rounds/:id/qualification`
 *
 * Invariante (GATE-A, §7 "detalle requerido"):
 * - admin/superadmin: siempre 200.
 * - juez: 403 si la ronda NO está publicada (durante la captura no se expone la
 *   clasificación: no debe influir en la calificación en curso).
 * - juez: 403 si NO forma parte del panel efectivo de la ronda.
 * - juez del panel en una ronda PUBLICADA: 200 con el registro congelado.
 * - ronda inexistente: 404.
 *
 * En los 403 la respuesta NO debe filtrar la clasificación.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { createApp } from '../server.ts';
import type { QualificationRecord } from '../src/types/domain.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

const PUBLISHED_ROUND_ID = 'round-auth-published';
const OPEN_ROUND_ID = 'round-auth-open';
const MISSING_ROUND_ID = 'round-inexistente';
const PANEL_JUDGES = ['usr-juez-1', 'usr-juez-2'];

function computeMd5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

function buildFrozenRecord(roundId: string): QualificationRecord {
  return {
    roundId,
    computedAt: '2026-02-01T10:00:00.000Z',
    computedByUserId: 'usr-admin',
    resultVersionRef: 12,
    sourceSnapshotRef: `${roundId}@2026-02-01T09:00:00.000Z`,
    sourceSnapshotCapturedAt: '2026-02-01T09:00:00.000Z',
    qualifyingSlotsAplicado: 1,
    qualifiedCount: 1,
    tieAtCut: false,
    rule: {
      mode: 'cut_line_tie_expansion',
      configured: true,
      maxQualifiers: 1,
      cutLineTie: 'all_tied_qualify',
      absentPolicy: 'excluded_from_candidates',
      version: 1,
    },
    assignments: [
      { dancerId: 'dan-1', participantName: 'Participante 1', rank: 1, isQualified: true, finalNetScore: 9.5, judgeCount: 2 },
      { dancerId: 'dan-2', participantName: 'Participante 2', rank: 2, isQualified: false, finalNetScore: 8.25, judgeCount: 2 },
    ],
  };
}

function buildCleanState(): Record<string, unknown> {
  const openScores: Record<string, unknown>[] = [];
  const values: Record<string, number> = { 'dan-1': 9.5, 'dan-2': 8.25 };
  for (const [dancerId, value] of Object.entries(values)) {
    for (const judgeId of PANEL_JUDGES) {
      openScores.push({
        id: `${OPEN_ROUND_ID}-${dancerId}-${judgeId}`,
        dancerId,
        roundId: OPEN_ROUND_ID,
        judgeId,
        judgeName: judgeId,
        criteriaScores: { 'crit-tecnica': value, 'crit-sabor': value },
        penalty: 0,
        totalCriteria: value,
        finalScore: value,
        timestamp: '2026-02-01T09:10:00.000Z',
        confirmed: true,
      });
    }
  }

  return {
    version: 12,
    schemaVersion: 3,
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin', active: true },
      { id: 'usr-super', username: 'superadmin', role: 'superadmin', name: 'Super', active: true },
      { id: 'usr-juez-1', username: 'juez1', role: 'judge', name: 'Juez Uno', active: true },
      { id: 'usr-juez-2', username: 'juez2', role: 'judge', name: 'Juez Dos', active: true },
      { id: 'usr-juez-fuera', username: 'juezfuera', role: 'judge', name: 'Juez Fuera del Panel', active: true },
    ],
    categories: [
      {
        id: 'cat-salsa',
        name: 'Salsa',
        order: 1,
        modalities: [
          {
            id: 'mod-on1',
            categoryId: 'cat-salsa',
            name: 'Pareja On1 / On2',
            order: 1,
            rulesetVersionId: 'ruleset-mundial-v1',
            assignedJudgeIds: [...PANEL_JUDGES],
          },
        ],
      },
    ],
    criteria: [
      { id: 'crit-tecnica', name: 'Técnica', order: 1, active: true },
      { id: 'crit-sabor', name: 'Sabor', order: 2, active: true },
    ],
    dancers: [
      { id: 'dan-1', name: 'Participante 1', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '101' },
      { id: 'dan-2', name: 'Participante 2', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '102' },
    ],
    rounds: [
      {
        id: PUBLISHED_ROUND_ID,
        categoryId: 'cat-salsa',
        modalityId: 'mod-on1',
        name: 'Ronda publicada',
        type: 'preliminary',
        sequenceOrder: 1,
        status: 'published',
        rulesetVersionId: 'ruleset-mundial-v1',
        judgePanel: {
          roundId: PUBLISHED_ROUND_ID,
          assignedJudgeIds: [...PANEL_JUDGES],
          quorum: { mode: 'minimum_count', minJudgeCount: PANEL_JUDGES.length },
        },
        qualifyingSlots: 1,
        version: 4,
        publishedAt: '2026-02-01T10:00:00.000Z',
        publishedByUserId: 'usr-super',
        closedAt: '2026-02-01T09:30:00.000Z',
        closedByUserId: 'usr-super',
      },
      {
        id: OPEN_ROUND_ID,
        categoryId: 'cat-salsa',
        modalityId: 'mod-on1',
        name: 'Ronda en captura',
        type: 'preliminary',
        sequenceOrder: 2,
        status: 'scoring',
        rulesetVersionId: 'ruleset-mundial-v1',
        judgePanel: {
          roundId: OPEN_ROUND_ID,
          assignedJudgeIds: [...PANEL_JUDGES],
          quorum: { mode: 'minimum_count', minJudgeCount: PANEL_JUDGES.length },
        },
        qualifyingSlots: 1,
        version: 2,
      },
    ],
    roundSnapshots: {},
    qualifications: {
      [PUBLISHED_ROUND_ID]: buildFrozenRecord(PUBLISHED_ROUND_ID),
    },
    scores: openScores,
    podiumVotes: [],
    debateMessages: [],
    auditLog: [],
  };
}

describe('STEP 3F — CUALIFICACIÓN: autorización de GET /api/rounds/:id/qualification', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDbPath: string;

  const cookies: Record<string, string> = {};

  before(async () => {
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'server_db.json debe estar intacto al inicio del test'
    );

    tempDbPath = path.join(
      os.tmpdir(),
      `danza_3f_qual_auth_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
    );
    fs.writeFileSync(tempDbPath, JSON.stringify(buildCleanState(), null, 2), 'utf-8');

    const app = createApp({ dbPath: tempDbPath, isProduction: false });
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    for (const username of ['admin', 'superadmin', 'juez1', 'juez2', 'juezfuera']) {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: username === 'superadmin' ? 'super' : username }),
      });
      assert.equal(res.status, 200, `Login falló para ${username}`);
      cookies[username] = res.headers.get('set-cookie')?.split(';')[0] || '';
    }
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (fs.existsSync(tempDbPath)) {
      fs.rmSync(tempDbPath, { force: true });
    }
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'CRÍTICO: server_db.json físico no debe ser modificado por estas pruebas'
    );
  });

  async function getQualification(roundId: string, cookie?: string): Promise<{ status: number; body: any }> {
    const res = await fetch(`${baseUrl}/api/rounds/${roundId}/qualification`, {
      headers: cookie ? { Cookie: cookie } : {},
    });
    const text = await res.text();
    let body: any = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    return { status: res.status, body };
  }

  test('el admin recibe 200 con la cualificación de una ronda publicada', async () => {
    const { status, body } = await getQualification(PUBLISHED_ROUND_ID, cookies['admin']);

    assert.equal(status, 200);
    assert.equal(body.roundId, PUBLISHED_ROUND_ID);
    assert.equal(body.roundStatus, 'published');
    assert.equal(body.frozen, true);
    assert.ok(body.qualification);
    assert.equal(body.qualification.qualifiedCount, 1);
    assert.deepEqual(body.qualification, buildFrozenRecord(PUBLISHED_ROUND_ID));
  });

  test('el superadmin recibe 200 con la cualificación de una ronda publicada', async () => {
    const { status, body } = await getQualification(PUBLISHED_ROUND_ID, cookies['superadmin']);

    assert.equal(status, 200);
    assert.equal(body.frozen, true);
    assert.ok(body.qualification);
    assert.deepEqual(body.qualification, buildFrozenRecord(PUBLISHED_ROUND_ID));
  });

  test('el admin también recibe 200 en una ronda NO publicada (la derivación es de mesa de control)', async () => {
    const { status, body } = await getQualification(OPEN_ROUND_ID, cookies['admin']);

    assert.equal(status, 200);
    assert.equal(body.roundStatus, 'scoring');
    assert.equal(body.frozen, false);
    assert.ok(body.derived, 'Sin registro congelado se expone la derivación.');
    assert.equal(body.derived.qualifiedCount, 1);
    assert.equal(body.derived.assignments.find((a: any) => a.dancerId === 'dan-1')?.isQualified, true);
    assert.equal(body.derived.assignments.find((a: any) => a.dancerId === 'dan-2')?.isQualified, false);
    /*
     * En una ronda NO publicada el endpoint devuelve la DERIVACIÓN en `derived`
     * y la replica en `qualification` (`frozen || derived || null`). El flag
     * `frozen: false` es lo que distingue la derivación viva de un registro
     * congelado; no se confunden.
     */
    assert.equal(body.frozen, false);
    /*
     * `qualification` es SIEMPRE el registro congelado (o null). La derivación
     * viva viaja en `derived`, para que nadie lea un cálculo en vivo como si
     * fuera la decisión oficial (GATE-C del contrato).
     */
    assert.equal(body.qualification, null);
    assert.ok(body.derived);
  });

  test('un juez del panel recibe 403 en una ronda NO publicada y la respuesta no filtra la clasificación', async () => {
    const { status, body } = await getQualification(OPEN_ROUND_ID, cookies['juez1']);

    assert.equal(status, 403);
    assert.ok(typeof body.error === 'string' && body.error.length > 0);
    assert.equal(body.qualification, undefined, 'La respuesta 403 no debe incluir la clasificación.');
    assert.equal(body.derived, undefined);
    assert.equal(body.assignments, undefined);
    assert.equal(JSON.stringify(body).includes('isQualified'), false);
  });

  test('un juez FUERA del panel recibe 403 en una ronda publicada y la respuesta no filtra la clasificación', async () => {
    const { status, body } = await getQualification(PUBLISHED_ROUND_ID, cookies['juezfuera']);

    assert.equal(status, 403);
    assert.ok(typeof body.error === 'string' && body.error.length > 0);
    assert.equal(body.qualification, undefined);
    assert.equal(body.derived, undefined);
    assert.equal(JSON.stringify(body).includes('isQualified'), false);
  });

  test('un juez del panel recibe 200 en una ronda PUBLICADA con el registro congelado', async () => {
    const { status, body } = await getQualification(PUBLISHED_ROUND_ID, cookies['juez1']);

    assert.equal(status, 200);
    assert.equal(body.frozen, true);
    assert.ok(body.qualification);
    assert.equal(body.qualification.qualifiedCount, 1);
    assert.deepEqual(body.qualification, buildFrozenRecord(PUBLISHED_ROUND_ID));
  });

  test('el otro juez del panel también recibe 200 en la ronda publicada', async () => {
    const { status, body } = await getQualification(PUBLISHED_ROUND_ID, cookies['juez2']);

    assert.equal(status, 200);
    assert.equal(body.frozen, true);
    assert.ok(body.qualification);
  });

  test('una ronda inexistente responde 404 para cualquier actor autenticado', async () => {
    for (const username of ['admin', 'superadmin', 'juez1', 'juezfuera']) {
      const { status, body } = await getQualification(MISSING_ROUND_ID, cookies[username]);
      assert.equal(status, 404, `La ronda inexistente debe responder 404 para ${username}.`);
      assert.ok(typeof body.error === 'string' && body.error.length > 0);
      assert.equal(body.qualification, undefined);
    }
  });

  test('una petición sin sesión responde 401 y no expone la clasificación', async () => {
    const { status, body } = await getQualification(PUBLISHED_ROUND_ID);

    assert.equal(status, 401);
    assert.equal(body.qualification, undefined);
    assert.equal(JSON.stringify(body).includes('isQualified'), false);
  });
});
