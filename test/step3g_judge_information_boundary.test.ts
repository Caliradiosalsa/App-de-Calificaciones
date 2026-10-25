/**
 * STEP 3G — WS-A: FRONTERA DE INFORMACIÓN DEL JUEZ
 *
 * Contrato: §8 (WS-A), §12.2 (deriva de cualificación) y §24 (AC-3G-01..04,
 * AC-3G-17 y la parte HTTP de AC-3G-23) de
 * `docs/PHASE 3 — STEP 3G — ARCHITECTURE CONTRACT.md`.
 *
 * Invariantes que demuestra este archivo:
 *
 * 1. Un JUEZ no recibe configuración de mesa de control por `GET /api/state`,
 *    `GET /api/rounds` ni `GET /api/rounds/:id`: ni en la ronda, ni en el
 *    snapshot, ni en el mapa `roundSnapshots`, ni en categorías/ediciones.
 * 2. LA MEMBRESÍA DEL PANEL SÍ SE CONSERVA (`assignedJudgeIds`, ronda y
 *    modalidad): sin ella el podio del juez puntuaría 0 y se romperían los
 *    votos de empate y las citaciones de debate (ADR-3G-015). Este es el par
 *    positivo que impide "recortar de más".
 * 3. El cuórum es admin-only; el juez recibe un payload MÍNIMO de progreso.
 * 4. Admin y Superadmin conservan la visibilidad completa (par positivo).
 * 5. La deriva de cualificación es SOLO LECTURA, solo para la mesa de control,
 *    y no contiene `assignments` ni `isQualified`.
 * 6. Ninguna ruta escribe ni muta una cualificación (no hay endpoint de
 *    recálculo: DEFERRED-3G-01).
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
import type { StateStore } from '../src/server/stateStore.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

const CATEGORY_SALSA = 'cat-salsa';
const MODALITY_SALSA = 'mod-on1';
const ROUND_PUBLISHED = 'round-3g-published';
const ROUND_DRAFT = 'round-3g-draft';

/** Configuración que NUNCA debe llegar a un juez (AC-3G-01). */
const HIDDEN_ROUND_KEYS = [
  'qualifyingSlots',
  'qualificationRule',
  'additionalMedalists',
  'metadata',
  'version',
  'publicationHistory',
] as const;

/** Configuración que NUNCA debe llegar a un juez dentro del snapshot (AC-3G-03). */
const HIDDEN_SNAPSHOT_KEYS = [
  'qualifyingSlots',
  'qualificationRule',
  'additionalMedalists',
  'metadata',
] as const;

function computeMd5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

function buildSnapshot(roundId: string): Record<string, unknown> {
  return {
    roundId,
    capturedAt: '2026-02-01T09:00:00.000Z',
    roundType: 'final',
    /* Necesario para calificar: DEBE sobrevivir al recorte. */
    rubric: {
      id: 'rubric-mundial-v1',
      name: 'Rúbrica Mundial',
      criteria: [
        { id: 'crit-tecnica', name: 'Técnica', weight: 1, order: 1 },
        { id: 'crit-sabor', name: 'Sabor', weight: 1, order: 2 },
      ],
    },
    scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.1] },
    penaltyPolicy: {
      signConvention: 'deduction_positive',
      deductionMethod: 'per_judge',
      maxPenalty: 5,
    },
    /* La membresía congelada es necesaria (podio/votos/citaciones). */
    judgePanel: {
      roundId,
      assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
      quorum: { mode: 'minimum_count', minJudgeCount: 2 },
      headJudgeId: 'usr-juez-1',
      authorizedPenaltyJudgeIds: ['usr-juez-1'],
    },
    /* Configuración de mesa: NO debe llegar al juez. */
    qualifyingSlots: 1,
    qualificationRule: {
      mode: 'cut_line_tie_expansion',
      configured: true,
      maxQualifiers: 1,
      cutLineTie: 'all_tied_qualify',
      absentPolicy: 'excluded_from_candidates',
      version: 1,
    },
    additionalMedalists: 1,
    metadata: { mesa: 'Control 1', observaciones: 'interno' },
  };
}

