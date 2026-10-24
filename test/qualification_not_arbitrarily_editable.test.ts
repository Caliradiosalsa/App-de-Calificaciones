/**
 * STEP 3F — CUALIFICACIÓN: `isQualified` NO es editable (D2 §7.7, GATE-A)
 *
 * Invariante: la clasificación es un resultado DERIVADO a nivel de ronda
 * (`qualifications[roundId]`), nunca un campo de la nota. Ningún endpoint de
 * nota (`POST /api/scores`, `PUT /api/scores/:id`) puede cambiar quién califica:
 * el registro congelado manda.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { createApp } from '../server.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

const ROUND_ID = 'round-test-not-editable';
const JUDGE_IDS = ['usr-juez-1', 'usr-juez-2'];

function computeMd5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

function buildCleanState(): Record<string, unknown> {
  return {
    version: 1,
    schemaVersion: 3,
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin', active: true },
      { id: 'usr-super', username: 'superadmin', role: 'superadmin', name: 'Super', active: true },
      { id: 'usr-juez-1', username: 'juez1', role: 'judge', name: 'Juez Uno', active: true },
      { id: 'usr-juez-2', username: 'juez2', role: 'judge', name: 'Juez Dos', active: true },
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
            assignedJudgeIds: [...JUDGE_IDS],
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
      { id: 'dan-3', name: 'Participante 3', categoryId: 'cat-salsa', modalityId: 'mod-on1', bibNumber: '103' },
    ],
    rounds: [],
    roundSnapshots: {},
    qualifications: {},
    scores: [],
    podiumVotes: [],
    debateMessages: [],
    auditLog: [],
  };
}

interface QualificationPayload {
  roundId: string;
  roundStatus: string;
  frozen: boolean;
  qualification: {
    qualifiedCount: number;
    tieAtCut: boolean;
    assignments: { dancerId: string; rank: number; isQualified: boolean }[];
  } | null;
  derived: {
    qualifiedCount: number;
    tieAtCut: boolean;
    assignments: { dancerId: string; rank: number; isQualified: boolean }[];
  } | null;
}

describe('STEP 3F — CUALIFICACIÓN: `isQualified` no es editable (D2)', () => {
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
      `danza_3f_qual_not_editable_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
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

  async function login(username: string, password = username): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200, `Login falló para ${username}`);
    const cookie = res.headers.get('set-cookie')?.split(';')[0] || '';
    cookies[username] = cookie;
    return cookie;
  }

  async function postJson(pathname: string, cookie: string, body: unknown): Promise<Response> {
    return fetch(`${baseUrl}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
  }

  async function putJson(pathname: string, cookie: string, body: unknown): Promise<Response> {
    return fetch(`${baseUrl}${pathname}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
  }

  async function getQualification(cookie: string): Promise<QualificationPayload> {
    const res = await fetch(`${baseUrl}/api/rounds/${ROUND_ID}/qualification`, {
      headers: { Cookie: cookie },
    });
    assert.equal(res.status, 200);
    return (await res.json()) as QualificationPayload;
  }

  /** Prepara una ronda abierta con 3 participantes y 1 cupo de avance. */
  async function prepareOpenRound(): Promise<void> {
    const admin = await login('admin');
    await login('juez1');
    await login('juez2');

    const createRes = await postJson('/api/rounds', admin, {
      id: ROUND_ID,
      modalityId: 'mod-on1',
      name: 'Ronda de clasificación',
      type: 'preliminary',
      qualifyingSlots: 1,
      judgePanel: {
        assignedJudgeIds: [...JUDGE_IDS],
        quorum: { mode: 'minimum_count', minJudgeCount: JUDGE_IDS.length },
      },
    });
    assert.equal(createRes.status, 201);

    const openRes = await postJson(`/api/rounds/${ROUND_ID}/open`, admin, {});
    assert.equal(openRes.status, 200);

    const values: Record<string, number> = { 'dan-1': 9, 'dan-2': 8, 'dan-3': 7 };
    for (const judgeId of JUDGE_IDS) {
      const cookie = judgeId === 'usr-juez-1' ? cookies['juez1'] : cookies['juez2'];
      for (const [dancerId, value] of Object.entries(values)) {
        const res = await postJson('/api/scores', cookie, {
          dancerId,
          roundId: ROUND_ID,
          criteriaScores: { 'crit-tecnica': value, 'crit-sabor': value },
        });
        assert.equal(res.status, 200, `La nota de ${dancerId} por ${judgeId} debe aceptarse.`);
      }
    }
  }

  test('un juez no puede declarar `isQualified` al enviar su nota: la clasificación no cambia', async () => {
    await prepareOpenRound();

    const before = await getQualification(cookies['admin']);
    assert.ok(before.derived, 'La ronda abierta expone una derivación.');
    assert.equal(before.derived.qualifiedCount, 1);
    assert.equal(before.derived.assignments.find((a) => a.dancerId === 'dan-1')?.isQualified, true);
    assert.equal(before.derived.assignments.find((a) => a.dancerId === 'dan-3')?.isQualified, false);

    // El juez intenta declararse clasificado a sí mismo (dan-3 no califica).
    const res = await postJson('/api/scores', cookies['juez2'], {
      dancerId: 'dan-3',
      roundId: ROUND_ID,
      isQualified: true,
      criteriaScores: { 'crit-tecnica': 7, 'crit-sabor': 7 },
    });
    assert.equal(res.status, 200);

    /*
     * La nota PERSISTIDA no debe contener el campo `isQualified`: la clasificación
     * es un resultado derivado a nivel de ronda y nunca vive en la nota del juez.
     */
    const stateAfter = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookies['admin'] } });
    const persisted = ((await stateAfter.json()) as {
      scores: Record<string, unknown>[];
    }).scores.find((s) => s.dancerId === 'dan-3' && s.judgeId === 'usr-juez-2');
    assert.ok(persisted, 'La nota de dan-3 del juez 2 debe existir.');
    assert.equal(
      'isQualified' in persisted,
      false,
      'La nota persistida no puede contener `isQualified` (D2/ADR-3F-002).'
    );

    const after = await getQualification(cookies['admin']);
    assert.ok(after.derived);
    assert.deepEqual(
      after.derived.assignments,
      before.derived.assignments,
      'La clasificación NO cambia por un `isQualified` enviado en la nota.'
    );
    assert.equal(after.derived.qualifiedCount, 1);
    assert.equal(after.derived.assignments.find((a) => a.dancerId === 'dan-3')?.isQualified, false);
  });

  test('PUT /api/scores/:id tampoco puede cambiar la clasificación', async () => {
    const before = await getQualification(cookies['admin']);
    assert.ok(before.derived);

    // La nota de dan-3 por juez1.
    const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookies['admin'] } });
    assert.equal(stateRes.status, 200);
    const state = (await stateRes.json()) as {
      scores: { id: string; dancerId: string; judgeId: string }[];
    };
    const target = state.scores.find((s) => s.dancerId === 'dan-3' && s.judgeId === 'usr-juez-1');
    assert.ok(target, 'Debe existir la nota de dan-3 del juez 1.');

    /*
     * La corrección usa un valor que SÍ alteraría el ranking (10 en vez de 7): si la
     * clasificación se derivase de la nota, dan-3 pasaría a clasificar. La
     * clasificación NO cambia porque depende de la configuración congelada y del
     * ranking canónico de la ronda, no de un campo que el cliente pueda inyectar.
     */
    const res = await putJson(`/api/scores/${target.id}`, cookies['admin'], {
      isQualified: true,
      administrativeCorrectionReason: 'Intento de forzar la clasificación desde la mesa de control',
      criteriaScores: { 'crit-tecnica': 10, 'crit-sabor': 10 },
    });
    assert.equal(res.status, 200, 'La corrección administrativa se acepta; lo que no puede es alterar la clasificación.');

    const after = await getQualification(cookies['admin']);
    assert.ok(after.derived);
    /*
     * La corrección de nota SÍ mueve el RANKING (dan-3 pasa al puesto 2): eso es
     * exactamente lo que hace una corrección. Lo que NO puede cambiar es la
     * CLASIFICACIÓN: el conjunto de clasificados lo decide la configuración
     * congelada y el corte, nunca un campo enviado por el cliente.
     */
    const qualifiedBefore = before.derived.assignments
      .filter((a) => a.isQualified)
      .map((a) => a.dancerId)
      .sort();
    const qualifiedAfter = after.derived.assignments
      .filter((a) => a.isQualified)
      .map((a) => a.dancerId)
      .sort();
    assert.deepEqual(
      qualifiedAfter,
      qualifiedBefore,
      'La corrección de nota NO puede alterar el conjunto de clasificados.'
    );
    assert.equal(after.derived.qualifiedCount, 1);
    assert.equal(after.derived.assignments.find((a) => a.dancerId === 'dan-3')?.isQualified, false);
    assert.equal(
      after.derived.assignments.find((a) => a.dancerId === 'dan-3')?.rank,
      2,
      'La corrección sí mueve el ranking canónico (efecto legítimo de una corrección).'
    );

    // La corrección SÍ se registró (motivo, revisión y actor): no es una operación
    // descartada, solo no puede tocar la clasificación.
    const stateAfter = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookies['admin'] } });
    const persisted = ((await stateAfter.json()) as {
      scores: Record<string, unknown>[];
    }).scores.find((s) => s.id === target.id);
    assert.ok(persisted);
    assert.equal(
      'isQualified' in persisted,
      false,
      'La corrección tampoco puede dejar `isQualified` dentro de la nota.'
    );
    assert.equal(persisted.isAdministrativeCorrection, true, 'La corrección quedó registrada como tal.');
    assert.equal(
      (persisted.revision as number) > 1,
      true,
      'La corrección incrementó la revisión de la nota.'
    );
  });

  test('tras publicar, el registro congelado manda: ni una corrección de nota ni un isQualified lo alteran', async () => {
    const admin = cookies['admin'];

    const closeRes = await postJson(`/api/rounds/${ROUND_ID}/close`, admin, {});
    assert.equal(closeRes.status, 200, `El cierre debe prosperar: ${await closeRes.text()}`);

    const finalizeRes = await postJson(`/api/rounds/${ROUND_ID}/finalize`, admin, {});
    assert.equal(finalizeRes.status, 200, `La publicación debe prosperar: ${await finalizeRes.text()}`);

    const published = await getQualification(admin);
    assert.equal(published.frozen, true, 'Al publicar queda un registro congelado.');
    assert.equal(published.derived, null, 'Con registro congelado no se expone una derivación paralela.');
    assert.ok(published.qualification);
    assert.equal(published.qualification.qualifiedCount, 1);
    const frozenAssignments = published.qualification.assignments;
    assert.equal(frozenAssignments.find((a) => a.dancerId === 'dan-3')?.isQualified, false);

    // El mismo intento de forzar la clasificación, ahora sobre la ronda publicada.
    const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: admin } });
    const state = (await stateRes.json()) as {
      scores: { id: string; dancerId: string; judgeId: string }[];
    };
    const target = state.scores.find((s) => s.dancerId === 'dan-3' && s.judgeId === 'usr-juez-1');
    assert.ok(target);

    const putRes = await putJson(`/api/scores/${target.id}`, admin, {
      isQualified: true,
      administrativeCorrectionReason: 'Segundo intento de forzar la clasificación',
      criteriaScores: { 'crit-tecnica': 10, 'crit-sabor': 10 },
    });
    assert.equal(putRes.status, 200);

    const after = await getQualification(admin);
    assert.equal(after.frozen, true);
    assert.equal(after.derived, null);
    assert.ok(after.qualification);
    assert.deepEqual(
      after.qualification.assignments,
      frozenAssignments,
      'El registro congelado manda: la clasificación publicada no se reescribe.'
    );
    assert.equal(after.qualification.qualifiedCount, 1);
    assert.equal(after.qualification.assignments.find((a) => a.dancerId === 'dan-3')?.isQualified, false);
  });
});
