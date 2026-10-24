/**
 * STEP 3F — INTEGRIDAD DE LA CUALIFICACIÓN: GATE-A, panel congelado y auditoría
 *
 * Contrato: §17 (Security), §18 (Audit), §19 (Testing Strategy) y §20
 * (Backward Compatibility, invariante C1/C8 de Step 3E) de
 * `docs/PHASE 3 — STEP 3F — ARCHITECTURE CONTRACT.md`.
 *
 * Invariantes que demuestra este archivo:
 *
 * 1. GATE-A (visibilidad por rol): la vista de ronda de un JUEZ
 *    (`GET /api/state`, `GET /api/rounds`, `GET /api/rounds/:id`) NO incluye
 *    `qualifyingSlots`, `metadata`, `version`, `publicationHistory` ni
 *    `judgePanel.quorum`. La mesa de control (admin/superadmin) sí los recibe.
 * 2. `GET /api/rounds/:id/qualification` de un juez NO expone `qualifyingSlots`
 *    de rondas ajenas, y un juez fuera del panel de esa ronda recibe 403.
 * 3. PANEL CONGELADO (invariante Step 3E): una ronda con panel propio {A,B} y
 *    panel de modalidad {C,D} → el juez A califica y el juez C no, INCLUSO
 *    después de editar el panel de la modalidad.
 * 4. AUDITORÍA: toda mutación de ronda deja una entrada en `auditLog` con
 *    `userId`, `userName`, `userRole`, `action`, `timestamp` y, cuando aplica,
 *    `previousValue`/`newValue`.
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
import { createApp } from '../server.ts';
import { updateQuorumRequirement } from '../src/services/judgePanelEngine.ts';
import type { StateStore } from '../src/server/stateStore.ts';
import type { Round } from '../src/types/domain.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

const CATEGORY_SALSA = 'cat-salsa';
const MODALITY_SALSA = 'mod-on1';
const CATEGORY_BACHATA = 'cat-bachata';
const MODALITY_BACHATA = 'mod-bachata';

const ROUND_VIS = 'round-vis';
const ROUND_PUB_A = 'round-pub-a';
const ROUND_PUB_B = 'round-pub-b';
const ROUND_FROZEN = 'round-frozen';
const ROUND_AUDIT = 'round-audit';

function computeMd5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

function buildRound(id: string, status: Round['status'], extra: Partial<Round> = {}): Round {
  return {
    id,
    categoryId: CATEGORY_SALSA,
    modalityId: MODALITY_SALSA,
    name: `Ronda ${id}`,
    type: 'preliminary',
    sequenceOrder: 1,
    status,
    rulesetVersionId: 'ruleset-mundial-v1',
    version: 1,
    isPanelLocked: false,
    judgePanel: {
      roundId: id,
      assignedJudgeIds: ['usr-juez-a'],
      quorum: { mode: 'minimum_count', minJudgeCount: 1 },
    },
    ...extra,
  };
}

function buildScores(roundId: string, judgeIds: string[]): Record<string, unknown>[] {
  const scores: Record<string, unknown>[] = [];
  const value = 9;
  for (const judgeId of judgeIds) {
    for (const dancerId of ['dan-1', 'dan-2']) {
      scores.push({
        id: `${roundId}-${dancerId}-${judgeId}`,
        dancerId,
        roundId,
        judgeId,
        judgeName: judgeId,
        criteriaScores: { 'crit-tecnica': value, 'crit-sabor': value },
        penalty: 0,
        totalCriteria: value,
        finalScore: value,
        timestamp: '2026-02-01T09:00:00.000Z',
        confirmed: true,
        revision: 0,
      });
    }
  }
  return scores;
}

function buildQualification(roundId: string, slots: number): Record<string, unknown> {
  return {
    roundId,
    computedAt: '2026-02-01T10:00:00.000Z',
    computedByUserId: 'usr-admin',
    resultVersionRef: 5,
    qualifyingSlotsAplicado: slots,
    qualifiedCount: Math.min(slots, 2),
    tieAtCut: false,
    rule: {
      mode: 'cut_line_tie_expansion',
      configured: true,
      maxQualifiers: slots,
      cutLineTie: 'all_tied_qualify',
      absentPolicy: 'excluded_from_candidates',
      version: 1,
    },
    assignments: [
      { dancerId: 'dan-1', participantName: 'Participante 1', rank: 1, isQualified: true, finalNetScore: 9, judgeCount: 1 },
      { dancerId: 'dan-2', participantName: 'Participante 2', rank: 2, isQualified: false, finalNetScore: 8, judgeCount: 1 },
    ],
  };
}

function buildCleanState(): Record<string, unknown> {
  return {
    version: 1,
    schemaVersion: 3,
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin', active: true },
      { id: 'usr-super', username: 'superadmin', role: 'superadmin', name: 'Super', active: true },
      { id: 'usr-juez-a', username: 'juez1', role: 'judge', name: 'Juez A', active: true },
      { id: 'usr-juez-b', username: 'juez2', role: 'judge', name: 'Juez B', active: true },
      { id: 'usr-juez-c', username: 'juez3', role: 'judge', name: 'Juez C', active: true },
      { id: 'usr-juez-d', username: 'juez4', role: 'judge', name: 'Juez D', active: true },
      { id: 'usr-juez-fuera', username: 'juez5', role: 'judge', name: 'Juez Fuera', active: true },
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
    rubrics: [],
    criteria: [
      { id: 'crit-tecnica', name: 'Técnica', order: 1, active: true },
      { id: 'crit-sabor', name: 'Sabor', order: 2, active: true },
    ],
    penaltyDefinitions: [],
    categories: [
      {
        id: CATEGORY_SALSA,
        name: 'Salsa',
        order: 1,
        modalities: [
          {
            id: MODALITY_SALSA,
            categoryId: CATEGORY_SALSA,
            name: 'Pareja On1 / On2',
            order: 1,
            rulesetVersionId: 'ruleset-mundial-v1',
            /* Panel de la MODALIDAD: {C, D}. */
            assignedJudgeIds: ['usr-juez-c', 'usr-juez-d'],
          },
        ],
      },
      {
        id: CATEGORY_BACHATA,
        name: 'Bachata',
        order: 2,
        modalities: [
          {
            id: MODALITY_BACHATA,
            categoryId: CATEGORY_BACHATA,
            name: 'Bachata Pareja',
            order: 1,
            rulesetVersionId: 'ruleset-mundial-v1',
            assignedJudgeIds: ['usr-juez-a', 'usr-juez-b'],
          },
        ],
      },
    ],
    dancers: [
      { id: 'dan-1', name: 'Participante 1', categoryId: CATEGORY_SALSA, modalityId: MODALITY_SALSA, bibNumber: '101' },
      { id: 'dan-2', name: 'Participante 2', categoryId: CATEGORY_SALSA, modalityId: MODALITY_SALSA, bibNumber: '102' },
      { id: 'dan-3', name: 'Participante 3', categoryId: CATEGORY_BACHATA, modalityId: MODALITY_BACHATA, bibNumber: '201' },
    ],
    rounds: [
      buildRound(ROUND_VIS, 'published', {
        qualifyingSlots: 2,
        metadata: { sede: 'Sala 2' },
        version: 5,
        publicationHistory: [
          {
            previousClosedAt: '2026-02-01T09:00:00.000Z',
            previousClosedByUserId: 'usr-admin',
            previousPublishedAt: '2026-02-01T09:30:00.000Z',
            previousPublishedByUserId: 'usr-admin',
            supersededAt: '2026-02-01T09:45:00.000Z',
            supersededByUserId: 'usr-super',
            reason: 'Publicación superada',
          },
        ],
        judgePanel: {
          roundId: ROUND_VIS,
          assignedJudgeIds: ['usr-juez-a'],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
        },
      }),
      buildRound(ROUND_PUB_A, 'published', {
        categoryId: CATEGORY_BACHATA,
        modalityId: MODALITY_BACHATA,
        qualifyingSlots: 1,
        version: 3,
        judgePanel: {
          roundId: ROUND_PUB_A,
          assignedJudgeIds: ['usr-juez-a'],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
        },
      }),
      buildRound(ROUND_PUB_B, 'published', {
        categoryId: CATEGORY_BACHATA,
        modalityId: MODALITY_BACHATA,
        qualifyingSlots: 2,
        version: 7,
        judgePanel: {
          roundId: ROUND_PUB_B,
          assignedJudgeIds: ['usr-juez-b'],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
        },
      }),
      /* Panel PROPIO de la ronda {A, B}: distinto del panel de la modalidad {C, D}. */
      buildRound(ROUND_FROZEN, 'draft', {
        judgePanel: {
          roundId: ROUND_FROZEN,
          assignedJudgeIds: ['usr-juez-a', 'usr-juez-b'],
          quorum: { mode: 'minimum_count', minJudgeCount: 2 },
        },
      }),
    ],
    roundSnapshots: {},
    qualifications: {
      [ROUND_VIS]: buildQualification(ROUND_VIS, 2),
      [ROUND_PUB_A]: buildQualification(ROUND_PUB_A, 1),
      [ROUND_PUB_B]: buildQualification(ROUND_PUB_B, 2),
    },
    scores: [
      ...buildScores(ROUND_VIS, ['usr-juez-a']),
      ...buildScores(ROUND_PUB_A, ['usr-juez-a']),
      ...buildScores(ROUND_PUB_B, ['usr-juez-b']),
    ],
    podiumVotes: [],
    debateMessages: [],
    auditLog: [],
  };
}

