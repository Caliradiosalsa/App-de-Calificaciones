/**
 * STEP 3F — ROUND-TRIP DE PERSISTENCIA: ronda + snapshot + cualificación
 *
 * Contrato: §16 (Persistence / Migration) y §19 (Testing Strategy) de
 * `docs/PHASE 3 — STEP 3F — ARCHITECTURE CONTRACT.md`.
 *
 * RIESGO R1 del contrato: "Silencio de la whitelist: colección nueva no listada →
 * datos perdidos al reiniciar". La whitelist de `server.ts` (bloque `base`) es la
 * lista explícita de colecciones que sobreviven a una recarga. Antes de Step 3F,
 * `qualifications` NO estaba en esa lista: la cualificación congelada se perdía
 * EN SILENCIO al reiniciar el servidor (no había error, solo ausencia de datos).
 *
 * Este archivo demuestra, de extremo a extremo:
 * 1. La whitelist declara `rounds`, `roundSnapshots` y `qualifications`.
 * 2. Una ronda abierta (con su snapshot inmutable) y una cualificación congelada
 *    sobreviven a un reinicio real: se guarda el estado, se RECARGA la aplicación
 *    sobre la misma base y se comprueba que siguen ahí.
 *
 * La base de datos es TEMPORAL (`os.tmpdir()`). `server_db.json` no se toca.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { createApp, migrateState } from '../server.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

const ROUND_ID = 'round-rt-1';
const MODALITY_ID = 'mod-on1';
const CATEGORY_ID = 'cat-salsa';
const PANEL_JUDGES = ['usr-juez-1', 'usr-juez-2'];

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
    rulesets: [
      {
        id: 'ruleset-mundial',
        competitionId: 'comp-mundial',
        name: 'Reglamento Mundial',
        activeVersionId: 'ruleset-mundial-v1',
      },
    ],
    rulesetVersions: [
      {
        id: 'ruleset-mundial-v1',
        rulesetId: 'ruleset-mundial',
        name: 'Reglamento Mundial v1',
        versionNumber: 1,
        status: 'active',
        isLocked: true,
        rubricId: 'rubric-mundial-v1',
        scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.1, 0.5] },
        penaltyPolicy: { signConvention: 'deduction_positive', deductionMethod: 'per_judge', maxPenalty: 5 },
        createdAt: '2026-02-01T08:00:00.000Z',
      },
    ],
    rubrics: [
      {
        id: 'rubric-mundial-v1',
        rulesetVersionId: 'ruleset-mundial-v1',
        name: 'Rúbrica Mundial v1',
        version: 1,
        isLocked: true,
        criteria: [
          {
            id: 'crit-tecnica',
            rubricId: 'rubric-mundial-v1',
            name: 'Técnica',
            description: 'Técnica',
            weight: 1,
            scaleMin: 5,
            scaleMax: 10,
            order: 1,
            active: true,
          },
          {
            id: 'crit-sabor',
            rubricId: 'rubric-mundial-v1',
            name: 'Sabor',
            description: 'Sabor',
            weight: 1,
            scaleMin: 5,
            scaleMax: 10,
            order: 2,
            active: true,
          },
        ],
        criteriaAggregation: 'arithmetic_mean',
        judgePanelAggregation: 'arithmetic_mean',
        scorePrecisionDecimals: 2,
        penaltyDeductionMethod: 'per_judge',
        penaltyAuthorization: {
          policy: 'judge_and_admin',
          authorizedRoles: ['judge', 'admin', 'superadmin'],
        },
      },
    ],
    criteria: [
      { id: 'crit-tecnica', name: 'Técnica', order: 1, active: true },
      { id: 'crit-sabor', name: 'Sabor', order: 2, active: true },
    ],
    penaltyDefinitions: [],
    categories: [
      {
        id: CATEGORY_ID,
        name: 'Salsa',
        order: 1,
        modalities: [
          {
            id: MODALITY_ID,
            categoryId: CATEGORY_ID,
            name: 'Pareja On1 / On2',
            order: 1,
            rulesetVersionId: 'ruleset-mundial-v1',
            assignedJudgeIds: [...PANEL_JUDGES],
          },
        ],
      },
    ],
    dancers: [
      { id: 'dan-1', name: 'Participante 1', categoryId: CATEGORY_ID, modalityId: MODALITY_ID, bibNumber: '101' },
      { id: 'dan-2', name: 'Participante 2', categoryId: CATEGORY_ID, modalityId: MODALITY_ID, bibNumber: '102' },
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

describe('STEP 3F — ROUND-TRIP DE PERSISTENCIA: ronda + snapshot + cualificación', () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  let tempDbPath = '';
  const cookies: Record<string, string> = {};

  async function startServer(dbPath: string): Promise<void> {
    const app = createApp({ dbPath, isProduction: false });
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server!.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  }

  async function stopServer(): Promise<void> {
    if (!server) return;
    const current = server;
    server = null;
    await new Promise<void>((resolve) => current.close(() => resolve()));
  }

  async function api(
    method: string,
    routePath: string,
    options: { cookie?: string; body?: unknown } = {}
  ): Promise<{ status: number; body: any }> {
    const res = await fetch(`${baseUrl}${routePath}`, {
      method,
      headers: {
        ...(options.cookie ? { Cookie: options.cookie } : {}),
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { status: res.status, body };
  }

  before(async () => {
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'server_db.json debe estar intacto al inicio del test'
    );

    tempDbPath = path.join(
      os.tmpdir(),
      `danza_3f_roundtrip_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
    );
    fs.writeFileSync(tempDbPath, JSON.stringify(buildCleanState(), null, 2), 'utf-8');

    await startServer(tempDbPath);

    for (const username of ['admin', 'juez1', 'juez2']) {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: username }),
      });
      assert.equal(res.status, 200, `Login falló para ${username}`);
      cookies[username] = res.headers.get('set-cookie')?.split(';')[0] || '';
    }
  });

  after(async () => {
    await stopServer();
    if (fs.existsSync(tempDbPath)) {
      fs.rmSync(tempDbPath, { force: true });
    }
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'CRÍTICO: server_db.json físico no debe ser modificado por estas pruebas'
    );
  });

  test('la whitelist de migrateState declara rounds, roundSnapshots y qualifications', () => {
    const raw = {
      version: 5,
      schemaVersion: 3,
      users: [{ id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin', active: true }],
      categories: [],
      criteria: [],
      dancers: [],
      scores: [],
      podiumVotes: [],
      debateMessages: [],
      rounds: [
        {
          id: 'round-whitelist',
          modalityId: 'mod-on1',
          name: 'Ronda whitelist',
          type: 'preliminary',
          sequenceOrder: 1,
          status: 'draft',
          rulesetVersionId: 'ruleset-mundial-v1',
          judgePanel: { roundId: 'round-whitelist', assignedJudgeIds: [], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
          version: 3,
        },
      ],
      roundSnapshots: {
        'round-whitelist': { roundId: 'round-whitelist', capturedAt: '2026-02-01T09:00:00.000Z' },
      },
      qualifications: {
        'round-whitelist': { roundId: 'round-whitelist', qualifiedCount: 1 },
      },
    };

    const migrated = migrateState(raw, false, false) as any;

    assert.ok(Array.isArray(migrated.rounds), '`rounds` debe estar en la whitelist.');
    assert.equal(migrated.rounds.length, 1);
    assert.equal(migrated.rounds[0].id, 'round-whitelist');
    assert.ok(migrated.roundSnapshots, '`roundSnapshots` debe estar en la whitelist.');
    assert.equal(migrated.roundSnapshots['round-whitelist'].capturedAt, '2026-02-01T09:00:00.000Z');
    assert.ok(migrated.qualifications, '`qualifications` debe estar en la whitelist (Riesgo R1).');
    assert.equal(migrated.qualifications['round-whitelist'].qualifiedCount, 1);
  });

  test('el ciclo completo deja ronda, snapshot y cualificación congelada en la base temporal', async () => {
    const created = await api('POST', '/api/rounds', {
      cookie: cookies['admin'],
      body: {
        id: ROUND_ID,
        modalityId: MODALITY_ID,
        name: 'Ronda round-trip',
        type: 'preliminary',
        qualifyingSlots: 1,
        metadata: { sede: 'Sala 1' },
        judgePanel: {
          assignedJudgeIds: [...PANEL_JUDGES],
          quorum: { mode: 'minimum_count', minJudgeCount: 2 },
        },
      },
    });
    assert.equal(created.status, 201, `No se pudo crear la ronda: ${JSON.stringify(created.body)}`);
    assert.equal(created.body.round.status, 'draft');
    assert.equal(created.body.round.qualifyingSlots, 1);

    const opened = await api('POST', `/api/rounds/${ROUND_ID}/open`, {
      cookie: cookies['admin'],
      body: {},
    });
    assert.equal(opened.status, 200, `No se pudo abrir la ronda: ${JSON.stringify(opened.body)}`);
    assert.equal(opened.body.round.status, 'open');
    assert.ok(opened.body.snapshot, 'Abrir la ronda debe capturar el snapshot.');
    assert.equal(opened.body.snapshot.roundId, ROUND_ID);
    assert.equal(opened.body.snapshot.qualifyingSlots, 1, 'El snapshot congela los cupos (D5).');

    // Dos jueces califican a los dos participantes: el quórum (2) queda satisfecho.
    const scores: Array<{ judge: string; dancerId: string; value: number }> = [
      { judge: 'juez1', dancerId: 'dan-1', value: 9.5 },
      { judge: 'juez1', dancerId: 'dan-2', value: 8 },
      { judge: 'juez2', dancerId: 'dan-1', value: 9 },
      { judge: 'juez2', dancerId: 'dan-2', value: 8.5 },
    ];
    for (const entry of scores) {
      const res = await api('POST', '/api/scores', {
        cookie: cookies[entry.judge],
        body: {
          dancerId: entry.dancerId,
          roundId: ROUND_ID,
          criteriaScores: { 'crit-tecnica': entry.value, 'crit-sabor': entry.value },
          penalty: 0,
        },
      });
      assert.equal(res.status, 200, `La nota de ${entry.judge} no se registró: ${JSON.stringify(res.body)}`);
    }

    const closed = await api('POST', `/api/rounds/${ROUND_ID}/close`, {
      cookie: cookies['admin'],
      body: {},
    });
    assert.equal(closed.status, 200, `No se pudo cerrar la ronda: ${JSON.stringify(closed.body)}`);
    assert.equal(closed.body.round.status, 'closed');

    const finalized = await api('POST', `/api/rounds/${ROUND_ID}/finalize`, {
      cookie: cookies['admin'],
      body: {},
    });
    assert.equal(finalized.status, 200, `No se pudo publicar la ronda: ${JSON.stringify(finalized.body)}`);
    assert.equal(finalized.body.round.status, 'published');

    // Publicar congela la cualificación (D2). La ruta HTTP no la devuelve en el cuerpo
    // de la respuesta, así que se consulta por su endpoint propio.
    const frozen = await api('GET', `/api/rounds/${ROUND_ID}/qualification`, {
      cookie: cookies['admin'],
    });
    assert.equal(frozen.status, 200);
    assert.equal(frozen.body.frozen, true, 'Publicar debe congelar la cualificación (D2).');
    assert.ok(frozen.body.qualification, 'Debe existir el registro congelado.');
    assert.equal(frozen.body.qualification.roundId, ROUND_ID);
    assert.equal(frozen.body.qualification.qualifyingSlotsAplicado, 1);
    assert.equal(frozen.body.qualification.qualifiedCount, 1);
    assert.equal(frozen.body.qualification.rule.configured, true);
    const qualified = frozen.body.qualification.assignments.find((a: any) => a.isQualified === true);
    assert.equal(qualified?.dancerId, 'dan-1', 'El mejor promedio califica.');

    // El archivo físico contiene las tres colecciones.
    const raw = JSON.parse(fs.readFileSync(tempDbPath, 'utf-8'));
    assert.ok(Array.isArray(raw.rounds) && raw.rounds.some((r: any) => r.id === ROUND_ID));
    assert.ok(raw.roundSnapshots?.[ROUND_ID], 'El snapshot debe estar persistido.');
    assert.ok(raw.qualifications?.[ROUND_ID], 'La cualificación debe estar persistida (whitelist).');
    assert.equal(raw.qualifications[ROUND_ID].qualifiedCount, 1);
  });

  test('tras RECARGAR la aplicación sobre la misma base, la ronda, el snapshot y la cualificación siguen ahí', async () => {
    const before = JSON.parse(fs.readFileSync(tempDbPath, 'utf-8'));
    const capturedAtBefore = before.roundSnapshots[ROUND_ID].capturedAt;

    // Reinicio real: se cierra el servidor y se crea una NUEVA aplicación sobre la
    // misma base temporal. Es aquí donde la whitelist decide qué sobrevive.
    await stopServer();
    await startServer(tempDbPath);

    const reloaded = await api('GET', `/api/rounds/${ROUND_ID}`, { cookie: cookies['admin'] });
    assert.equal(reloaded.status, 200, 'La ronda debe sobrevivir al reinicio.');
    assert.equal(reloaded.body.round.id, ROUND_ID);
    assert.equal(reloaded.body.round.status, 'published');
    assert.equal(reloaded.body.round.qualifyingSlots, 1, 'Los cupos sobreviven al reinicio.');
    assert.deepEqual(reloaded.body.round.metadata, { sede: 'Sala 1' });
    assert.ok(reloaded.body.round.snapshot, 'El snapshot debe sobrevivir al reinicio.');
    assert.equal(
      reloaded.body.round.snapshot.capturedAt,
      capturedAtBefore,
      'El snapshot es inmutable: no se recaptura al recargar.'
    );

    const qualification = await api('GET', `/api/rounds/${ROUND_ID}/qualification`, {
      cookie: cookies['admin'],
    });
    assert.equal(qualification.status, 200);
    assert.equal(qualification.body.frozen, true, 'La cualificación debe seguir congelada.');
    assert.ok(qualification.body.qualification, 'La cualificación NO puede perderse en silencio.');
    assert.equal(qualification.body.qualification.roundId, ROUND_ID);
    assert.equal(qualification.body.qualification.qualifiedCount, 1);
    assert.equal(qualification.body.qualification.qualifyingSlotsAplicado, 1);
    assert.equal(
      qualification.body.qualification.assignments.find((a: any) => a.isQualified === true)?.dancerId,
      'dan-1'
    );

    const state = await api('GET', '/api/state', { cookie: cookies['admin'] });
    assert.equal(state.status, 200);
    assert.ok(state.body.roundSnapshots?.[ROUND_ID], 'El snapshot está en el estado compartido.');
    assert.ok(state.body.qualifications?.[ROUND_ID], 'La cualificación está en el estado compartido.');
    assert.equal(state.body.qualifications[ROUND_ID].qualifiedCount, 1);

    // Y el archivo físico sigue conteniéndolas tras el reinicio (nada se perdió al guardar).
    const after = JSON.parse(fs.readFileSync(tempDbPath, 'utf-8'));
    assert.ok(after.qualifications?.[ROUND_ID], 'La cualificación no puede desaparecer del archivo.');
    assert.equal(after.qualifications[ROUND_ID].roundId, ROUND_ID);
    assert.ok(after.roundSnapshots?.[ROUND_ID]);
    assert.ok(Array.isArray(after.rounds) && after.rounds.some((r: any) => r.id === ROUND_ID));
  });

  test('la base oficial server_db.json sigue intacta al terminar', () => {
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'CRÍTICO: server_db.json no debe ser modificado por estas pruebas'
    );
  });
});
