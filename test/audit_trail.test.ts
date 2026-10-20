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
 * P0-3: el servidor exige el conjunto EXACTO de criterios activos. Estos tests no
 * verifican la rúbrica, así que envían la rúbrica inicial completa con la misma nota.
 */
const fullCriteria = (value: number): Record<string, number> =>
  Object.fromEntries(INITIAL_CRITERIA.map((c) => [c.id, value]));

/**
 * Trazabilidad oficial (requisito 9 del contrato de dominio: "Auditoría y Transparencia").
 *
 * Lo que se verifica:
 *  - Cada calificación aceptada deja asiento con autor, rol y sello de tiempo.
 *  - La corrección administrativa deja asiento con su motivo y conserva la autoría del juez.
 *  - Un conflicto 409 deja asiento con AMBAS versiones.
 *  - La resolución del conflicto deja su propio asiento.
 *  - El registro es append-only y sobrevive al reinicio.
 *  - NO se filtra a los jueces: vive tras GET /api/audit, restringido a mesa de control.
 *  - Restaurar la base NO borra la trazabilidad previa.
 *
 * La regresión de credenciales al restaurar tiene su propio archivo aislado:
 * `test/restore_credentials_regression.test.ts`. Aquí no se prueba porque este fixture
 * comparte estado entre pruebas y una prueba que depende del estado que dejó otra no
 * puede afirmar nada sobre un defecto de credenciales.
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
      { id: 'usr-superadmin', username: 'superadmin', name: 'Super Admin', role: 'superadmin', passwordHash: hashPassword('super') },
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
    auditLog: [],
    version: 1,
  };
}

describe('Auditoría: trazabilidad oficial de calificaciones', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;
  let server: http.Server;
  let app: ReturnType<typeof createApp>;
  let tempDbPath: string;
  let baseUrl: string;

  const login = async (username: string, password: string) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200, `login de ${username} debe funcionar`);
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  };

  const submitScore = async (cookie: string, body: Record<string, unknown>) => {
    const res = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  const audit = async (cookie: string, query = '') => {
    const res = await fetch(`${baseUrl}/api/audit${query}`, { headers: { Cookie: cookie } });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  before(async () => {
    initialOfficialDbHash = computeFileHash(officialDbPath);

    tempDbPath = path.join(
      os.tmpdir(),
      `test_audit_db_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
    );
    fs.writeFileSync(tempDbPath, JSON.stringify(createTestDatabaseState(), null, 2), 'utf-8');

    app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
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
    assert.equal(
      computeFileHash(officialDbPath),
      initialOfficialDbHash,
      'server_db.json oficial no debe modificarse'
    );
  });

  it('1. Una calificación aceptada deja asiento con autor, rol y sello de tiempo', async () => {
    const judge = await login('juez1', 'juez1');
    const res = await submitScore(judge, {
      dancerId: 'dan-1',
      criteriaScores: fullCriteria(7.5),
      penalty: 0,
      totalCriteria: 7.5,
      finalScore: 7.5,
      expectedRevision: 0,
    });
    assert.equal(res.status, 200);

    const log = await audit(await login('admin', 'admin'));
    assert.equal(log.status, 200);
    const entry = log.data.entries.find((e: any) => e.action === 'score_submission');
    assert.ok(entry, 'Debe existir una entrada score_submission');
    assert.equal(entry.userId, 'usr-juez-1', 'La autoría es la del juez, no la del servidor');
    assert.equal(entry.userRole, 'judge');
    assert.equal(entry.participantId, 'dan-1');
    assert.ok(entry.timestamp && !Number.isNaN(Date.parse(entry.timestamp)), 'timestamp válido');
    assert.ok(entry.id, 'Cada entrada tiene identificador');
    assert.equal(entry.newValue.finalScore, 7.5);
  });

  it('2. El estado público NO filtra el registro de auditoría', async () => {
    const judge = await login('juez1', 'juez1');
    const res = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: judge } });
    const state = await res.json();

    assert.ok(
      !('auditLog' in state),
      'El log de auditoría no debe viajar en /api/state: solo por GET /api/audit'
    );
  });

  it('3. Un juez NO puede consultar la auditoría', async () => {
    const judge = await login('juez1', 'juez1');
    const res = await audit(judge);
    assert.equal(res.status, 403, 'El endpoint de auditoría es solo de mesa de control');
  });

  it('4. La corrección administrativa deja asiento con motivo y conserva la autoría del juez', async () => {
    const judge = await login('juez1', 'juez1');
    const admin = await login('admin', 'admin');

    const base = await submitScore(judge, {
      dancerId: 'dan-2',
      criteriaScores: fullCriteria(7.0),
      penalty: 0,
      totalCriteria: 7.0,
      finalScore: 7.0,
      expectedRevision: 0,
    });
    assert.equal(base.status, 200);

    const correction = await fetch(`${baseUrl}/api/scores/${base.data.score.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({
        criteriaScores: fullCriteria(6.0),
        penalty: 0,
        totalCriteria: 6.0,
        finalScore: 6.0,
        administrativeCorrectionReason: 'Doble deducción registrada por la mesa de control.',
      }),
    });
    assert.equal(correction.status, 200);

    const log = await audit(admin);
    const entry = log.data.entries.find((e: any) => e.action === 'score_override');
    assert.ok(entry, 'Debe existir una entrada score_override');
    assert.equal(entry.userId, 'usr-admin', 'Quien corrigió es el admin');
    assert.equal(entry.userRole, 'admin');
    assert.match(entry.details, /Doble deducción/, 'El motivo queda registrado');
    assert.equal(
      entry.newValue.originalJudgeId,
      'usr-juez-1',
      'La nota sigue siendo del juez: el admin corrigió, no calificó'
    );
    assert.equal(entry.previousValue.finalScore, 7.0, 'Se conserva el valor anterior');
    assert.equal(entry.newValue.finalScore, 6.0, 'Se registra el valor nuevo');
  });

  it('5. El conflicto 409 deja asiento con ambas versiones', async () => {
    const judge = await login('juez1', 'juez1');

    const conflict = await submitScore(judge, {
      dancerId: 'dan-2',
      criteriaScores: fullCriteria(9.9),
      penalty: 0,
      totalCriteria: 9.9,
      finalScore: 9.9,
      expectedRevision: 1, // obsoleta: el admin ya subió la revisión
    });

    assert.equal(conflict.status, 409, 'Debe rechazarse por conflicto');

    const log = await audit(await login('admin', 'admin'));
    const entry = log.data.entries.find((e: any) => e.action === 'score_conflict_detected');
    assert.ok(entry, 'El conflicto debe dejar rastro aunque no escriba la nota');
    assert.equal(entry.participantId, 'dan-2');
    assert.equal(entry.userId, 'usr-juez-1');
    assert.equal(entry.previousValue.finalScore, 6.0, 'Asienta la versión vigente');
    assert.equal(entry.newValue.finalScore, 9.9, 'Asienta lo que se quiso guardar');
    assert.equal(entry.previousValue.revision, 2);
    assert.equal(entry.newValue.revision, 1);
  });

  it('6. Resolver el conflicto reinscribiendo deja asiento propio', async () => {
    const judge = await login('juez1', 'juez1');

    // Tras el 409 el juez ve la revisión 2 y decide reincribir sobre ella.
    const resolved = await submitScore(judge, {
      dancerId: 'dan-2',
      criteriaScores: fullCriteria(8.0),
      penalty: 0,
      totalCriteria: 8.0,
      finalScore: 8.0,
      expectedRevision: 2,
      // El cliente DEBE marcar que esto resuelve un 409. El servidor no puede deducirlo:
      // un guardado normal posterior al primero lleva el mismo expectedRevision, y
      // etiquetarlo como resolucion hacia que el registro quedara inservible.
      resolvesConflict: true,
    });
    assert.equal(resolved.status, 200);

    const log = await audit(await login('admin', 'admin'));
    const entry = log.data.entries.find((e: any) => e.action === 'score_conflict_resolved');
    assert.ok(entry, 'La resolución del conflicto debe quedar registrada');
    assert.equal(entry.userId, 'usr-juez-1', 'Se ve quién resolvió');
    assert.equal(entry.newValue.finalScore, 8.0);
    assert.match(entry.details, /resolvió un conflicto/, 'La entrada distingue una resolución');
  });

  it('7. El registro es append-only: detección y resolución, en orden cronológico', async () => {
    const log = await audit(await login('admin', 'admin'));
    const forDan2 = log.data.entries
      .filter((e: any) => e.participantId === 'dan-2')
      .reverse(); // a cronológico

    const detectedIdx = forDan2.findIndex((e: any) => e.action === 'score_conflict_detected');
    const resolvedIdx = forDan2.findIndex((e: any) => e.action === 'score_conflict_resolved');
    assert.ok(detectedIdx >= 0 && resolvedIdx >= 0);
    assert.ok(
      detectedIdx < resolvedIdx,
      'La detección debe preceder a la resolución en la cronología'
    );
  });

  it('8. Filtros por action y participantId funcionan', async () => {
    const admin = await login('admin', 'admin');

    const byAction = await audit(admin, '?action=score_override');
    assert.ok(byAction.data.entries.length > 0);
    assert.ok(byAction.data.entries.every((e: any) => e.action === 'score_override'));

    const byParticipant = await audit(admin, '?participantId=dan-2');
    assert.ok(byParticipant.data.entries.every((e: any) => e.participantId === 'dan-2'));

    const limited = await audit(admin, '?limit=1');
    assert.ok(limited.data.entries.length <= 1, 'El límite se respeta');
    assert.ok(limited.data.total > 1, 'El total sigue reflejando todo el registro');
  });

  it('9. La trazabilidad sobrevive al reinicio del servidor', async () => {
    const adminBefore = await login('admin', 'admin');
    const before = await audit(adminBefore);
    const countBefore = before.data.total;
    assert.ok(countBefore > 0);

    (server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));

    app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;

    const adminAfter = await login('admin', 'admin');
    const after = await audit(adminAfter);
    assert.equal(
      after.data.total,
      countBefore,
      'Ninguna entrada puede perderse al reiniciar el servidor'
    );
  });

  it('10. Restaurar la base NO borra la trazabilidad previa', async () => {
    const superadmin = await login('superadmin', 'super');

    // La restauración está reservada a superadmin; con admin debe rechazarse.
    const denied = await fetch(`${baseUrl}/api/admin/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: await login('admin', 'admin') },
      body: JSON.stringify({ categories: [] }),
    });
    assert.equal(denied.status, 403, 'Restaurar es exclusiva del superadministrador');

    const before = await audit(superadmin);
    const countBefore = before.data.total;

    const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: superadmin } });
    const state = await stateRes.json();

    const restore = await fetch(`${baseUrl}/api/admin/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: superadmin },
      body: JSON.stringify(state),
    });
    assert.equal(restore.status, 200);

    const after = await audit(await login('superadmin', 'super'));
    assert.ok(
      after.data.total > countBefore,
      'La restauración se asienta sobre el registro previo, no lo reemplaza'
    );
    const restoreEntry = after.data.entries.find((e: any) =>
      /Restauración de base de datos/.test(e.details || '')
    );
    assert.ok(restoreEntry, 'La propia restauración queda registrada');
    assert.equal(restoreEntry.userId, 'usr-superadmin', 'Se sabe quién restauró');
  });

  it('11. No existe endpoint para editar o borrar entradas', async () => {
    const admin = await login('admin', 'admin');
    const log = await audit(admin);
    const someId = log.data.entries[0]?.id;
    assert.ok(someId);

    for (const method of ['PUT', 'DELETE', 'PATCH']) {
      const res = await fetch(`${baseUrl}/api/audit/${someId}`, {
        method,
        headers: { 'Content-Type': 'application/json', Cookie: admin },
        body: JSON.stringify({ details: 'manipulado' }),
      });
      assert.ok(res.status === 404, `${method} no debe existir (fue ${res.status})`);
    }

    const after = await audit(admin);
    const untouched = after.data.entries.find((e: any) => e.id === someId);
    assert.ok(untouched, 'La entrada sigue existiendo');
    assert.notEqual(untouched.details, 'manipulado', 'Su contenido no cambió');
  });
});