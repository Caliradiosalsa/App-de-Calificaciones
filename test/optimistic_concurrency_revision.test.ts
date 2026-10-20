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
 * P0-3: el servidor exige el conjunto EXACTO de criterios activos. Este archivo prueba
 * concurrencia, no la rúbrica, así que envía los 10 criterios con la misma nota.
 */
const fullCriteria = (value: number): Record<string, number> =>
  Object.fromEntries(INITIAL_CRITERIA.map((c) => [c.id, value]));

/**
 * Control de concurrencia optimista por calificación.
 *
 * Cada nota lleva una `revision` que el servidor incrementa en cada cambio. El cliente la
 * reenvía como `expectedRevision`. La regla es:
 *
 * - Desfase de revisión con la versión vigente siendo una CORRECCIÓN ADMINISTRATIVA
 *   -> 409. Ahí otro actor (mesa de control) cambió la nota deliberadamente y nadie
 *      debe pisarlo en silencio.
 * - Desfase de revisión sin corrección administrativa -> se acepta. La nota la escribió
 *   el mismo juez (su propio envío anterior que no había sincronizado), así que es su
 *   nota y no hay tercero en conflicto.
 *
 * Este archivo cubre esa distinción, que antes no tenía ninguna prueba.
 */

function createTestDatabaseState(): ServerDatabaseState {
  const categoriesWithAssignedJudges = INITIAL_CATEGORIES.map((c) => ({
    ...c,
    modalities: c.modalities.map((m) =>
      m.id === 'mod-urb-1'
        ? { ...m, assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'], roundType: 'final' as const }
        : m
    ),
  }));

  return {
    competition: { minScore: 5.0, maxScore: 10.0 },
    users: [
      { id: 'usr-admin', username: 'admin', name: 'Administrador', role: 'admin', passwordHash: hashPassword('admin') },
      { id: 'usr-superadmin', username: 'superadmin', name: 'Super Admin', role: 'superadmin', passwordHash: hashPassword('superadmin') },
      { id: 'usr-juez-1', username: 'juez1', name: 'Juez 1 - Técnica', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('juez1') },
      { id: 'usr-juez-2', username: 'juez2', name: 'Juez 2 - Musicalidad', role: 'judge', judgeIndex: 2, passwordHash: hashPassword('juez2') },
    ],
    categories: categoriesWithAssignedJudges,
    criteria: INITIAL_CRITERIA,
    dancers: INITIAL_DANCERS,
    scores: [],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    version: 1,
  };
}

describe('Concurrencia optimista: revisión por calificación', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;
  let server: http.Server;
  let app: ReturnType<typeof createApp>;
  let tempDbPath: string;
  let baseUrl: string;

  const judgeCookie = async (username: string) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: username }),
    });
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  };

  const submitScore = async (
    cookie: string,
    body: Record<string, unknown>,
    idempotencyKey?: string
  ) => {
    const res = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  before(async () => {
    initialOfficialDbHash = computeFileHash(officialDbPath);

    tempDbPath = path.join(
      os.tmpdir(),
      `test_revision_db_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
    );
    fs.writeFileSync(tempDbPath, JSON.stringify(createTestDatabaseState(), null, 2), 'utf-8');

    app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as any;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      // No se espera el cierre: las conexiones keep-alive de undici lo bloquearían
      // indefinidamente y dejarían el proceso colgado al terminar las pruebas.
      (server as any).closeAllConnections?.();
      server.unref?.();
      server.unref?.();
    server.close();
    }
    if (fs.existsSync(tempDbPath)) {
      try { fs.unlinkSync(tempDbPath); } catch {}
    }
    // La base oficial nunca debe haber sido tocada por esta suite.
    const finalHash = computeFileHash(officialDbPath);
    assert.equal(finalHash, initialOfficialDbHash, 'server_db.json oficial no debe modificarse');
  });

  it('1. Una calificación nueva nace con revision 1', async () => {
    const cookie = await judgeCookie('juez1');
    const res = await submitScore(cookie, {
      dancerId: 'dan-1',
      criteriaScores: fullCriteria(7.0),
      penalty: 0,
      totalCriteria: 7.0,
      finalScore: 7.0,
      expectedRevision: 0,
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.score.revision, 1, 'La primera escritura debe iniciar en revisión 1');
  });

  it('2. expectedRevision coincidente avanza la revisión (camino normal)', async () => {
    const cookie = await judgeCookie('juez1');
    const res = await submitScore(cookie, {
      dancerId: 'dan-1',
      criteriaScores: fullCriteria(8.0),
      penalty: 0,
      totalCriteria: 8.0,
      finalScore: 8.0,
      expectedRevision: 1,
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.score.revision, 2);
    assert.equal(res.data.score.finalScore, 8.0);
  });

  it('3. Desfase de revisión SIN corrección administrativa se acepta (resync offline del propio juez)', async () => {
    const cookie = await judgeCookie('juez1');
    // El cliente quedó atrás en rev 1, pero la nota vigente (rev 2) la escribió el mismo
    // juez. No hay tercero: debe aceptarse, no bloquear el torneo.
    const res = await submitScore(cookie, {
      dancerId: 'dan-1',
      criteriaScores: fullCriteria(9.0),
      penalty: 0,
      totalCriteria: 9.0,
      finalScore: 9.0,
      expectedRevision: 1,
    });

    assert.equal(res.status, 200, 'No debe rechazar el resync del propio juez');
    assert.equal(res.data.score.revision, 3);
    assert.equal(res.data.score.finalScore, 9.0);
  });

  it('4. Tras una corrección administrativa, un desfase de revisión SÍ produce 409', async () => {
    const judge = await judgeCookie('juez1');
    const admin = await judgeCookie('admin');

    // Primero dejamos la nota del juez en una revisión conocida.
    const base = await submitScore(judge, {
      dancerId: 'dan-2',
      criteriaScores: fullCriteria(7.5),
      penalty: 0,
      totalCriteria: 7.5,
      finalScore: 7.5,
      expectedRevision: 0,
    });
    assert.equal(base.status, 200);
    const revisionBeforeAdmin = base.data.score.revision;

    // La mesa de control corrige la nota: ahora la versión vigente es de admin.
    const adminCorrection = await fetch(`${baseUrl}/api/scores/${base.data.score.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({
        criteriaScores: fullCriteria(6.0),
        penalty: 0,
        totalCriteria: 6.0,
        finalScore: 6.0,
        administrativeCorrectionReason: 'Corrección de mesa de control: doble deduction aplicada.',
      }),
    });
    assert.equal(adminCorrection.status, 200, 'El admin debe poder corregir');

    // El juez, con una copia obsoleta, intenta guardar: debe recibir 409.
    const stale = await submitScore(judge, {
      dancerId: 'dan-2',
      criteriaScores: fullCriteria(9.5),
      penalty: 0,
      totalCriteria: 9.5,
      finalScore: 9.5,
      expectedRevision: revisionBeforeAdmin,
    });

    assert.equal(stale.status, 409, 'No debe pisar en silencio una corrección administrativa');
    assert.equal(stale.data.conflict?.scope, 'score_revision');
    assert.equal(stale.data.conflict?.expectedRevision, revisionBeforeAdmin);
    assert.ok(stale.data.conflict?.currentScore, 'El 409 debe devolver la versión vigente');
    assert.equal(stale.data.conflict?.currentScore.finalScore, 6.0);
    assert.ok(stale.data.conflict?.attemptedScore, 'El 409 debe devolver lo que se intentó guardar');
  });

  it('5. El 409 NO modifica la calificación existente', async () => {
    const judge = await judgeCookie('juez1');
    const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: judge } });
    const state = await stateRes.json();

    const dan2 = state.scores.find((s: any) => s.dancerId === 'dan-2' && s.judgeId === 'usr-juez-1');
    assert.ok(dan2, 'La nota debe seguir existiendo');
    assert.equal(dan2.finalScore, 6.0, 'La corrección administrativa debe seguir vigente');
    assert.ok(dan2.isAdministrativeCorrection, 'Debe conservar la marca de corrección administrativa');
    assert.equal(dan2.judgeId, 'usr-juez-1', 'La autoría sigue siendo del juez, no del admin');
  });

  it('6. expectedRevision mayor que 0 sobre una nota inexistente produce 409 score_missing', async () => {
    const cookie = await judgeCookie('juez2');
    const res = await submitScore(cookie, {
      dancerId: 'dan-noventa-y-9',
      criteriaScores: fullCriteria(8.0),
      penalty: 0,
      totalCriteria: 8.0,
      finalScore: 8.0,
      expectedRevision: 5,
    });

    // O bien 409 (el servidor dice que no existe), o bien 400/404 si el participante no existe.
    // Lo relevante es que NO se cree nada.
    assert.ok([400, 404, 409].includes(res.status), `Status inesperado: ${res.status}`);
    assert.ok(!res.data?.success, 'No debe reportar éxito');
  });

  it('7. Sin expectedRevision el comportamiento antiguo se conserva (retrocompatible)', async () => {
    const cookie = await judgeCookie('juez2');
    const first = await submitScore(cookie, {
      dancerId: 'dan-3',
      criteriaScores: fullCriteria(7.0),
      penalty: 0,
      totalCriteria: 7.0,
      finalScore: 7.0,
    });
    assert.equal(first.status, 200);

    // Sin expectedRevision, una actualización directa debe aceptarse (compatibilidad).
    const second = await submitScore(cookie, {
      dancerId: 'dan-3',
      criteriaScores: fullCriteria(7.5),
      penalty: 0,
      totalCriteria: 7.5,
      finalScore: 7.5,
    });
    assert.equal(second.status, 200, 'Sin expectedRevision debe continuar funcionando');
    assert.ok(second.data.score.revision >= 2);
  });

  it('8. La revisión persiste y sobrevive a reiniciar el servidor', async () => {
    const judge = await judgeCookie('juez1');

    // Reconstruimos la app apuntando al mismo archivo, como si el servidor reiniciara.
    const before = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: judge } });
    const beforeState = await before.json();
    const dan1Before = beforeState.scores.find((s: any) => s.dancerId === 'dan-1');
    assert.ok(dan1Before, 'dan-1 debe existir');

    (server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));

    app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as any;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const cookieAfter = await judgeCookie('juez1');
    const after = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAfter } });
    const afterState = await after.json();
    const dan1After = afterState.scores.find((s: any) => s.dancerId === 'dan-1');

    assert.ok(dan1After, 'La nota debe sobrevivir al reinicio');
    assert.equal(
      dan1After.revision,
      dan1Before.revision,
      'La revisión debe persistir en disco, no reiniciarse a 0'
    );
  });

  it('9. El estado público expone la revisión para que el cliente pueda usarla', async () => {
    const cookie = await judgeCookie('juez1');
    const res = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookie } });
    const state = await res.json();

    const withRevision = state.scores.filter((s: any) => typeof s.revision === 'number');
    assert.ok(withRevision.length > 0, 'Las calificaciones deben exponer su revisión al cliente');
  });
});