import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp, ServerDatabaseState } from '../server.ts';
import { hashPassword } from '../src/server/auth.ts';
import { INITIAL_CATEGORIES, INITIAL_CRITERIA, INITIAL_DANCERS } from '../src/types/scoring.ts';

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


function getFileHash(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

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
    scoreReviewRequests: [],
    version: 1,
  };
}

describe('Judge Score Review Request — Especificación y Seguridad RBAC', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDbPath: string;
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;

  let judgeCookie: string;
  let judge2Cookie: string;
  let adminCookie: string;
  let testScoreId: string;
  let testDancerId: string;

  before(async () => {
    initialOfficialDbHash = getFileHash(officialDbPath);

    tempDbPath = path.join(
      os.tmpdir(),
      `danza_review_test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
    );
    fs.writeFileSync(tempDbPath, JSON.stringify(createTestDatabaseState(), null, 2), 'utf-8');

    const app = createApp({
      dbPath: tempDbPath,
      skipDemoSeed: true,
      isProduction: false,
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // 1. Iniciar sesión como Juez 1 (juez1)
    const loginJudge1 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'juez1', password: 'juez1' }),
    });
    assert.equal(loginJudge1.status, 200, 'Login juez1 debe ser exitoso');
    const setCookieJudge1 = loginJudge1.headers.get('set-cookie');
    assert.ok(setCookieJudge1, 'Debe retornar cookie de sesión para juez1');
    judgeCookie = setCookieJudge1.split(';')[0];

    // 2. Iniciar sesión como Juez 2 (juez2)
    const loginJudge2 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'juez2', password: 'juez2' }),
    });
    assert.equal(loginJudge2.status, 200, 'Login juez2 debe ser exitoso');
    const setCookieJudge2 = loginJudge2.headers.get('set-cookie');
    assert.ok(setCookieJudge2, 'Debe retornar cookie de sesión para juez2');
    judge2Cookie = setCookieJudge2.split(';')[0];

    // 3. Iniciar sesión como Admin (admin)
    const loginAdmin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    assert.equal(loginAdmin.status, 200, 'Login admin debe ser exitoso');
    const setCookieAdmin = loginAdmin.headers.get('set-cookie');
    assert.ok(setCookieAdmin, 'Debe retornar cookie de sesión para admin');
    adminCookie = setCookieAdmin.split(';')[0];

    // 4. Obtener participantes de la categoría 1 y enviar una calificación legítima de juez1
    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: judgeCookie },
    });
    const stateData = await stateRes.json();
    testDancerId = stateData.dancers[0].id;

    const submitRes = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: judgeCookie,
      },
      body: JSON.stringify({
        dancerId: testDancerId,
        criteriaScores: withFullRubric({ 'crit-1': 8.5,
          'crit-2': 8.0,
          'crit-3': 8.5,
          'crit-4': 9.0, }),
        penalty: 0,
        totalCriteria: 8.5,
        finalScore: 8.5,
      }),
    });
    assert.equal(submitRes.status, 200, 'Envío de calificación legítima del juez debe ser exitoso');
    const submitData = await submitRes.json();
    testScoreId = submitData.score.id;
    assert.ok(testScoreId, 'La calificación debe tener un ID asignado');
  });

  after(async () => {
    if (server) {
      (server as any).closeAllConnections?.();
      server.unref?.();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }

    if (fs.existsSync(tempDbPath)) {
      try {
        fs.unlinkSync(tempDbPath);
      } catch {
        // Ignorar si el SO ya lo eliminó
      }
    }

    // Verificar que server_db.json original NO fue modificado
    const finalOfficialDbHash = getFileHash(officialDbPath);
    assert.equal(
      finalOfficialDbHash,
      initialOfficialDbHash,
      'server_db.json DEBE permanecer estrictamente intacto'
    );
  });

  test('SEGURIDAD: Un juez NO puede llamar endpoints administrativos de corrección (403 Forbidden)', async () => {
    // 1. PUT /api/scores/:id
    const putRes = await fetch(`${baseUrl}/api/scores/${testScoreId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: judgeCookie,
      },
      body: JSON.stringify({
        reason: 'Intento de edición directa por un juez',
        finalScore: 10.0,
      }),
    });
    assert.equal(putRes.status, 403, 'PUT /api/scores/:id invocado por juez debe responder 403 Forbidden');

    // 2. POST /api/scores/administrative-correction
    const adminCorrRes = await fetch(`${baseUrl}/api/scores/administrative-correction`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: judgeCookie,
      },
      body: JSON.stringify({
        dancerId: testDancerId,
        judgeId: 'usr-judge-1',
        criteriaScores: withFullRubric({ 'crit-1': 10 }),
        reason: 'Intento de corrección administrativa por juez',
      }),
    });
    assert.equal(
      adminCorrRes.status,
      403,
      'POST /api/scores/administrative-correction invocado por juez debe responder 403 Forbidden'
    );

    // 3. POST /api/scores/transfer
    const transferRes = await fetch(`${baseUrl}/api/scores/transfer`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: judgeCookie,
      },
      body: JSON.stringify({
        scoreId: testScoreId,
        targetDancerId: 'dancer-2',
        reason: 'Intento de traslado por juez',
      }),
    });
    assert.equal(transferRes.status, 403, 'POST /api/scores/transfer invocado por juez debe responder 403 Forbidden');

    // 4. DELETE /api/scores/:id
    const deleteRes = await fetch(`${baseUrl}/api/scores/${testScoreId}`, {
      method: 'DELETE',
      headers: {
        Cookie: judgeCookie,
      },
    });
    assert.equal(deleteRes.status, 403, 'DELETE /api/scores/:id invocado por juez debe responder 403 Forbidden');

    // Comprobar que la nota original en el servidor permanece intacta
    const verifyRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: judgeCookie },
    });
    const verifyData = await verifyRes.json();
    const currentScore = verifyData.scores.find((s: any) => s.id === testScoreId);
    assert.equal(currentScore.finalScore, 8.5, 'La calificación original no debe ser alterada');
  });

  test('SOLICITUD: Juez puede crear una solicitud de revisión con motivo obligatorio', async () => {
    // 1. Validación de motivo vacío -> debe rechazar con 400
    const emptyReasonRes = await fetch(`${baseUrl}/api/scores/review-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: judgeCookie,
      },
      body: JSON.stringify({
        scoreId: testScoreId,
        reason: '   ',
      }),
    });
    assert.equal(emptyReasonRes.status, 400, 'Solicitud con motivo vacío debe responder 400');

    // 2. Creación válida de solicitud de revisión
    const validRes = await fetch(`${baseUrl}/api/scores/review-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: judgeCookie,
      },
      body: JSON.stringify({
        scoreId: testScoreId,
        reason: 'Cometí un error en el criterio de Musicalidad; ingresé 8.00 en vez de 9.00.',
      }),
    });
    assert.equal(validRes.status, 200, 'Creación de solicitud de revisión debe responder 200 OK');
    const validData = await validRes.json();
    assert.equal(validData.success, true);
    assert.ok(validData.request.id, 'Debe asignar ID a la solicitud');
    assert.equal(validData.request.scoreId, testScoreId);
    assert.equal(validData.request.dancerId, testDancerId);
    assert.equal(validData.request.status, 'pending');
    assert.equal(
      validData.request.reason,
      'Cometí un error en el criterio de Musicalidad; ingresé 8.00 en vez de 9.00.'
    );
    assert.ok(validData.request.dancerName, 'Debe incluir nombre del artista');
    assert.ok(validData.request.categoryName, 'Debe incluir nombre de la categoría');
    assert.ok(validData.request.modalityName, 'Debe incluir nombre de la modalidad');
    assert.ok(validData.request.judgeName, 'Debe incluir nombre del juez');
  });

  test('INALTERABILIDAD: Crear la solicitud de revisión NO modifica la calificación ni resultados', async () => {
    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: judgeCookie },
    });
    const stateData = await stateRes.json();
    const score = stateData.scores.find((s: any) => s.id === testScoreId);

    assert.equal(score.finalScore, 8.5, 'El finalScore no debe modificarse');
    assert.equal(score.criteriaScores['crit-1'], 8.5, 'criteriaScores no debe modificarse');
    assert.equal(score.penalty, 0, 'penalty no debe modificarse');
    assert.equal(score.revision, 1, 'revision no debe incrementarse');
  });

  test('PREVENCIÓN DE DUPLICADOS: No permite solicitudes duplicadas pendientes para la misma nota (409 Conflict)', async () => {
    const duplicateRes = await fetch(`${baseUrl}/api/scores/review-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: judgeCookie,
      },
      body: JSON.stringify({
        scoreId: testScoreId,
        reason: 'Segundo intento duplicado para la misma nota.',
      }),
    });
    assert.equal(duplicateRes.status, 409, 'Debe responder 409 Conflict ante solicitud duplicada pendiente');
    const duplicateData = await duplicateRes.json();
    assert.ok(
      duplicateData.error.includes('pendiente'),
      'El mensaje de error debe indicar que ya existe una solicitud pendiente'
    );
  });

  test('AISLAMIENTO DE JUEZ: Un juez no puede solicitar revisión de calificaciones ajenas', async () => {
    // Juez 2 intenta solicitar revisión para la nota del Juez 1
    const foreignRes = await fetch(`${baseUrl}/api/scores/review-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: judge2Cookie,
      },
      body: JSON.stringify({
        scoreId: testScoreId,
        reason: 'Juez 2 intentando pedir revisión de la nota de Juez 1.',
      }),
    });
    assert.equal(foreignRes.status, 403, 'Juez no puede solicitar revisión de nota ajena (403)');
  });

  test('ADMINISTRACIÓN: Admin puede consultar solicitudes y resolverlas (aprobar/rechazar)', async () => {
    // 1. Admin consulta todas las solicitudes
    const listRes = await fetch(`${baseUrl}/api/scores/review-requests`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.ok(Array.isArray(listData.requests));
    const targetReq = listData.requests.find((r: any) => r.scoreId === testScoreId);
    assert.ok(targetReq, 'La solicitud debe aparecer en el listado para el administrador');
    assert.equal(targetReq.status, 'pending');

    // 2. Admin aprueba la solicitud con notas de resolución
    const resolveRes = await fetch(`${baseUrl}/api/scores/review-requests/${targetReq.id}/resolve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        status: 'approved',
        resolutionNotes: 'Aprobado: se autoriza la corrección por error tipográfico.',
      }),
    });
    assert.equal(resolveRes.status, 200, 'Resolución de solicitud debe ser exitosa');
    const resolveData = await resolveRes.json();
    assert.equal(resolveData.success, true);
    assert.equal(resolveData.request.status, 'approved');
    assert.equal(
      resolveData.request.resolutionNotes,
      'Aprobado: se autoriza la corrección por error tipográfico.'
    );
    assert.ok(resolveData.request.resolvedAt, 'Debe registrar resolvedAt');
    assert.ok(resolveData.request.resolvedByUserName, 'Debe registrar resolvedByUserName');

    // 3. Una vez aprobada (no pendiente), ahora sí se puede crear una nueva solicitud si fuera necesario
    const afterApprovalRes = await fetch(`${baseUrl}/api/scores/review-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: judgeCookie,
      },
      body: JSON.stringify({
        scoreId: testScoreId,
        reason: 'Segunda solicitud justificada una vez que la anterior ya fue resuelta.',
      }),
    });
    assert.equal(afterApprovalRes.status, 200, 'Debe permitir nueva solicitud si la anterior ya no está pending');
    const secondReqData = await afterApprovalRes.json();

    // 4. Admin rechaza la segunda solicitud
    const rejectRes = await fetch(`${baseUrl}/api/scores/review-requests/${secondReqData.request.id}/resolve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        status: 'rejected',
        resolutionNotes: 'Rechazado: no procede una segunda corrección en esta ronda.',
      }),
    });
    assert.equal(rejectRes.status, 200);
    const rejectData = await rejectRes.json();
    assert.equal(rejectData.request.status, 'rejected');
  });

  test('AUDITORÍA: Las acciones de creación, aprobación y rechazo quedan registradas en el audit log', async () => {
    const auditRes = await fetch(`${baseUrl}/api/audit`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(auditRes.status, 200, 'Consulta de auditoría por admin debe ser exitosa');
    const auditData = await auditRes.json();
    const entries = auditData.entries || auditData.auditLog || [];

    const createdEntries = entries.filter((e: any) => e.action === 'score_review_request_created');
    assert.ok(createdEntries.length >= 2, 'Deben existir asientos score_review_request_created');

    const resolvedEntries = entries.filter((e: any) => e.action === 'score_review_request_resolved');
    assert.ok(resolvedEntries.length >= 1, 'Debe existir asiento score_review_request_resolved');

    const rejectedEntries = entries.filter((e: any) => e.action === 'score_review_request_rejected');
    assert.ok(rejectedEntries.length >= 1, 'Debe existir asiento score_review_request_rejected');
  });
});