function buildQualificationRecord(): Record<string, unknown> {
  return {
    roundId: ROUND_PUBLISHED,
    computedAt: '2026-02-01T10:00:00.000Z',
    computedByUserId: 'usr-admin',
    resultVersionRef: 5,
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
    /*
     * CONGELADO: dan-1 clasificó. La derivación viva (notas de abajo) coloca a
     * dan-2 primero, así que la señal de deriva debe detectar AMBOS ids.
     */
    assignments: [
      {
        dancerId: 'dan-1',
        participantName: 'Participante 1',
        rank: 1,
        isQualified: true,
        finalNetScore: 9,
        judgeCount: 2,
      },
      {
        dancerId: 'dan-2',
        participantName: 'Participante 2',
        rank: 2,
        isQualified: false,
        finalNetScore: 8,
        judgeCount: 2,
      },
    ],
  };
}

function buildCleanState(): Record<string, unknown> {
  const snapshot = buildSnapshot(ROUND_PUBLISHED);
  const qualification = buildQualificationRecord();

  return {
    version: 11,
    schemaVersion: 3,
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin', active: true },
      { id: 'usr-super', username: 'superadmin', role: 'superadmin', name: 'Super', active: true },
      { id: 'usr-juez-1', username: 'juez1', role: 'judge', name: 'Juez A', active: true },
      { id: 'usr-juez-2', username: 'juez2', role: 'judge', name: 'Juez B', active: true },
      { id: 'usr-juez-3', username: 'juez3', role: 'judge', name: 'Juez C (fuera)', active: true },
    ],
    competitions: [
      {
        id: 'comp-3g',
        name: 'Certamen 3G',
        slug: 'certamen-3g',
        country: 'Colombia',
        city: 'Cali',
        activeEditionId: 'edition-3g',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    editions: [
      {
        id: 'edition-3g',
        competitionId: 'comp-3g',
        name: 'Edición 3G',
        year: 2026,
        startDate: '2026-02-01',
        endDate: '2026-02-02',
        status: 'in_progress',
        activeRulesetVersionId: 'ruleset-mundial-v1',
        defaultScaleMin: 5,
        defaultScaleMax: 10,
        defaultIncrementSteps: [0.1],
        usesBibNumber: false,
        /* Configuración de mesa: oculta al juez. */
        additionalMedalists: 1,
      },
    ],
    rulesets: [
      {
        id: 'ruleset-mundial',
        competitionId: 'comp-3g',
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
        scoringScale: { minScore: 5, maxScore: 10, precisionDecimals: 2, stepIncrements: [0.1] },
        penaltyPolicy: {
          signConvention: 'deduction_positive',
          deductionMethod: 'per_judge',
          maxPenalty: 5,
        },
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
        editionId: 'edition-3g',
        /* Configuración de mesa: oculta al juez. */
        additionalMedalists: 1,
        modalities: [
          {
            id: MODALITY_SALSA,
            categoryId: CATEGORY_SALSA,
            name: 'Pareja On1',
            order: 1,
            rulesetVersionId: 'ruleset-mundial-v1',
            /* MEMBRESÍA: debe seguir visible para el juez. */
            assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
            /* Configuración de mesa: oculta al juez. */
            additionalMedalists: 1,
          },
        ],
      },
    ],
    dancers: [
      {
        id: 'dan-1',
        name: 'Participante 1',
        categoryId: CATEGORY_SALSA,
        modalityId: MODALITY_SALSA,
        bibNumber: '101',
      },
      {
        id: 'dan-2',
        name: 'Participante 2',
        categoryId: CATEGORY_SALSA,
        modalityId: MODALITY_SALSA,
        bibNumber: '102',
      },
    ],
    rounds: [
      {
        id: ROUND_PUBLISHED,
        categoryId: CATEGORY_SALSA,
        modalityId: MODALITY_SALSA,
        name: 'Final 3G',
        type: 'final',
        sequenceOrder: 1,
        status: 'published',
        rulesetVersionId: 'ruleset-mundial-v1',
        qualifyingSlots: 1,
        metadata: { mesa: 'Control 1', observaciones: 'interno' },
        version: 5,
        isPanelLocked: true,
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
          roundId: ROUND_PUBLISHED,
          assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
          quorum: { mode: 'minimum_count', minJudgeCount: 2 },
          headJudgeId: 'usr-juez-1',
          authorizedPenaltyJudgeIds: ['usr-juez-1'],
        },
        snapshot,
      },
      {
        id: ROUND_DRAFT,
        categoryId: CATEGORY_SALSA,
        modalityId: MODALITY_SALSA,
        name: 'Borrador 3G',
        type: 'preliminary',
        sequenceOrder: 2,
        status: 'draft',
        rulesetVersionId: 'ruleset-mundial-v1',
        qualifyingSlots: 2,
        metadata: { mesa: 'Control 2' },
        version: 1,
        isPanelLocked: false,
        publicationHistory: [],
        judgePanel: {
          roundId: ROUND_DRAFT,
          assignedJudgeIds: ['usr-juez-1'],
          quorum: { mode: 'minimum_count', minJudgeCount: 1 },
          headJudgeId: 'usr-juez-1',
          authorizedPenaltyJudgeIds: [],
        },
      },
    ],
    roundSnapshots: {
      [ROUND_PUBLISHED]: buildSnapshot(ROUND_PUBLISHED),
    },
    qualifications: {
      [ROUND_PUBLISHED]: qualification,
    },
    qualificationHistory: {
      [ROUND_PUBLISHED]: [
        { ...buildQualificationRecord(), supersedes: 'qual-anterior-3g' },
      ],
    },
    scores: [
      {
        id: 'score-3g-1',
        dancerId: 'dan-1',
        roundId: ROUND_PUBLISHED,
        judgeId: 'usr-juez-1',
        judgeName: 'Juez A',
        criteriaScores: { 'crit-tecnica': 8, 'crit-sabor': 8 },
        penalty: 0,
        totalCriteria: 8,
        finalScore: 8,
        timestamp: '2026-02-01T09:10:00.000Z',
        confirmed: true,
        revision: 0,
      },
      {
        id: 'score-3g-2',
        dancerId: 'dan-2',
        roundId: ROUND_PUBLISHED,
        judgeId: 'usr-juez-1',
        judgeName: 'Juez A',
        criteriaScores: { 'crit-tecnica': 9.5, 'crit-sabor': 9.5 },
        penalty: 0,
        totalCriteria: 9.5,
        finalScore: 9.5,
        timestamp: '2026-02-01T09:11:00.000Z',
        confirmed: true,
        revision: 0,
      },
    ],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    auditLog: [],
  };
}

