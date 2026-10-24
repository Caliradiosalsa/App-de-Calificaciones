/**
 * STEP 3F — MATRIZ DE SEGURIDAD DE LAS RUTAS DE RONDA
 *
 * Contrato: §17 (Security) y §10 (Mutation / Finality / Reopen Model) de
 * `docs/PHASE 3 — STEP 3F — ARCHITECTURE CONTRACT.md`.
 *
 * Invariantes que demuestra este archivo:
 *
 * 1. MATRIZ DE AUTORIZACIÓN: para cada ruta de mutación de ronda
 *    (`PUT/DELETE /api/rounds/:id`, `PUT /:id/panel`, `POST /:id/panel/lock`,
 *    `PUT /:id/quorum`, `POST /:id/open`, `/close`, `/finalize`, `/reopen`,
 *    `/emergency-quorum-override`, `POST /:id/ready`, `POST /:id/draft`):
 *    - anónimo → 401,
 *    - juez → 403,
 *    - admin → permitido,
 *    - EXCEPTO `reopen`: exclusiva del superadmin (admin → 403, superadmin → permitido).
 * 2. El cliente NO puede fijar el estado de la ronda ni la clasificación: un cuerpo
 *    con `status: 'published'` o `isQualified: true` NO cambia el estado real de la
 *    ronda ni crea una cualificación.
 * 3. Una mutación RECHAZADA (juez) no muta la ronda ni deja clasificación alguna.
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
import type { Round } from '../src/types/domain.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

const CATEGORY_ID = 'cat-salsa';
const MODALITY_ID = 'mod-on1';
const PANEL_JUDGES = ['usr-juez-1', 'usr-juez-2'];

function computeMd5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

function buildRound(id: string, status: Round['status'], extra: Partial<Round> = {}): Round {
  return {
    id,
    categoryId: CATEGORY_ID,
    modalityId: MODALITY_ID,
    name: `Ronda ${id}`,
    type: 'preliminary',
    sequenceOrder: 1,
    status,
    rulesetVersionId: 'ruleset-mundial-v1',
    version: 1,
    isPanelLocked: false,
    judgePanel: {
      roundId: id,
      assignedJudgeIds: [...PANEL_JUDGES],
      quorum: { mode: 'minimum_count', minJudgeCount: 2 },
    },
    ...extra,
  };
}

/** Notas confirmadas de los dos jueces del panel (satisfacen el quórum). */
function buildScores(roundId: string): Record<string, unknown>[] {
  const scores: Record<string, unknown>[] = [];
  const values: Array<[string, number]> = [
    ['usr-juez-1', 9.5],
    ['usr-juez-2', 9.0],
  ];
  for (const [judgeId, value] of values) {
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
    rounds: [
      buildRound('round-mx-update', 'draft'),
      buildRound('round-mx-panel', 'draft'),
      buildRound('round-mx-lock', 'draft'),
      buildRound('round-mx-quorum', 'draft'),
      buildRound('round-mx-open', 'draft'),
      buildRound('round-mx-ready', 'draft'),
      buildRound('round-mx-delete', 'draft'),
      buildRound('round-mx-to-draft', 'ready'),
      buildRound('round-mx-close', 'open'),
      buildRound('round-mx-finalize', 'closed', { closedAt: '2026-02-01T10:00:00.000Z', closedByUserId: 'usr-admin' }),
      buildRound('round-mx-reopen', 'published', {
        closedAt: '2026-02-01T10:00:00.000Z',
        closedByUserId: 'usr-admin',
        publishedAt: '2026-02-01T10:05:00.000Z',
        publishedByUserId: 'usr-admin',
      }),
      buildRound('round-mx-override', 'open'),
      buildRound('round-mx-inject', 'draft'),
    ],
    roundSnapshots: {},
    qualifications: {},
    scores: [...buildScores('round-mx-close'), ...buildScores('round-mx-finalize')],
    podiumVotes: [],
    debateMessages: [],
    auditLog: [],
  };
}

interface RouteCase {
  label: string;
  method: 'POST' | 'PUT' | 'DELETE';
  roundId: string;
  body?: unknown;
  /** `reopen` es exclusiva del superadmin. */
  superadminOnly?: boolean;
}