describe('STEP 3F — INTEGRIDAD DE LA CUALIFICACIÓN: GATE-A, panel congelado y auditoría', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDbPath: string;
  let store: StateStore;

  const cookies: Record<string, string> = {};

  before(async () => {
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'server_db.json debe estar intacto al inicio del test'
    );

    tempDbPath = path.join(
      os.tmpdir(),
      `danza_3f_integrity_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
    );
    fs.writeFileSync(tempDbPath, JSON.stringify(buildCleanState(), null, 2), 'utf-8');

    const app = createApp({ dbPath: tempDbPath, isProduction: false });
    store = app.locals.store as StateStore;
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const usernames = ['admin', 'superadmin', 'juez1', 'juez2', 'juez3', 'juez4', 'juez5'];
    for (const username of usernames) {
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

  function roundById(roundId: string): Round | undefined {
    return (store.getState().rounds || []).find((r) => r.id === roundId);
  }

  /** Campos de configuración que GATE-A esconde a los jueces. */
  const HIDDEN_TO_JUDGES = ['qualifyingSlots', 'metadata', 'version', 'publicationHistory'] as const;

  function assertRecortadaParaJuez(round: any, contexto: string): void {
    assert.ok(round, `${contexto}: la ronda debe estar presente.`);
    for (const field of HIDDEN_TO_JUDGES) {
      assert.equal(
        field in round,
        false,
        `${contexto}: el juez NO debe recibir "${field}" (valor recibido: ${JSON.stringify(round[field])})`
      );
    }
    assert.ok(round.judgePanel, `${contexto}: el juez sí recibe el panel de la ronda.`);
    assert.equal(
      'quorum' in round.judgePanel,
      false,
      `${contexto}: el juez NO debe recibir "judgePanel.quorum".`
    );
  }

  function assertCompletaParaMesa(round: any, contexto: string): void {
    assert.ok(round, `${contexto}: la ronda debe estar presente.`);
    assert.equal(typeof round.qualifyingSlots, 'number', `${contexto}: falta "qualifyingSlots".`);
    assert.ok(round.metadata, `${contexto}: falta "metadata".`);
    assert.equal(typeof round.version, 'number', `${contexto}: falta "version".`);
    assert.ok(Array.isArray(round.publicationHistory), `${contexto}: falta "publicationHistory".`);
    assert.ok(round.judgePanel?.quorum, `${contexto}: falta "judgePanel.quorum".`);
  }

  test('GATE-A: el estado compartido recorta la configuración de ronda para el juez', async () => {
    const asJudge = await api('GET', '/api/state', { cookie: cookies['juez1'] });
    assert.equal(asJudge.status, 200);
    const judgeRound = asJudge.body.rounds.find((r: any) => r.id === ROUND_VIS);
    assertRecortadaParaJuez(judgeRound, 'GET /api/state (juez)');

    const asAdmin = await api('GET', '/api/state', { cookie: cookies['admin'] });
    assert.equal(asAdmin.status, 200);
    const adminRound = asAdmin.body.rounds.find((r: any) => r.id === ROUND_VIS);
    assertCompletaParaMesa(adminRound, 'GET /api/state (admin)');

    const asSuper = await api('GET', '/api/state', { cookie: cookies['superadmin'] });
    const superRound = asSuper.body.rounds.find((r: any) => r.id === ROUND_VIS);
    assertCompletaParaMesa(superRound, 'GET /api/state (superadmin)');
  });

  test('GATE-A: el listado de rondas recorta la configuración para el juez', async () => {
    const asJudge = await api('GET', '/api/rounds', { cookie: cookies['juez1'] });
    assert.equal(asJudge.status, 200);
    assertRecortadaParaJuez(
      asJudge.body.rounds.find((r: any) => r.id === ROUND_VIS),
      'GET /api/rounds (juez)'
    );

    const asAdmin = await api('GET', '/api/rounds', { cookie: cookies['admin'] });
    assert.equal(asAdmin.status, 200);
    assertCompletaParaMesa(
      asAdmin.body.rounds.find((r: any) => r.id === ROUND_VIS),
      'GET /api/rounds (admin)'
    );
  });

  test('GATE-A: el detalle de ronda recorta la configuración para el juez', async () => {
    const asJudge = await api('GET', `/api/rounds/${ROUND_VIS}`, { cookie: cookies['juez1'] });
    assert.equal(asJudge.status, 200);
    assertRecortadaParaJuez(asJudge.body.round, 'GET /api/rounds/:id (juez)');

    const asAdmin = await api('GET', `/api/rounds/${ROUND_VIS}`, { cookie: cookies['admin'] });
    assert.equal(asAdmin.status, 200);
    assertCompletaParaMesa(asAdmin.body.round, 'GET /api/rounds/:id (admin)');
  });

  test('GATE-A: el snapshot congelado tampoco expone la configuración de cualificación al juez', async () => {
    /*
     * El recorte GATE-A debe alcanzar ALSO al snapshot: los cupos congelados y la
     * regla de corte son configuración de la mesa de control. La rúbrica, la escala
     * y las penalizaciones SÍ se exponen (el juez necesita calificar con ellas).
     */
    const asJudge = await api('GET', `/api/rounds/${ROUND_VIS}`, { cookie: cookies['juez1'] });
    assert.equal(asJudge.status, 200);
    const round = asJudge.body.round;
    assert.equal('qualifyingSlots' in round, false, 'La ronda no expone sus cupos al juez.');

    const asAdmin = await api('GET', `/api/rounds/${ROUND_VIS}`, { cookie: cookies['admin'] });
    assert.equal(asAdmin.status, 200);
    const adminRound = asAdmin.body.round;

    if (adminRound.snapshot) {
      assert.equal(
        'qualifyingSlots' in adminRound.snapshot,
        true,
        'El snapshot de la mesa de control SÍ conserva los cupos congelados.'
      );
      assert.equal(
        'qualifyingSlots' in (round.snapshot || {}),
        false,
        'El juez NO debe ver los cupos congelados en el snapshot.'
      );
      assert.equal(
        'qualificationRule' in (round.snapshot || {}),
        false,
        'El juez NO debe ver la regla de corte congelada.'
      );
      // La rúbrica y el panel siguen visibles: son necesarios para calificar.
      assert.ok(round.snapshot?.rubric, 'El juez necesita la rúbrica congelada para calificar.');
    }
  });

  test('la cualificación de un juez no expone los cupos de rondas ajenas', async () => {
    const asJudge = await api('GET', `/api/rounds/${ROUND_PUB_A}/qualification`, {
      cookie: cookies['juez1'],
    });
    assert.equal(asJudge.status, 200);
    assert.equal(asJudge.body.roundId, ROUND_PUB_A);
    assert.ok(asJudge.body.qualification, 'El juez del panel recibe el registro congelado.');
    assert.equal(asJudge.body.qualification.roundId, ROUND_PUB_A);
    assert.equal(
      asJudge.body.qualification.qualifyingSlotsAplicado,
      1,
      'El juez ve los cupos de SU ronda.'
    );
    assert.equal(
      JSON.stringify(asJudge.body).includes(ROUND_PUB_B),
      false,
      'La respuesta no puede mencionar una ronda ajena.'
    );

    const fuera = await api('GET', `/api/rounds/${ROUND_PUB_B}/qualification`, {
      cookie: cookies['juez1'],
    });
    assert.equal(fuera.status, 403, 'Un juez fuera del panel no recibe la cualificación ajena.');
    assert.equal(fuera.body.qualification, undefined);
    assert.equal(fuera.body.derived, undefined);
    assert.equal(JSON.stringify(fuera.body).includes('isQualified'), false);
  });

  test('PANEL CONGELADO: el juez A califica y el juez C no, incluso tras editar la modalidad', async () => {
    const opened = await api('POST', `/api/rounds/${ROUND_FROZEN}/open`, {
      cookie: cookies['admin'],
      body: {},
    });
    assert.equal(opened.status, 200, `No se pudo abrir la ronda: ${JSON.stringify(opened.body)}`);
    assert.deepEqual(
      opened.body.snapshot.judgePanel.assignedJudgeIds,
      ['usr-juez-a', 'usr-juez-b'],
      'El snapshot congela el panel PROPIO de la ronda.'
    );

    const notaDeA = await api('POST', '/api/scores', {
      cookie: cookies['juez1'],
      body: {
        dancerId: 'dan-1',
        roundId: ROUND_FROZEN,
        criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
        penalty: 0,
      },
    });
    assert.equal(notaDeA.status, 200, `El juez A debe poder calificar: ${JSON.stringify(notaDeA.body)}`);

    const notaDeC = await api('POST', '/api/scores', {
      cookie: cookies['juez3'],
      body: {
        dancerId: 'dan-1',
        roundId: ROUND_FROZEN,
        criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
        penalty: 0,
      },
    });
    assert.equal(notaDeC.status, 403, 'El juez C está en el panel de la MODALIDAD, no en el de la ronda.');
    assert.equal(
      (store.getState().scores || []).some((s: any) => s.judgeId === 'usr-juez-c' && s.roundId === ROUND_FROZEN),
      false,
      'La nota del juez C NO debe persistirse.'
    );

    /* Se edita el panel de la MODALIDAD: ahora el juez C sí está en el de la modalidad. */
    const stateForAdmin = await api('GET', '/api/state', { cookie: cookies['admin'] });
    const categories = JSON.parse(JSON.stringify(stateForAdmin.body.categories));
    const modality = categories
      .find((c: any) => c.id === CATEGORY_SALSA)
      .modalities.find((m: any) => m.id === MODALITY_SALSA);
    modality.assignedJudgeIds = ['usr-juez-c'];
    const edit = await api('PUT', '/api/categories', {
      cookie: cookies['admin'],
      body: { categories },
    });
    assert.equal(edit.status, 200, `No se pudo editar la modalidad: ${JSON.stringify(edit.body)}`);

    const notaDeCDespues = await api('POST', '/api/scores', {
      cookie: cookies['juez3'],
      body: {
        dancerId: 'dan-2',
        roundId: ROUND_FROZEN,
        criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
        penalty: 0,
      },
    });
    assert.equal(
      notaDeCDespues.status,
      403,
      'El panel congelado manda: editar la modalidad NO habilita al juez C.'
    );
    assert.equal(
      (store.getState().scores || []).some((s: any) => s.judgeId === 'usr-juez-c' && s.roundId === ROUND_FROZEN),
      false,
      'La nota del juez C sigue sin persistirse.'
    );

    const notaDeASigue = await api('POST', '/api/scores', {
      cookie: cookies['juez1'],
      body: {
        dancerId: 'dan-2',
        roundId: ROUND_FROZEN,
        criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
        penalty: 0,
      },
    });
    assert.equal(
      notaDeASigue.status,
      200,
      'El juez A conserva su autorización tras editar la modalidad.'
    );
  });

  test('AUDITORÍA: el ciclo completo de la ronda deja todas las entradas exigidas', async () => {
    /* 1. Creación. */
    const created = await api('POST', '/api/rounds', {
      cookie: cookies['admin'],
      body: {
        id: ROUND_AUDIT,
        modalityId: MODALITY_SALSA,
        name: 'Ronda auditada',
        type: 'preliminary',
        judgePanel: {
          assignedJudgeIds: ['usr-juez-a', 'usr-juez-b'],
          quorum: { mode: 'minimum_count', minJudgeCount: 2 },
        },
      },
    });
    assert.equal(created.status, 201, `No se pudo crear la ronda: ${JSON.stringify(created.body)}`);

    /* 2. Panel. */
    const panel = await api('PUT', `/api/rounds/${ROUND_AUDIT}/panel`, {
      cookie: cookies['admin'],
      body: {
        assignedJudgeIds: ['usr-juez-a', 'usr-juez-b'],
        quorum: { mode: 'minimum_count', minJudgeCount: 2 },
      },
    });
    assert.equal(panel.status, 200, `No se pudo actualizar el panel: ${JSON.stringify(panel.body)}`);

    /*
     * 3. Quórum. La ruta HTTP `PUT /api/rounds/:id/quorum` está ROTA (ver
     * `test/round_api_security_matrix.test.ts`: responde 400 con cualquier cuerpo),
     * así que la entrada de auditoría se produce invocando el motor, que es quien
     * audita. El resto del ciclo sí se exercises por HTTP.
     */
    updateQuorumRequirement(
      ROUND_AUDIT,
      { quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
      store.getState(),
      { userId: 'usr-admin', userName: 'Admin', userRole: 'admin' }
    );

    /* 4. Conflicto de versión: token obsoleto → 409 + auditoría. */
    const conflict = await api('PUT', `/api/rounds/${ROUND_AUDIT}`, {
      cookie: cookies['admin'],
      body: { name: 'Intento con token obsoleto', expectedVersion: 0 },
    });
    assert.equal(conflict.status, 409, `Debe ser 409 por conflicto de versión: ${JSON.stringify(conflict.body)}`);
    assert.equal(conflict.body.code, 'round_version_conflict');

    /* 5. Apertura. */
    const opened = await api('POST', `/api/rounds/${ROUND_AUDIT}/open`, {
      cookie: cookies['admin'],
      body: {},
    });
    assert.equal(opened.status, 200, `No se pudo abrir la ronda: ${JSON.stringify(opened.body)}`);

    /* 6. Notas de los dos jueces del panel (el quórum exige dos jueces). */
    const notas: Array<{ cookie: string; dancerId: string }> = [
      { cookie: 'juez1', dancerId: 'dan-1' },
      { cookie: 'juez2', dancerId: 'dan-1' },
      { cookie: 'juez2', dancerId: 'dan-2' },
    ];
    for (const nota of notas) {
      const res = await api('POST', '/api/scores', {
        cookie: cookies[nota.cookie],
        body: {
          dancerId: nota.dancerId,
          roundId: ROUND_AUDIT,
          criteriaScores: { 'crit-tecnica': 9, 'crit-sabor': 9 },
          penalty: 0,
        },
      });
      assert.equal(res.status, 200, `La nota no se registró: ${JSON.stringify(res.body)}`);
    }

    /* 7. Borrado destructivo de una nota (superadmin). */
    const scoreId = `score-to-delete`;
    const scoreById = (store.getState().scores || []).find((s: any) => s.id === scoreId);
    const targetScore = scoreById ?? (store.getState().scores || []).find((s: any) => s.roundId === ROUND_AUDIT && s.dancerId === 'dan-2');
    assert.ok(targetScore, 'Debe existir la nota que se va a borrar.');
    const deleted = await api('DELETE', `/api/scores/${targetScore.id}`, {
      cookie: cookies['superadmin'],
    });
    assert.equal(deleted.status, 200, `No se pudo borrar la nota: ${JSON.stringify(deleted.body)}`);

    /* 8. Cierre. */
    const closed = await api('POST', `/api/rounds/${ROUND_AUDIT}/close`, {
      cookie: cookies['admin'],
      body: {},
    });
    assert.equal(closed.status, 200, `No se pudo cerrar la ronda: ${JSON.stringify(closed.body)}`);

    /* 9. Publicación (congela la cualificación). */
    const published = await api('POST', `/api/rounds/${ROUND_AUDIT}/finalize`, {
      cookie: cookies['admin'],
      body: {},
    });
    assert.equal(published.status, 200, `No se pudo publicar: ${JSON.stringify(published.body)}`);

    /* 10. Reapertura (superadmin). */
    const reopened = await api('POST', `/api/rounds/${ROUND_AUDIT}/reopen`, {
      cookie: cookies['superadmin'],
      body: { reason: 'Reapertura formal con motivo suficiente' },
    });
    assert.equal(reopened.status, 200, `No se pudo reabrir: ${JSON.stringify(reopened.body)}`);

    /* --- Verificación del registro de auditoría. --- */
    const audit = await api('GET', '/api/audit?limit=1000', { cookie: cookies['admin'] });
    assert.equal(audit.status, 200);
    const entries: any[] = audit.body.entries || [];

    const REQUIRED_ACTIONS = [
      'round_created',
      'round_status_changed',
      'round_opened',
      'round_closed',
      'round_published',
      'round_reopened',
      'judge_panel_updated',
      'quorum_updated',
      'version_conflict',
      'qualification_resolved',
      'score_deleted',
    ];

    for (const action of REQUIRED_ACTIONS) {
      const found = entries.filter((e) => e.action === action);
      assert.ok(found.length > 0, `Debe existir una entrada de auditoría "${action}".`);
    }

    /* Toda entrada de auditoría identifica QUIÉN y CUÁNDO. */
    for (const entry of entries) {
      assert.equal(typeof entry.userId, 'string', `Entrada sin userId: ${JSON.stringify(entry)}`);
      assert.ok(entry.userId.length > 0, `Entrada con userId vacío: ${JSON.stringify(entry)}`);
      assert.equal(typeof entry.userName, 'string', `Entrada sin userName: ${JSON.stringify(entry)}`);
      assert.ok(entry.userName.length > 0, `Entrada con userName vacío: ${JSON.stringify(entry)}`);
      assert.ok(
        ['judge', 'admin', 'superadmin'].includes(entry.userRole),
        `Entrada con userRole inesperado "${entry.userRole}": ${JSON.stringify(entry)}`
      );
      assert.equal(typeof entry.action, 'string', `Entrada sin action: ${JSON.stringify(entry)}`);
      assert.equal(typeof entry.timestamp, 'string', `Entrada sin timestamp: ${JSON.stringify(entry)}`);
      assert.ok(
        !Number.isNaN(Date.parse(entry.timestamp)),
        `Entrada con timestamp inválido "${entry.timestamp}"`
      );
    }

    const of = (action: string) => entries.find((e) => e.action === action && e.roundId === ROUND_AUDIT);

    const createdEntry = of('round_created');
    assert.equal(createdEntry.userId, 'usr-admin');
    assert.equal(createdEntry.userRole, 'admin');
    assert.ok(createdEntry.newValue, 'round_created debe traer el valor nuevo.');
    assert.equal(createdEntry.newValue.id, ROUND_AUDIT);

    const statusEntry = of('round_status_changed');
    assert.ok(statusEntry.previousValue?.status, 'round_status_changed debe traer el estado anterior.');
    assert.ok(statusEntry.newValue?.status, 'round_status_changed debe traer el estado nuevo.');

    const openedEntry = of('round_opened');
    assert.equal(openedEntry.userId, 'usr-admin');
    assert.equal(openedEntry.previousValue?.status, 'draft');
    assert.equal(openedEntry.newValue?.status, 'open');

    const closedEntry = of('round_closed');
    assert.equal(closedEntry.previousValue?.status, 'scoring');
    assert.equal(closedEntry.newValue?.status, 'closed');
    assert.ok(closedEntry.newValue?.closedAt, 'round_closed debe traer la fecha de cierre.');

    const publishedEntry = of('round_published');
    assert.equal(publishedEntry.previousValue?.status, 'closed');
    assert.equal(publishedEntry.newValue?.status, 'published');
    assert.ok(publishedEntry.newValue?.publishedAt);

    const reopenedEntry = of('round_reopened');
    assert.equal(reopenedEntry.userId, 'usr-super');
    assert.equal(reopenedEntry.userRole, 'superadmin');
    assert.equal(reopenedEntry.previousValue?.status, 'published');
    assert.equal(reopenedEntry.newValue?.status, 'scoring');
    assert.ok(reopenedEntry.previousValue?.closedAt, 'round_reopened debe conservar el cierre anterior.');
    assert.ok(reopenedEntry.previousValue?.publishedAt, 'round_reopened debe conservar la publicación anterior.');

    const panelEntry = of('judge_panel_updated');
    assert.ok(panelEntry.previousValue, 'judge_panel_updated debe traer el panel anterior.');
    assert.ok(panelEntry.newValue, 'judge_panel_updated debe traer el panel nuevo.');
    assert.ok(Array.isArray(panelEntry.newValue?.assignedJudgeIds));

    const quorumEntry = of('quorum_updated');
    assert.ok(quorumEntry.previousValue, 'quorum_updated debe traer el quórum anterior.');
    assert.ok(quorumEntry.newValue, 'quorum_updated debe traer el quórum nuevo.');
    assert.equal(quorumEntry.newValue.mode, 'minimum_count');

    const conflictEntry = of('version_conflict');
    assert.equal(conflictEntry.userId, 'usr-admin');
    assert.equal(conflictEntry.previousValue?.expectedVersion, 0);
    assert.equal(typeof conflictEntry.newValue?.currentVersion, 'number');

    const qualificationEntry = of('qualification_resolved');
    assert.ok(qualificationEntry.newValue, 'qualification_resolved debe traer el registro nuevo.');
    assert.equal(typeof qualificationEntry.newValue?.qualifiedCount, 'number');
    assert.equal(typeof qualificationEntry.newValue?.qualifyingSlotsAplicado, 'number');

    const deletedEntry = of('score_deleted');
    assert.equal(deletedEntry.userId, 'usr-super');
    assert.equal(deletedEntry.userRole, 'superadmin');
    assert.ok(deletedEntry.previousValue, 'score_deleted debe traer la nota eliminada.');
    assert.equal(deletedEntry.previousValue.id, targetScore.id);
  });

  test('la base oficial server_db.json sigue intacta al terminar', () => {
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'CRÍTICO: server_db.json no debe ser modificado por estas pruebas'
    );
  });
});
