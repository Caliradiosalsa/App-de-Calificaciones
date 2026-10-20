import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp, ServerDatabaseState } from '../server.ts';
import { computeFileHash } from '../src/server/persistence.ts';
import { INITIAL_CATEGORIES, INITIAL_DANCERS, INITIAL_CRITERIA } from '../src/types/scoring.ts';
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


function createTestDatabaseState(): ServerDatabaseState {
  const categoriesWithAssignedJudges = INITIAL_CATEGORIES.map((c) => ({
    ...c,
    modalities: c.modalities.map((m) =>
      m.id === 'mod-urb-1'
        ? {
            ...m,
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
            roundType: 'final' as const,
          }
        : m
    ),
  }));

  return {
    competition: { minScore: 5.0, maxScore: 10.0 },
    users: [
      {
        id: 'usr-admin',
        username: 'admin',
        name: 'Administrador de Torneo',
        role: 'admin',
        passwordHash: hashPassword('admin'),
      },
      {
        id: 'usr-superadmin',
        username: 'superadmin',
        name: 'Super Administrador',
        role: 'superadmin',
        passwordHash: hashPassword('superadmin'),
      },
      {
        id: 'usr-juez-1',
        username: 'juez1',
        name: 'Juez 1 - Técnica',
        role: 'judge',
        judgeIndex: 1,
        passwordHash: hashPassword('juez1'),
      },
      {
        id: 'usr-juez-2',
        username: 'juez2',
        name: 'Juez 2 - Musicalidad',
        role: 'judge',
        judgeIndex: 2,
        passwordHash: hashPassword('juez2'),
      },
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

describe('Fase 4: Integración Local de Dos Clientes y Recuperación del Servidor', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;
  let server: http.Server;
  let baseUrl: string;
  let tempDbPath: string;

  before(async () => {
    initialOfficialDbHash = computeFileHash(officialDbPath);

    tempDbPath = path.join(
      os.tmpdir(),
      `test_two_clients_db_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
    );
    fs.writeFileSync(tempDbPath, JSON.stringify(createTestDatabaseState(), null, 2), 'utf-8');

    const app = createApp({
      dbPath: tempDbPath,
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
  });

  after(async () => {
    if (server) {
      (server as any).closeAllConnections?.();
      server.close();
    }
    if (fs.existsSync(tempDbPath)) {
      try { fs.unlinkSync(tempDbPath); } catch {}
    }

    const finalHash = computeFileHash(officialDbPath);
    assert.equal(
      finalHash,
      initialOfficialDbHash,
      'server_db.json oficial DEBE permanecer intacto tras las pruebas de integración'
    );
  });

  async function loginClient(username: string, password = username): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Connection: 'close' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200, `Login de ${username} debe responder 200`);
    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie, 'Debe establecer cookie de sesión HttpOnly');
    return setCookie.split(';')[0];
  }

  it('dos clientes concurrentes reciben estado compartido, califican participantes, persisten tras reinicio y evitan duplicados en reintentos', async () => {
    // 1. Ambos jueces inician sesión concurrentemente y reciben el estado compartido
    const [cookieJudge1, cookieJudge2] = await Promise.all([
      loginClient('juez1', 'juez1'),
      loginClient('juez2', 'juez2'),
    ]);

    const [stateRes1, stateRes2] = await Promise.all([
      fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieJudge1, Connection: 'close' } }),
      fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieJudge2, Connection: 'close' } }),
    ]);

    assert.equal(stateRes1.status, 200);
    assert.equal(stateRes2.status, 200);
    const state1 = await stateRes1.json();
    const state2 = await stateRes2.json();

    assert.equal(state1.dancers.length, state2.dancers.length, 'Ambos reciben el mismo listado de participantes');
    assert.equal(state1.categories.length, state2.categories.length, 'Ambos reciben las mismas categorías');

    // 2. Dos jueces asignados califican concurrentemente al mismo participante (dan-1 en mod-urb-1)
    const idempKeyJ1 = `score_client_j1_${Date.now()}`;
    const idempKeyJ2 = `score_client_j2_${Date.now()}`;

    const scorePayloadJ1 = {
      dancerId: 'dan-1',
      judgeId: 'usr-juez-1',
      judgeName: 'Juez 1 - Técnica',
      criteriaScores: withFullRubric({ 'crit-1': 8.5, 'crit-2': 8.0, 'crit-3': 9.0 }),
      penalty: 0,
      penaltyReason: '',
      idempotencyKey: idempKeyJ1,
    };

    const scorePayloadJ2 = {
      dancerId: 'dan-1',
      judgeId: 'usr-juez-2',
      judgeName: 'Juez 2 - Musicalidad',
      criteriaScores: withFullRubric({ 'crit-1': 7.5, 'crit-2': 8.0, 'crit-3': 7.0 }),
      penalty: 0,
      penaltyReason: '',
      idempotencyKey: idempKeyJ2,
    };

    const [resScore1, resScore2] = await Promise.all([
      fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieJudge1,
          'X-Idempotency-Key': idempKeyJ1,
          Connection: 'close',
        },
        body: JSON.stringify(scorePayloadJ1),
      }),
      fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieJudge2,
          'X-Idempotency-Key': idempKeyJ2,
          Connection: 'close',
        },
        body: JSON.stringify(scorePayloadJ2),
      }),
    ]);

    assert.equal(resScore1.status, 200, 'Calificación de Juez 1 debe ser confirmada con 200');
    assert.equal(resScore2.status, 200, 'Calificación de Juez 2 debe ser confirmada con 200');

    const dataScore1 = await resScore1.json();
    const dataScore2 = await resScore2.json();
    assert.equal(dataScore1.success, true);
    assert.equal(dataScore2.success, true);

    // Verificar en el archivo JSON de disco que ambas notas están almacenadas
    const diskDbStateBeforeRestart: ServerDatabaseState = JSON.parse(
      fs.readFileSync(tempDbPath, 'utf-8')
    );
    assert.equal(diskDbStateBeforeRestart.scores.length, 2, 'Debe haber 2 calificaciones registradas en disco');
    assert.ok(diskDbStateBeforeRestart.processedOperations?.[idempKeyJ1]);
    assert.ok(diskDbStateBeforeRestart.processedOperations?.[idempKeyJ2]);

    // 3. Detener y reiniciar el servidor para verificar persistencia duradera en disco
    (server as any).closeAllConnections?.();
    server.close();

    const restartedApp = createApp({
      dbPath: tempDbPath,
      isProduction: false,
    });
    server = http.createServer(restartedApp);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // 4. Tras el reinicio, comprobar que las calificaciones confirmadas persisten
    const cookieJudge1Restart = await loginClient('juez1', 'juez1');
    const stateAfterRestartRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: cookieJudge1Restart, Connection: 'close' },
    });
    const stateAfterRestart = await stateAfterRestartRes.json();
    assert.equal(stateAfterRestart.scores.length, 2, 'Las 2 calificaciones deben persistir tras el reinicio del servidor');
    const s1 = stateAfterRestart.scores.find((s: any) => s.idempotencyKey === idempKeyJ1);
    const s2 = stateAfterRestart.scores.find((s: any) => s.idempotencyKey === idempKeyJ2);
    assert.ok(s1, 'La nota de Juez 1 debe existir tras reiniciar');
    assert.ok(s2, 'La nota de Juez 2 debe existir tras reiniciar');
    assert.equal(s1.finalScore, 8.5);
    assert.equal(s2.finalScore, 7.5);

    // 5. Captura reintentada tras reconexión: deduplicación estricta sin duplicados
    const idempRetryKey = `score_client_retry_${Date.now()}`;
    const retryPayload = {
      dancerId: 'dan-2',
      judgeId: 'usr-juez-1',
      judgeName: 'Juez 1 - Técnica',
      criteriaScores: withFullRubric({ 'crit-1': 9.0, 'crit-2': 9.0, 'crit-3': 9.0 }),
      penalty: 0,
      penaltyReason: '',
      idempotencyKey: idempRetryKey,
    };

    // Envío inicial tras reconexión
    const firstRes = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieJudge1Restart,
        'X-Idempotency-Key': idempRetryKey,
        Connection: 'close',
      },
      body: JSON.stringify(retryPayload),
    });
    assert.equal(firstRes.status, 200, 'Primer envío debe responder 200');
    const firstData = await firstRes.json();
    assert.equal(firstData.success, true);
    assert.equal(firstData.score.idempotencyKey, idempRetryKey);

    // Reintento idéntico (simula retransmisión por red inestable)
    const duplicateRes = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieJudge1Restart,
        'X-Idempotency-Key': idempRetryKey,
        Connection: 'close',
      },
      body: JSON.stringify(retryPayload),
    });
    assert.equal(duplicateRes.status, 200, 'El reintento con la misma clave debe responder 200');
    const duplicateData = await duplicateRes.json();
    assert.equal(duplicateData.success, true);
    assert.equal(
      duplicateData.score.idempotencyKey,
      idempRetryKey,
      'Debe retornar la respuesta idempotente almacenada en caché'
    );

    // Verificación estricta en base de datos: exactamente 1 registro para dan-2 por usr-juez-1
    const finalDiskState: ServerDatabaseState = JSON.parse(
      fs.readFileSync(tempDbPath, 'utf-8')
    );
    const scoresForDan2 = finalDiskState.scores.filter(
      (s) => s.dancerId === 'dan-2' && s.judgeId === 'usr-juez-1'
    );
    assert.equal(
      scoresForDan2.length,
      1,
      'EXIGENCIA CRÍTICA: No deben generarse registros duplicados ante reintentos con la misma clave de idempotencia'
    );
    assert.equal(finalDiskState.scores.length, 3, 'El total de calificaciones debe ser exactamente 3');
  });
});
