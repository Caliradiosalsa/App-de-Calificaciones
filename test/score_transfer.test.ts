import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp, ServerDatabaseState } from '../server.ts';
import { computeFileHash } from '../src/server/persistence.ts';
import { INITIAL_CATEGORIES, INITIAL_CRITERIA, INITIAL_DANCERS } from '../src/types/scoring.ts';
import { hashPassword } from '../src/server/auth.ts';

/**
 * P0-3: el servidor exige el conjunto EXACTO de criterios activos de la rúbrica.
 * Estas pruebas fijan notas y promedios, no la forma de la rúbrica: se completan los
 * criterios que falten con la media de los enviados para no alterar el promedio.
 */
const withFullRubric = (partial: Record<string, number>): Record<string, number> => {
  const values = Object.values(partial);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const fill = Math.round(mean * 100) / 100;
  const result: Record<string, number> = {};
  for (const criterion of INITIAL_CRITERIA) {
    const alias = criterion.id.replace(/^crit-(\d+)$/, 'crit$1');
    result[criterion.id] = partial[criterion.id] ?? partial[alias] ?? fill;
  }
  return result;
};


/**
 * Trasladar una calificación a otro participante (Decisión A).
 *
 * El caso real: el juez 3 calificó por error al artista 8, que estaba marcado como no
 * presentado. La mesa de control traslada esa nota al artista 9, que es al que todos los
 * demás están calificando.
 *
 * Lo que este archivo protege, en orden de importancia:
 *
 *  1. LA AUTORÍA NO SE TRANSFIERE. El traslado mueve la ubicación, nunca el autor.
 *  2. DECISIÓN A: el reintento del juez no resucita la nota trasladada. Sin esto, un
 *     dispositivo con la operación en su cola local deshace el traslado al reconectar.
 *  3. No se pisa nada en silencio: destino ocupado, modalidad distinta y destino ausente
 *     se rechazan.
 *  4. Queda asentado en la auditoría con las dos instantáneas.
 */

const JUEZ = 'usr-juez-1';
const JUEZ_PASS = 'juez1';

function createTestDatabaseState(): ServerDatabaseState {
  const cats = INITIAL_CATEGORIES.map((c) => ({
    ...c,
    modalities: c.modalities.map((m) =>
      m.id === 'mod-urb-1' ? { ...m, assignedJudgeIds: [JUEZ], roundType: 'final' as const } : m
    ),
  }));

  return {
    competition: { minScore: 5.0, maxScore: 10.0 },
    users: [
      { id: 'usr-admin', username: 'admin', name: 'Control', role: 'admin', passwordHash: hashPassword('admin') },
      { id: 'usr-superadmin', username: 'super', name: 'Super', role: 'superadmin', passwordHash: hashPassword('super') },
      { id: JUEZ, username: JUEZ_PASS, name: 'Juez 1', role: 'judge', judgeIndex: 1, passwordHash: hashPassword(JUEZ_PASS) },
    ],
    categories: cats,
    criteria: INITIAL_CRITERIA,
    dancers: INITIAL_DANCERS,
    scores: [],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    auditLog: [],
    version: 1,
  };
}

/**
 * Devuelve un par de participantes LIBRES de mod-urb-1.
 *
 * Cada prueba necesita los suyos: el destino queda ocupado tras un traslado, y reutilizar
 * el mismo par haría que la prueba siguiente chocara con la anterior en vez de medir lo
 * que dice medir.
 */
function pickPair(state: ServerDatabaseState, offset: number): { from: string; to: string } {
  const cat = state.categories.find((c) => c.modalities.some((m) => m.id === 'mod-urb-1'))!;
  const inMod = state.dancers.filter((d) => d.categoryId === cat.id && d.modalityId === 'mod-urb-1');
  assert.ok(
    inMod.length >= offset + 2,
    `El fixture necesita al menos ${offset + 2} participantes en la modalidad`
  );
  return { from: inMod[offset].id, to: inMod[offset + 1].id };
}