const ROUTE_CASES: RouteCase[] = [
  {
    label: 'PUT /api/rounds/:id',
    method: 'PUT',
    roundId: 'round-mx-update',
    body: { name: 'Ronda renombrada por la mesa de control' },
  },
  { label: 'DELETE /api/rounds/:id', method: 'DELETE', roundId: 'round-mx-delete' },
  {
    label: 'PUT /api/rounds/:id/panel',
    method: 'PUT',
    roundId: 'round-mx-panel',
    body: {
      assignedJudgeIds: [...PANEL_JUDGES],
      quorum: { mode: 'minimum_count', minJudgeCount: 2 },
    },
  },
  { label: 'POST /api/rounds/:id/panel/lock', method: 'POST', roundId: 'round-mx-lock', body: {} },
  {
    label: 'PUT /api/rounds/:id/quorum',
    method: 'PUT',
    roundId: 'round-mx-quorum',
    body: { quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
  },
  { label: 'POST /api/rounds/:id/open', method: 'POST', roundId: 'round-mx-open', body: {} },
  { label: 'POST /api/rounds/:id/close', method: 'POST', roundId: 'round-mx-close', body: {} },
  { label: 'POST /api/rounds/:id/finalize', method: 'POST', roundId: 'round-mx-finalize', body: {} },
  {
    label: 'POST /api/rounds/:id/reopen',
    method: 'POST',
    roundId: 'round-mx-reopen',
    body: { reason: 'Reapertura formal con motivo suficiente' },
    superadminOnly: true,
  },
  {
    label: 'POST /api/rounds/:id/emergency-quorum-override',
    method: 'POST',
    roundId: 'round-mx-override',
    body: { overrideReason: 'Dispensa de quorum con motivo formal' },
  },
  { label: 'POST /api/rounds/:id/ready', method: 'POST', roundId: 'round-mx-ready', body: {} },
  { label: 'POST /api/rounds/:id/draft', method: 'POST', roundId: 'round-mx-to-draft', body: {} },
];

describe('STEP 3F — MATRIZ DE SEGURIDAD DE LAS RUTAS DE RONDA', () => {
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
      `danza_3f_secmatrix_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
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

    for (const username of ['admin', 'superadmin', 'juez1']) {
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

  test('toda ruta de mutación de ronda responde 401 sin sesión', async () => {
    for (const routeCase of ROUTE_CASES) {
      const { status, body } = await api(routeCase.method, `/api/rounds/${routeCase.roundId}${suffixOf(
        routeCase
      )}`, { body: routeCase.body });

      assert.equal(
        status,
        401,
        `${routeCase.label} debe responder 401 sin sesión (respuesta: ${JSON.stringify(body)})`
      );
      assert.ok(typeof body?.error === 'string' && body.error.length > 0);
    }
  });

  test('toda ruta de mutación de ronda responde 403 a un juez', async () => {
    for (const routeCase of ROUTE_CASES) {
      const before = roundById(routeCase.roundId);
      const { status, body } = await api(routeCase.method, `/api/rounds/${routeCase.roundId}${suffixOf(
        routeCase
      )}`, { cookie: cookies['juez1'], body: routeCase.body });

      assert.equal(
        status,
        403,
        `${routeCase.label} debe responder 403 a un juez (respuesta: ${JSON.stringify(body)})`
      );
      assert.ok(typeof body?.error === 'string' && body.error.length > 0);

      const after = roundById(routeCase.roundId);
      if (before && after) {
        assert.equal(after.status, before.status, `${routeCase.label}: el juez no puede cambiar el estado.`);
        assert.equal(after.version, before.version, `${routeCase.label}: el juez no puede cambiar la versión.`);
      }
      assert.equal(
        (store.getState().qualifications ?? {})[routeCase.roundId],
        undefined,
        `${routeCase.label}: una mutación rechazada no puede dejar clasificación para esa ronda.`
      );
    }
  });

  test('el admin puede mutar la ronda en todas las rutas salvo en la reapertura', async () => {
    for (const routeCase of ROUTE_CASES) {
      if (routeCase.superadminOnly) continue;
      const { status, body } = await api(routeCase.method, `/api/rounds/${routeCase.roundId}${suffixOf(
        routeCase
      )}`, { cookie: cookies['admin'], body: routeCase.body });

      /*
       * Invariante de autorización: la puerta de rol NO puede rechazar al admin.
       * Lo que ocurra después (validación de dominio) es otra materia.
       */
      assert.notEqual(
        status,
        401,
        `${routeCase.label} no puede responder 401 a un admin autenticado.`
      );
      assert.notEqual(
        status,
        403,
        `${routeCase.label} no puede responder 403 a un admin (respuesta: ${JSON.stringify(body)})`
      );

      assert.ok(
        status >= 200 && status < 300,
        `${routeCase.label} debe estar permitida al admin (respuesta ${status}: ${JSON.stringify(body)})`
      );
    }
  });

  test('PUT /api/rounds/:id/quorum acepta el cuerpo envuelto y el plano, y muta el quórum', async () => {
    /*
     * Regresión de Step 3F: la ruta desenvolvía el quórum (`req.body?.quorum ||
     * req.body`) y el motor volvía a leer `payload.quorum`, de modo que NINGUNA de
     * las dos formas del cuerpo llegaba al motor y la ruta respondía 400 siempre.
     * Ahora la ruta normaliza el cuerpo en `{ quorum }`.
     */
    const roundId = 'round-mx-quorum';

    const conEnvoltorio = await api('PUT', `/api/rounds/${roundId}/quorum`, {
      cookie: cookies['admin'],
      body: { quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
    });
    assert.equal(conEnvoltorio.status, 200, JSON.stringify(conEnvoltorio.body));
    assert.deepEqual(roundById(roundId)?.judgePanel.quorum, {
      mode: 'minimum_count',
      minJudgeCount: 1,
    });

    const sinEnvoltorio = await api('PUT', `/api/rounds/${roundId}/quorum`, {
      cookie: cookies['admin'],
      body: { mode: 'percentage', minPanelPercentage: 75 },
    });
    assert.equal(sinEnvoltorio.status, 200, JSON.stringify(sinEnvoltorio.body));
    assert.deepEqual(roundById(roundId)?.judgePanel.quorum, {
      mode: 'percentage',
      minPanelPercentage: 75,
    });
  });

  test('la reapertura es exclusiva del superadmin: el admin recibe 403 y el superadmin 200', async () => {
    const routeCase = ROUTE_CASES.find((r) => r.superadminOnly)!;

    const asAdmin = await api('POST', `/api/rounds/${routeCase.roundId}${suffixOf(routeCase)}`, {
      cookie: cookies['admin'],
      body: routeCase.body,
    });
    assert.equal(asAdmin.status, 403, `El admin no puede reabrir: ${JSON.stringify(asAdmin.body)}`);
    assert.equal(roundById(routeCase.roundId)?.status, 'published', 'El rechazo no puede reabrir la ronda.');

    const asSuper = await api('POST', `/api/rounds/${routeCase.roundId}${suffixOf(routeCase)}`, {
      cookie: cookies['superadmin'],
      body: routeCase.body,
    });
    assert.ok(
      asSuper.status >= 200 && asSuper.status < 300,
      `El superadmin sí puede reabrir: ${JSON.stringify(asSuper.body)}`
    );
    assert.equal(roundById(routeCase.roundId)?.status, 'scoring', 'La reapertura devuelve la ronda a captura.');
  });

  test('el cuerpo de la mutación NO puede fijar el estado de la ronda ni la clasificación', async () => {
    const roundId = 'round-mx-inject';
    const before = roundById(roundId);

    const { status, body } = await api('PUT', `/api/rounds/${roundId}`, {
      cookie: cookies['admin'],
      body: {
        name: 'Intento de publicar desde el cliente',
        status: 'published',
        isQualified: true,
        publishedAt: '2026-02-01T23:59:59.000Z',
        qualifiedCount: 99,
      },
    });

    assert.ok(status >= 200 && status < 300, `La actualización legítima debe prosperar: ${JSON.stringify(body)}`);

    const after = roundById(roundId);
    assert.ok(after);
    assert.equal(after.status, 'draft', 'El cliente NO puede fijar el estado de la ronda.');
    assert.notEqual(after.status, 'published');
    assert.equal(after.publishedAt, undefined, 'El cliente NO puede auto-publicar la ronda.');
    assert.equal(before?.status, 'draft');
    assert.equal(
      (store.getState().qualifications ?? {})[roundId],
      undefined,
      'Una mutación no puede crear una clasificación por el cuerpo de la petición.'
    );
    assert.equal(
      (store.getState().scores ?? []).some((s: any) => s.isQualified === true),
      false,
      'La clasificación no puede viajar dentro de una nota.'
    );
  });

  test('la base oficial server_db.json sigue intacta al terminar', () => {
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'CRÍTICO: server_db.json no debe ser modificado por estas pruebas'
    );
  });
});

/** Sufijo de la ruta (todo lo que va después de `/api/rounds/:id`). */
function suffixOf(routeCase: RouteCase): string {
  const match = routeCase.label.match(/^\w+ \/api\/rounds\/:id(\/.*)?$/);
  return match?.[1] ?? '';
}