describe('STEP 3G — WS-A: frontera de información del juez', () => {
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
      `danza_3g_boundary_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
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

    for (const username of ['admin', 'superadmin', 'juez1', 'juez2', 'juez3']) {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          password: username === 'superadmin' ? 'super' : username,
        }),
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

  /**
   * Canario de fixture (§23.3): si el fixture se vaciara, las comprobaciones de
   * ausencia pasarían trivialmente. Se exige contenido ANTES de comparar.
   */
  function assertFixtureCanary(): void {
    const state = store.getState();
    assert.ok((state.rounds || []).length >= 2, 'canario: el fixture debe tener rondas');
    assert.ok(state.scores.length >= 2, 'canario: el fixture debe tener notas');
    assert.ok(state.qualifications?.[ROUND_PUBLISHED], 'canario: debe existir cualificación congelada');
    assert.ok(
      state.roundSnapshots?.[ROUND_PUBLISHED],
      'canario: debe existir snapshot en el mapa roundSnapshots'
    );
    assert.ok(
      state.categories[0]!.modalities[0]!.assignedJudgeIds!.length >= 2,
      'canario: la modalidad debe tener panel asignado'
    );
  }

  /** AC-3G-01: ninguna clave de mesa de control en la ronda. */
  function assertRoundTrimmed(round: any, contexto: string): void {
    assert.ok(round, `${contexto}: la ronda debe estar presente.`);
    for (const field of HIDDEN_ROUND_KEYS) {
      assert.equal(
        field in round,
        false,
        `${contexto}: el juez NO debe recibir "${field}" (recibido: ${JSON.stringify(round[field])})`
      );
    }
    assert.ok(round.judgePanel, `${contexto}: el panel debe seguir presente.`);
    for (const field of ['quorum', 'headJudgeId', 'authorizedPenaltyJudgeIds'] as const) {
      assert.equal(
        field in round.judgePanel,
        false,
        `${contexto}: el juez NO debe recibir "judgePanel.${field}".`
      );
    }
    /* Par positivo imprescindible: la MEMBRESÍA se conserva. */
    assert.deepEqual(
      round.judgePanel.assignedJudgeIds,
      ['usr-juez-1', 'usr-juez-2'],
      `${contexto}: la membresía del panel DEBE seguir visible (podio/votos/citaciones).`
    );
    if (round.snapshot) {
      assertSnapshotTrimmed(round.snapshot, `${contexto} (snapshot)`);
    }
  }

  /** AC-3G-03: el snapshot conserva lo necesario para calificar y nada más. */
  function assertSnapshotTrimmed(snapshot: any, contexto: string): void {
    for (const field of HIDDEN_SNAPSHOT_KEYS) {
      assert.equal(
        field in snapshot,
        false,
        `${contexto}: el juez NO debe recibir "snapshot.${field}".`
      );
    }
    assert.ok(snapshot.rubric, `${contexto}: la rúbrica congelada ES necesaria para calificar.`);
    assert.ok(snapshot.scoringScale, `${contexto}: la escala congelada ES necesaria.`);
    assert.ok(snapshot.penaltyPolicy, `${contexto}: las penalizaciones congeladas SON necesarias.`);
    assert.ok(snapshot.judgePanel, `${contexto}: el panel congelado debe seguir presente.`);
    assert.deepEqual(
      snapshot.judgePanel.assignedJudgeIds,
      ['usr-juez-1', 'usr-juez-2'],
      `${contexto}: la membresía congelada DEBE seguir visible.`
    );
    for (const field of ['quorum', 'headJudgeId', 'authorizedPenaltyJudgeIds'] as const) {
      assert.equal(
        field in snapshot.judgePanel,
        false,
        `${contexto}: el juez NO debe recibir "snapshot.judgePanel.${field}".`
      );
    }
  }

  /** AC-3G-04: la mesa de control conserva TODO. */
  function assertRoundComplete(round: any, contexto: string): void {
    assert.ok(round, `${contexto}: la ronda debe estar presente.`);
    assert.equal(typeof round.qualifyingSlots, 'number', `${contexto}: falta "qualifyingSlots".`);
    assert.ok(round.metadata, `${contexto}: falta "metadata".`);
    assert.equal(typeof round.version, 'number', `${contexto}: falta "version".`);
    assert.ok(Array.isArray(round.publicationHistory), `${contexto}: falta "publicationHistory".`);
    assert.ok(round.judgePanel?.quorum, `${contexto}: falta "judgePanel.quorum".`);
    assert.equal(typeof round.judgePanel?.headJudgeId, 'string', `${contexto}: falta "headJudgeId".`);
    assert.ok(
      Array.isArray(round.judgePanel?.authorizedPenaltyJudgeIds),
      `${contexto}: falta "authorizedPenaltyJudgeIds".`
    );
    if (round.snapshot) {
      assert.equal(
        typeof round.snapshot.qualifyingSlots,
        'number',
        `${contexto}: el snapshot de la mesa conserva los cupos congelados.`
      );
      assert.ok(round.snapshot.qualificationRule, `${contexto}: falta "snapshot.qualificationRule".`);
      assert.equal(
        typeof round.snapshot.additionalMedalists,
        'number',
        `${contexto}: falta "snapshot.additionalMedalists".`
      );
      assert.ok(round.snapshot.metadata, `${contexto}: falta "snapshot.metadata".`);
      assert.ok(round.snapshot.judgePanel?.quorum, `${contexto}: falta "snapshot.judgePanel.quorum".`);
    }
  }

  test('AC-3G-01: GET /api/state recorta la configuración para el juez y la conserva para la mesa', async () => {
    assertFixtureCanary();

    const asJudge = await api('GET', '/api/state', { cookie: cookies['juez1'] });
    assert.equal(asJudge.status, 200);
    assertRoundTrimmed(
      asJudge.body.rounds.find((r: any) => r.id === ROUND_PUBLISHED),
      'GET /api/state (juez)'
    );

    /*
     * El mapa `roundSnapshots` es la fuga más fácil de olvidar: si no se recorta,
     * el snapshot completo anula el recorte de `rounds`.
     */
    assert.ok(
      asJudge.body.roundSnapshots?.[ROUND_PUBLISHED],
      'el mapa debe seguir presente (el cliente lo usa), pero recortado.'
    );
    assertSnapshotTrimmed(
      asJudge.body.roundSnapshots[ROUND_PUBLISHED],
      'GET /api/state → roundSnapshots (juez)'
    );

    /* Categorías/ediciones: `additionalMedalists` es configuración de mesa. */
    const judgeCategory = asJudge.body.categories.find((c: any) => c.id === CATEGORY_SALSA);
    assert.equal(
      'additionalMedalists' in judgeCategory,
      false,
      'La categoría no debe exponer additionalMedalists al juez.'
    );
    assert.deepEqual(
      judgeCategory.modalities[0].assignedJudgeIds,
      ['usr-juez-1', 'usr-juez-2'],
      'La membresía de la modalidad DEBE seguir visible (par positivo).'
    );
    assert.equal(
      'additionalMedalists' in judgeCategory.modalities[0],
      false,
      'La modalidad no debe exponer additionalMedalists al juez.'
    );
    assert.equal(
      'additionalMedalists' in asJudge.body.editions[0],
      false,
      'La edición no debe exponer additionalMedalists al juez.'
    );

    /* La clasificación no se vuelca en el estado compartido del juez. */
    assert.equal('qualifications' in asJudge.body, false);
    assert.equal('qualificationHistory' in asJudge.body, false);

    for (const mesa of ['admin', 'superadmin'] as const) {
      const response = await api('GET', '/api/state', { cookie: cookies[mesa] });
      assert.equal(response.status, 200);
      const round = response.body.rounds.find((r: any) => r.id === ROUND_PUBLISHED);
      assertRoundComplete(round, `GET /api/state (${mesa})`);
      assert.ok(response.body.qualifications?.[ROUND_PUBLISHED], `${mesa}: falta la cualificación.`);
      assert.ok(
        Array.isArray(response.body.qualificationHistory?.[ROUND_PUBLISHED]),
        `${mesa}: falta el historial de cualificación.`
      );
      assert.equal(
        response.body.categories.find((c: any) => c.id === CATEGORY_SALSA).additionalMedalists,
        1,
        `${mesa}: la categoría conserva su configuración.`
      );
      assert.equal(
        response.body.editions[0].additionalMedalists,
        1,
        `${mesa}: la edición conserva su configuración.`
      );
    }
  });

  test('AC-3G-01: GET /api/rounds y GET /api/rounds/:id aplican el mismo recorte', async () => {
    const listJudge = await api('GET', '/api/rounds', { cookie: cookies['juez1'] });
    assert.equal(listJudge.status, 200);
    assert.equal(listJudge.body.rounds.length >= 2, true, 'canario: el listado no está vacío.');
    assertRoundTrimmed(
      listJudge.body.rounds.find((r: any) => r.id === ROUND_PUBLISHED),
      'GET /api/rounds (juez)'
    );

    const detailJudge = await api('GET', `/api/rounds/${ROUND_PUBLISHED}`, {
      cookie: cookies['juez1'],
    });
    assert.equal(detailJudge.status, 200);
    assertRoundTrimmed(detailJudge.body.round, 'GET /api/rounds/:id (juez)');

    /* Un juez FUERA del panel recibe la ronda recortada igual (no hay fuga por detalle). */
    const outsider = await api('GET', `/api/rounds/${ROUND_PUBLISHED}`, {
      cookie: cookies['juez3'],
    });
    assert.equal(outsider.status, 200);
    assertRoundTrimmed(outsider.body.round, 'GET /api/rounds/:id (juez fuera del panel)');

    const listAdmin = await api('GET', '/api/rounds', { cookie: cookies['admin'] });
    assert.equal(listAdmin.status, 200);
    assertRoundComplete(
      listAdmin.body.rounds.find((r: any) => r.id === ROUND_PUBLISHED),
      'GET /api/rounds (admin)'
    );

    const detailAdmin = await api('GET', `/api/rounds/${ROUND_PUBLISHED}`, {
      cookie: cookies['admin'],
    });
    assert.equal(detailAdmin.status, 200);
    assertRoundComplete(detailAdmin.body.round, 'GET /api/rounds/:id (admin)');
  });

  test('AC-3G-02: el cuórum es admin-only y el juez solo recibe progreso mínimo', async () => {
    const forbidden = await api('GET', `/api/rounds/${ROUND_PUBLISHED}/quorum`, {
      cookie: cookies['juez1'],
    });
    assert.equal(forbidden.status, 403, 'Un juez no puede leer la especificación de cuórum.');
    assert.equal(forbidden.body?.quorum, undefined);
    assert.equal(
      JSON.stringify(forbidden.body).includes('minJudgeCount'),
      false,
      'La negativa no debe filtrar el umbral en el mensaje.'
    );

    const adminQuorum = await api('GET', `/api/rounds/${ROUND_PUBLISHED}/quorum`, {
      cookie: cookies['admin'],
    });
    assert.equal(adminQuorum.status, 200, 'Par positivo: la mesa SÍ lee el cuórum.');
    assert.deepEqual(adminQuorum.body.quorum, { mode: 'minimum_count', minJudgeCount: 2 });

    /* El panel completo tampoco se sirve a un juez. */
    const panelJudge = await api('GET', `/api/rounds/${ROUND_PUBLISHED}/panel`, {
      cookie: cookies['juez1'],
    });
    assert.equal(panelJudge.status, 403, 'Un juez no puede leer la configuración del panel.');
    assert.equal(panelJudge.body?.panel, undefined);

    const panelAdmin = await api('GET', `/api/rounds/${ROUND_PUBLISHED}/panel`, {
      cookie: cookies['admin'],
    });
    assert.equal(panelAdmin.status, 200, 'Par positivo: la mesa SÍ lee el panel.');
    assert.ok(panelAdmin.body.panel, 'La mesa recibe el panel resuelto.');

    /* Estado de cuórum: payload MÍNIMO para el juez del panel. */
    const statusJudge = await api('GET', `/api/rounds/${ROUND_PUBLISHED}/quorum/status`, {
      cookie: cookies['juez1'],
    });
    assert.equal(statusJudge.status, 200);
    const judgeStatus = statusJudge.body.quorumStatus;
    assert.ok(judgeStatus, 'El juez del panel recibe su progreso.');
    assert.deepEqual(
      Object.keys(judgeStatus).sort(),
      ['assignedJudgeCount', 'evaluatedAssignedJudgeCount', 'quorumReached', 'roundStatus'],
      'El payload del juez debe ser el mínimo contractual.'
    );
    for (const leaked of ['minJudgeCount', 'requiredJudgeCount', 'missingAssignedJudges', 'mode']) {
      assert.equal(
        leaked in judgeStatus,
        false,
        `El payload del juez NO debe incluir "${leaked}".`
      );
    }

    /* Un juez FUERA del panel ni siquiera recibe el progreso. */
    const statusOutsider = await api('GET', `/api/rounds/${ROUND_PUBLISHED}/quorum/status`, {
      cookie: cookies['juez3'],
    });
    assert.equal(statusOutsider.status, 403);
    assert.equal(statusOutsider.body?.quorumStatus, undefined);

    /* Par positivo: la mesa recibe el payload completo. */
    const statusAdmin = await api('GET', `/api/rounds/${ROUND_PUBLISHED}/quorum/status`, {
      cookie: cookies['admin'],
    });
    assert.equal(statusAdmin.status, 200);
    assert.ok(statusAdmin.body.quorumStatus?.requiredJudgeCount !== undefined);
    assert.ok(Array.isArray(statusAdmin.body.quorumStatus?.missingAssignedJudges));
  });

  test('AC-3G-03: el snapshot del juez conserva rúbrica, escala y penalizaciones, no la mesa', async () => {
    const response = await api('GET', `/api/rounds/${ROUND_PUBLISHED}`, {
      cookie: cookies['juez1'],
    });
    assert.equal(response.status, 200);
    const snapshot = response.body.round.snapshot;
    assert.ok(snapshot, 'canario: el snapshot debe existir.');
    assertSnapshotTrimmed(snapshot, 'snapshot (juez)');

    /* Contenido concreto, no solo presencia: el juez califica con ESTO. */
    assert.equal(snapshot.rubric.criteria.length, 2);
    assert.equal(snapshot.scoringScale.maxScore, 10);
    assert.equal(snapshot.penaltyPolicy.maxPenalty, 5);
    assert.equal(snapshot.roundType, 'final');

    const admin = await api('GET', `/api/rounds/${ROUND_PUBLISHED}`, { cookie: cookies['admin'] });
    assert.equal(admin.status, 200);
    assertRoundComplete(admin.body.round, 'snapshot (admin)');
  });

  test('AC-3G-04: Admin y Superadmin conservan la visibilidad completa', async () => {
    for (const mesa of ['admin', 'superadmin'] as const) {
      const state = await api('GET', '/api/state', { cookie: cookies[mesa] });
      assert.equal(state.status, 200);
      const round = state.body.rounds.find((r: any) => r.id === ROUND_PUBLISHED);
      assertRoundComplete(round, `AC-04 ${mesa}`);
      assert.equal(round.qualifyingSlots, 1);
      assert.equal(round.version, 5);
      assert.equal(round.publicationHistory.length, 1);
      assert.equal(round.judgePanel.headJudgeId, 'usr-juez-1');
      assert.deepEqual(round.judgePanel.authorizedPenaltyJudgeIds, ['usr-juez-1']);
      assert.equal(round.snapshot.qualificationRule.maxQualifiers, 1);
      assert.equal(round.snapshot.additionalMedalists, 1);
      assert.deepEqual(round.snapshot.metadata, { mesa: 'Control 1', observaciones: 'interno' });

      const snapshotMap = state.body.roundSnapshots?.[ROUND_PUBLISHED];
      assert.ok(snapshotMap, `${mesa}: el mapa de snapshots debe conservarse completo.`);
      assert.equal(snapshotMap.qualificationRule.maxQualifiers, 1);
      assert.ok(snapshotMap.metadata);

      const qualification = state.body.qualifications?.[ROUND_PUBLISHED];
      assert.ok(qualification, `${mesa}: la cualificación debe ser visible.`);
      assert.equal(qualification.qualifyingSlotsAplicado, 1);
      const history = state.body.qualificationHistory?.[ROUND_PUBLISHED];
      assert.ok(Array.isArray(history) && history.length === 1, `${mesa}: falta el historial.`);
      assert.equal(history[0].supersedes, 'qual-anterior-3g');
    }
  });

  test('AC-3G-17: la deriva es solo lectura, admin-only y sin clasificación viva', async () => {
    const before = JSON.parse(
      JSON.stringify({
        qualifications: store.getState().qualifications,
        qualificationHistory: store.getState().qualificationHistory,
        scores: store.getState().scores,
      })
    );

    const asAdmin = await api('GET', `/api/rounds/${ROUND_PUBLISHED}/qualification`, {
      cookie: cookies['admin'],
    });
    assert.equal(asAdmin.status, 200);
    assert.ok(asAdmin.body.qualification, 'La mesa recibe el registro congelado.');
    assert.equal(
      asAdmin.body.derived,
      null,
      'GATE-C: con registro congelado, `derived` SIGUE siendo null.'
    );

    const drift = asAdmin.body.drift;
    assert.ok(drift, 'La mesa recibe la señal de deriva.');
    assert.deepEqual(
      Object.keys(drift).sort(),
      ['differsAt', 'present', 'qualifiedCountFrozen', 'qualifiedCountLive'],
      'La deriva NO puede contener `assignments` ni `isQualified`.'
    );
    assert.equal(JSON.stringify(drift).includes('isQualified'), false);
    assert.equal(JSON.stringify(drift).includes('assignments'), false);
    assert.equal(drift.present, true, 'El fixture debe producir una deriva REAL (canario).');
    assert.deepEqual(drift.differsAt, ['dan-1', 'dan-2']);
    assert.equal(drift.qualifiedCountFrozen, 1);
    assert.equal(drift.qualifiedCountLive, 1);

    /* El juez del panel NO recibe la señal de deriva. */
    const asJudge = await api('GET', `/api/rounds/${ROUND_PUBLISHED}/qualification`, {
      cookie: cookies['juez1'],
    });
    assert.equal(asJudge.status, 200);
    assert.equal('drift' in asJudge.body, false, 'El juez no debe ver la señal de deriva.');
    assert.equal(asJudge.body.derived, null, 'El juez tampoco recibe la derivación viva.');

    /* Un juez fuera del panel no accede ni al registro congelado. */
    const outsider = await api('GET', `/api/rounds/${ROUND_PUBLISHED}/qualification`, {
      cookie: cookies['juez3'],
    });
    assert.equal(outsider.status, 403);

    /* Ninguna ruta escribe ni muta una cualificación. */
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const write = await api(method, `/api/rounds/${ROUND_PUBLISHED}/qualification`, {
        cookie: cookies['admin'],
        body: { qualifyingSlots: 99 },
      });
      assert.equal(
        write.status,
        404,
        `${method} /qualification no debe existir (recálculo diferido, DEFERRED-3G-01).`
      );
      assert.equal(write.body?.code, 'api_not_found');
    }

    const after = JSON.parse(
      JSON.stringify({
        qualifications: store.getState().qualifications,
        qualificationHistory: store.getState().qualificationHistory,
        scores: store.getState().scores,
      })
    );
    assert.deepEqual(after, before, 'Leer la deriva y golpear rutas inexistentes no muta el estado.');
  });

  test('AC-3G-23 (HTTP): la membresía del panel sigue disponible para el cliente del juez', async () => {
    /*
     * El podio del juez se calcula con `assignedJudgeIds`; los votos de empate y
     * las citaciones de debate dependen del mismo dato. Si el recorte lo ocultara,
     * el podio puntuaría 0 y la app quedaría rota sin error visible.
     */
    const detail = await api('GET', `/api/rounds/${ROUND_PUBLISHED}`, { cookie: cookies['juez1'] });
    assert.equal(detail.status, 200);
    assert.deepEqual(detail.body.round.judgePanel.assignedJudgeIds, ['usr-juez-1', 'usr-juez-2']);
    assert.deepEqual(detail.body.round.snapshot.judgePanel.assignedJudgeIds, [
      'usr-juez-1',
      'usr-juez-2',
    ]);

    const state = await api('GET', '/api/state', { cookie: cookies['juez1'] });
    assert.equal(state.status, 200);
    const modality = state.body.categories
      .find((c: any) => c.id === CATEGORY_SALSA)
      .modalities.find((m: any) => m.id === MODALITY_SALSA);
    assert.deepEqual(modality.assignedJudgeIds, ['usr-juez-1', 'usr-juez-2']);

    /* Y el juez conserva la rúbrica para calificar. */
    assert.equal(detail.body.round.snapshot.rubric.criteria.length, 2);
  });
});