describe('Traslado de calificación a otro participante (Decisión A)', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;
  let server: http.Server;
  let app: ReturnType<typeof createApp>;
  let tempDbPath: string;
  let baseUrl: string;

  const login = async (username: string) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: username }),
    });
    assert.equal(res.status, 200, `login ${username}`);
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  };

  const submit = async (cookie: string, body: Record<string, unknown>, key?: string) => {
    const res = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        ...(key ? { 'X-Idempotency-Key': key } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  const transfer = async (cookie: string, body: Record<string, unknown>) => {
    const res = await fetch(`${baseUrl}/api/scores/transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  const state = async (cookie: string) =>
    (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookie } })).json();

  before(async () => {
    initialOfficialDbHash = computeFileHash(officialDbPath);
    tempDbPath = path.join(os.tmpdir(), `test_transfer_${Date.now()}.json`);
    fs.writeFileSync(tempDbPath, JSON.stringify(createTestDatabaseState(), null, 2), 'utf-8');
    app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  });

  after(async () => {
    if (server) {
      (server as any).closeAllConnections?.();
      (server as any).closeIdleConnections?.();
      server.unref?.();
      server.close();
    }
    if (fs.existsSync(tempDbPath)) {
      try { fs.unlinkSync(tempDbPath); } catch {}
    }
    assert.equal(computeFileHash(officialDbPath), initialOfficialDbHash, 'server_db.json intacto');
    await new Promise((r) => setTimeout(r, 50));
  });

  it('1. El juez NO puede trasladar (403): es operación de mesa de control', async () => {
    const judge = await login(JUEZ_PASS);
    const s = await state(judge);
    const { from } = pickPair(s, 0);
    const res = await transfer(judge, { scoreId: 'nope', targetDancerId: from, reason: 'x' });
    assert.equal(res.status, 403);
  });

  it('2. Motivo obligatorio', async () => {
    const admin = await login('admin');
    const s = await state(admin);
    const { from, to } = pickPair(s, 0);
    const sc = await submit(await login(JUEZ_PASS), {
      dancerId: from, criteriaScores: withFullRubric({ 'crit-1': 8 }), penalty: 0, totalCriteria: 8, finalScore: 8,
    });
    const res = await transfer(admin, { scoreId: sc.data.score.id, targetDancerId: to, reason: '   ' });
    assert.equal(res.status, 400, 'Sin motivo no se mueve nada');
  });

  it('3. Trasladar mueve la nota y CONSERVA la autoría del juez', async () => {
    const admin = await login('admin');
    const judge = await login(JUEZ_PASS);
    const s = await state(admin);
    const { from, to } = pickPair(s, 0);

    const sc = await submit(judge, {
      dancerId: from, criteriaScores: withFullRubric({ 'crit-1': 7.5, 'crit-2': 7.5 }),
      penalty: 0, totalCriteria: 7.5, finalScore: 7.5, expectedRevision: 0,
    });
    assert.equal(sc.status, 200);

    const res = await transfer(admin, {
      scoreId: sc.data.score.id, targetDancerId: to, reason: 'El 8 no se presentó; todos calificaron al 9.',
    });
    assert.equal(res.status, 200, res.data?.error);

    const after = await state(admin);
    assert.ok(!after.scores.some((x: any) => x.dancerId === from), 'La nota sale del origen');
    const moved = after.scores.find((x: any) => x.dancerId === to);
    assert.ok(moved, 'La nota aparece en el destino');
    assert.equal(moved.judgeId, JUEZ, 'LA AUTORÍA SIGUE SIENDO DEL JUEZ');
    assert.equal(moved.finalScore, 7.5, 'El valor no cambia');
  });

  it('4. DECISIÓN A: el reintento del juez NO resucita la nota trasladada', async () => {
    const admin = await login('admin');
    const judge = await login(JUEZ_PASS);
    const s = await state(admin);
    const { from, to } = pickPair(s, 2);

    const key = `score_origen_${Date.now()}`;
    const sc = await submit(judge, {
      dancerId: from, criteriaScores: withFullRubric({ 'crit-1': 9 }), penalty: 0, totalCriteria: 9, finalScore: 9,
    }, key);
    assert.equal(sc.status, 200);

    const tr = await transfer(admin, {
      scoreId: sc.data.score.id, targetDancerId: to, reason: 'Traslado de prueba con reintento.',
    });
    assert.equal(tr.status, 200);

    // El juez, con su cola local, reenvía la MISMA clave de idempotencia.
    const replay = await submit(judge, {
      dancerId: from, criteriaScores: withFullRubric({ 'crit-1': 9 }), penalty: 0, totalCriteria: 9, finalScore: 9,
    }, key);

    assert.equal(replay.status, 409, 'El reintento debe ser rechazado, no re-aplicado');
    const after = await state(admin);
    assert.ok(
      !after.scores.some((x: any) => x.dancerId === from),
      'CRÍTICO: la nota trasladada no debe reaparecer en el origen'
    );
    assert.equal(
      after.scores.filter((x: any) => x.dancerId === to && x.judgeId === JUEZ).length,
      1,
      'Debe quedar exactamente UNA nota en el destino'
    );
  });

  it('5. Destino ya ocupado por ese juez → 409, no se pisa en silencio', async () => {
    const admin = await login('admin');
    const judge = await login(JUEZ_PASS);
    const s = await state(admin);
    const inMod = s.dancers.filter((d: any) => d.categoryId === s.categories.find((c: any) => c.modalities.some((m: any) => m.id === 'mod-urb-1')).id && d.modalityId === 'mod-urb-1');
    const a = inMod[4].id, b = inMod[5].id;

    const sa = await submit(judge, { dancerId: a, criteriaScores: withFullRubric({ 'crit-1': 7 }), penalty: 0, totalCriteria: 7, finalScore: 7, expectedRevision: 0 });
    await submit(judge, { dancerId: b, criteriaScores: withFullRubric({ 'crit-1': 8 }), penalty: 0, totalCriteria: 8, finalScore: 8, expectedRevision: 0 });

    const res = await transfer(admin, { scoreId: sa.data.score.id, targetDancerId: b, reason: 'Intento de pisar.' });
    assert.equal(res.status, 409, 'No debe sobrescribir la nota existente');

    const after = await state(admin);
    const atB = after.scores.find((x: any) => x.dancerId === b);
    assert.equal(atB.finalScore, 8, 'La nota del destino queda intacta');
  });

  it('6. Destino marcado como ausente → se rechaza (revertir ausencia es otra decisión)', async () => {
    const admin = await login('admin');
    const judge = await login(JUEZ_PASS);
    const s = await state(admin);
    const inMod = s.dancers.filter((d: any) => d.categoryId === s.categories.find((c: any) => c.modalities.some((m: any) => m.id === 'mod-urb-1')).id && d.modalityId === 'mod-urb-1');
    const src = inMod[6].id, absent = inMod[7].id;

    // El juez marca al destino como no presentado.
    const ab = await submit(judge, { dancerId: absent, criteriaScores: {}, penalty: 0, totalCriteria: 0, finalScore: 0, didNotShow: true });
    assert.equal(ab.status, 200);

    const sc = await submit(judge, { dancerId: src, criteriaScores: withFullRubric({ 'crit-1': 7 }), penalty: 0, totalCriteria: 7, finalScore: 7, expectedRevision: 0 });
    const res = await transfer(admin, { scoreId: sc.data.score.id, targetDancerId: absent, reason: 'Traslado a ausente.' });
    assert.equal(res.status, 400, 'No trasladar hacia un ausente');
  });

  it('7. Trasladar entre modalidades distintas → 400', async () => {
    const admin = await login('admin');
    const judge = await login(JUEZ_PASS);
    const s = await state(admin);
    const modCat = s.categories.find((c: any) => c.modalities.some((m: any) => m.id === 'mod-urb-1'));
    // Otra categoría CON participantes: sin ellos el traslado entre mesas no se puede probar.
    const otherCat = s.categories.find(
      (c: any) => c.id !== modCat.id && s.dancers.some((d: any) => d.categoryId === c.id)
    );
    assert.ok(otherCat, 'El fixture necesita una segunda categoría con participantes');
    const otherMod = otherCat.modalities.find(
      (m: any) => s.dancers.some((d: any) => d.modalityId === m.id)
    )!;
    const other = s.dancers.find((d: any) => d.modalityId === otherMod.id);
    assert.ok(other, 'Debe existir un participante en la otra modalidad');
    const src = s.dancers.find((d: any) => d.categoryId === modCat.id && d.modalityId === 'mod-urb-1');

    const sc = await submit(judge, { dancerId: src.id, criteriaScores: withFullRubric({ 'crit-1': 7 }), penalty: 0, totalCriteria: 7, finalScore: 7, expectedRevision: 0 });
    const res = await transfer(admin, { scoreId: sc.data.score.id, targetDancerId: other.id, reason: 'Cambio de modalidad.' });
    assert.equal(res.status, 400, 'No mezclar mesas distintas');
  });

  it('8. Trasladar al mismo participante → 400', async () => {
    const admin = await login('admin');
    const judge = await login(JUEZ_PASS);
    const s = await state(admin);
    const { from } = pickPair(s, 8);
    const sc = await submit(judge, { dancerId: from, criteriaScores: withFullRubric({ 'crit-1': 7 }), penalty: 0, totalCriteria: 7, finalScore: 7, expectedRevision: 0 });
    const res = await transfer(admin, { scoreId: sc.data.score.id, targetDancerId: from, reason: 'No-op.' });
    assert.equal(res.status, 400);
  });

  it('9. El traslado queda asentado en la auditoría con ambas instantáneas', async () => {
    const admin = await login('admin');
    const judge = await login(JUEZ_PASS);
    const s = await state(admin);
    const inMod = s.dancers.filter((d: any) => d.categoryId === s.categories.find((c: any) => c.modalities.some((m: any) => m.id === 'mod-urb-1')).id && d.modalityId === 'mod-urb-1');
    const src = inMod[8].id, dst = inMod[9].id;

    const sc = await submit(judge, { dancerId: src, criteriaScores: withFullRubric({ 'crit-1': 6.5 }), penalty: 0, totalCriteria: 6.5, finalScore: 6.5, expectedRevision: 0 });
    const tr = await transfer(admin, { scoreId: sc.data.score.id, targetDancerId: dst, reason: 'Motivo documentado.' });
    assert.equal(tr.status, 200, tr.data?.error);

    const log = await (await fetch(`${baseUrl}/api/audit`, { headers: { Cookie: admin } })).json();
    const entry = log.entries.find((e: any) => e.action === 'score_reassigned');
    assert.ok(entry, 'Debe existir asiento score_reassigned');
    assert.equal(entry.userId, 'usr-admin', 'Quien traslada es la mesa de control');
    assert.equal(entry.previousValue.dancerId, src, 'Se asienta el origen');
    assert.equal(entry.newValue.dancerId, dst, 'Se asienta el destino');
    assert.equal(entry.newValue.originalJudgeId, JUEZ, 'La autoría original viaja en el asiento');
    assert.match(entry.details, /Motivo documentado/, 'El motivo queda escrito');
  });
});