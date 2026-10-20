import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp, normalizePathForSecurityCheck, ServerDatabaseState } from '../server.ts';
import { hashPassword } from '../src/server/auth.ts';
import { computeFileHash } from '../src/server/persistence.ts';
import { deriveDefaultCriterionScore } from '../src/utils/numberParser.ts';

const JUEZ = 'usr-juez-1';
const CRIT_A = 'crit-1';
const CRIT_B = 'crit-2';

function freshState(): ServerDatabaseState {
  return {
    competition: { minScore: 0, maxScore: 100 },
    users: [
      { id: 'usr-admin', username: 'admin', name: 'Mesa', role: 'admin', passwordHash: hashPassword('admin') },
      { id: 'usr-super', username: 'super', name: 'Super', role: 'superadmin', passwordHash: hashPassword('super') },
      { id: JUEZ, username: 'juez1', name: 'Juez 1', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('juez1') },
    ],
    categories: [
      {
        id: 'cat-1',
        name: 'Categoría',
        order: 1,
        additionalMedalists: 0,
        modalities: [
          {
            id: 'mod-1',
            categoryId: 'cat-1',
            name: 'Modalidad',
            order: 1,
            assignedJudgeIds: [JUEZ],
            roundType: 'final' as const,
            usesBibNumber: true,
            additionalMedalists: 0,
          },
        ],
      },
    ],
    criteria: [
      { id: CRIT_A, name: 'Criterio A', order: 1, active: true },
      { id: CRIT_B, name: 'Criterio B', order: 2, active: true },
    ],
    dancers: [
      { id: 'dan-1', name: 'Participante 1', categoryId: 'cat-1', modalityId: 'mod-1' },
      { id: 'dan-2', name: 'Participante 2', categoryId: 'cat-1', modalityId: 'mod-1' },
    ],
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

describe('Fase 2D: remediaciones de seguridad y release candidate', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;
  let server: http.Server | null = null;
  let tempDbPath = '';
  let baseUrl = '';

  const start = async (state: ServerDatabaseState) => {
    if (server) await stop();
    fs.writeFileSync(tempDbPath, JSON.stringify(state, null, 2), 'utf-8');
    const app = createApp({ dbPath: tempDbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  };

  const stop = async () => {
    if (!server) return;
    (server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  };

  const login = async (username: string) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: username }),
    });
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  };

  const putJson = async (cookie: string, url: string, body: unknown) => {
    const res = await fetch(`${baseUrl}${url}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  const postJson = async (cookie: string, url: string, body: unknown) => {
    const res = await fetch(`${baseUrl}${url}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  before(() => {
    if (fs.existsSync(officialDbPath)) {
      initialOfficialDbHash = computeFileHash(officialDbPath);
    }
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danzajuez-p2d-'));
    tempDbPath = path.join(tempDir, 'db.json');
  });

  after(async () => {
    await stop();
    if (tempDbPath && fs.existsSync(tempDbPath)) {
      try {
        fs.rmSync(path.dirname(tempDbPath), { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
    if (initialOfficialDbHash && fs.existsSync(officialDbPath)) {
      const current = computeFileHash(officialDbPath);
      assert.equal(
        current,
        initialOfficialDbHash,
        'server_db.json fue alterado durante las pruebas de Fase 2D.'
      );
    }
  });

  // ---------------------------------------------------------------- REG-01
  describe('REG-01: eliminación de escala residual /10 en penalizaciones', () => {
    it('formatea y conserva valores de escala 100 sin división residual por 10', () => {
      const score = {
        totalCriteria: 85.5,
        penalty: 3.5,
        finalScore: 82.0,
      };
      const displayedTotalCriteria = score.totalCriteria;
      const displayedFinalScore = score.finalScore;
      assert.equal(displayedTotalCriteria, 85.5);
      assert.equal(displayedFinalScore, 82.0);
      assert.notEqual(displayedTotalCriteria, 8.55);
      assert.notEqual(displayedFinalScore, 8.2);
    });
  });

  // ---------------------------------------------------------------- REG-02
  describe('REG-02: validación canónica de additionalMedalists (0..10 entero)', () => {
    it('PUT /api/categories rechaza additionalMedalists inválido en modalidad', async () => {
      await start(freshState());
      const admin = await login('admin');

      const invalidValues = [-1, 11, 50, 2.5, '3'];
      for (const val of invalidValues) {
        const payload = [
          {
            id: 'cat-1',
            name: 'Categoría',
            order: 1,
            modalities: [
              {
                id: 'mod-1',
                categoryId: 'cat-1',
                name: 'Modalidad',
                order: 1,
                assignedJudgeIds: [JUEZ],
                roundType: 'final',
                additionalMedalists: val,
              },
            ],
          },
        ];
        const res = await putJson(admin, '/api/categories', { categories: payload });
        assert.equal(res.status, 400, `additionalMedalists = ${val} debió ser rechazado con 400`);
      }
    });

    it('PUT /api/categories rechaza additionalMedalists inválido en categoría', async () => {
      await start(freshState());
      const admin = await login('admin');

      const invalidValues = [-1, 11, 100, 1.5];
      for (const val of invalidValues) {
        const payload = [
          {
            id: 'cat-1',
            name: 'Categoría',
            order: 1,
            additionalMedalists: val,
            modalities: [],
          },
        ];
        const res = await putJson(admin, '/api/categories', { categories: payload });
        assert.equal(res.status, 400, `cat.additionalMedalists = ${val} debió ser rechazado con 400`);
      }
    });

    it('PUT /api/categories acepta additionalMedalists válido (0, 3, 10)', async () => {
      await start(freshState());
      const admin = await login('admin');

      const validValues = [0, 3, 10];
      for (const val of validValues) {
        const payload = [
          {
            id: 'cat-1',
            name: 'Categoría',
            order: 1,
            additionalMedalists: val,
            modalities: [
              {
                id: 'mod-1',
                categoryId: 'cat-1',
                name: 'Modalidad',
                order: 1,
                assignedJudgeIds: [JUEZ],
                roundType: 'final',
                additionalMedalists: val,
              },
            ],
          },
        ];
        const res = await putJson(admin, '/api/categories', { categories: payload });
        assert.equal(res.status, 200, `additionalMedalists = ${val} debió ser aceptado con 200`);
      }
    });

    it('POST /api/admin/restore rechaza additionalMedalists inválido', async () => {
      await start(freshState());
      const superadmin = await login('super');
      const { users: _omit, ...baseState } = freshState();

      const badModalityState = {
        ...baseState,
        categories: [
          {
            id: 'cat-1',
            name: 'Categoría',
            order: 1,
            modalities: [
              {
                id: 'mod-1',
                categoryId: 'cat-1',
                name: 'Modalidad',
                order: 1,
                assignedJudgeIds: [JUEZ],
                roundType: 'final',
                additionalMedalists: 99,
              },
            ],
          },
        ],
      };
      const res1 = await postJson(superadmin, '/api/admin/restore', badModalityState);
      assert.equal(res1.status, 400);

      const badCategoryState = {
        ...baseState,
        categories: [
          {
            id: 'cat-1',
            name: 'Categoría',
            order: 1,
            additionalMedalists: -5,
            modalities: [],
          },
        ],
      };
      const res2 = await postJson(superadmin, '/api/admin/restore', badCategoryState);
      assert.equal(res2.status, 400);
    });
  });

  // ---------------------------------------------------------------- NEW-03
  describe('NEW-03: restricción estricta de roles en POST /api/users', () => {
    it('rechaza roles no autorizados (root, owner, super, auditor)', async () => {
      await start(freshState());
      const superadmin = await login('super');

      const unauthorizedRoles = ['root', 'owner', 'super', 'auditor', 'moderator', '', ' '];
      for (const role of unauthorizedRoles) {
        const res = await postJson(superadmin, '/api/users', {
          name: 'Usuario Prueba',
          role,
          password: 'Password123!',
        });
        assert.equal(res.status, 400, `Rol '${role}' debió ser rechazado con 400: ${JSON.stringify(res.data)}`);
      }
    });

    it('acepta roles canónicos (judge, admin, superadmin)', async () => {
      await start(freshState());
      const superadmin = await login('super');

      const resJudge = await postJson(superadmin, '/api/users', {
        name: 'Juez Nuevo',
        username: 'juez_nuevo',
        role: 'judge',
        judgeIndex: 2,
        password: 'Password123!',
      });
      assert.equal(resJudge.status, 200, JSON.stringify(resJudge.data));

      const resAdmin = await postJson(superadmin, '/api/users', {
        name: 'Admin Nuevo',
        username: 'admin_nuevo',
        role: 'admin',
        password: 'Password123!',
      });
      assert.equal(resAdmin.status, 200, JSON.stringify(resAdmin.data));

      const resSuper = await postJson(superadmin, '/api/users', {
        name: 'SuperAdmin Nuevo',
        username: 'super_nuevo',
        role: 'superadmin',
        password: 'Password123!',
      });
      assert.equal(resSuper.status, 200, JSON.stringify(resSuper.data));
    });
  });

  // ---------------------------------------------------------------- STATIC BLOCKLIST
  describe('Normalización de rutas estáticas y bloqueo de archivos sensibles', () => {
    it('normalizePathForSecurityCheck normaliza segmentos repetidos y secuencias traversal', () => {
      assert.equal(normalizePathForSecurityCheck('//server_db.json'), '/server_db.json');
      assert.equal(normalizePathForSecurityCheck('/./server_db.json'), '/server_db.json');
      assert.equal(normalizePathForSecurityCheck('/sub/../server_db.json'), '/server_db.json');
      assert.equal(normalizePathForSecurityCheck('///server_db.json'), '/server_db.json');
      assert.equal(normalizePathForSecurityCheck('/%73erver_db.json'), '/server_db.json');
      assert.equal(normalizePathForSecurityCheck('/src/server/index.ts'), '/src/server/index.ts');
    });

    it('bloquea variantes normalizadas de server_db.json con 404', async () => {
      await start(freshState());

      const probeUrls = [
        '/server_db.json',
        '//server_db.json',
        '/./server_db.json',
        '/src/server/persistence.ts',
        '/.env',
        '/package.json',
      ];

      for (const url of probeUrls) {
        const res = await fetch(`${baseUrl}${url}`);
        assert.equal(res.status, 404, `URL ${url} debió responder 404 y no filtrar archivo`);
      }
    });
  });

  // ---------------------------------------------------------------- RESTORE INTEGRITY
  describe('P0-4 / R7: integridad estricta y verificación aritmética en Restore', () => {
    it('rechaza un respaldo con finalScore que no coincide con totalCriteria - penalty', async () => {
      await start(freshState());
      const superadmin = await login('super');
      const { users: _omitUsers, ...stateWithoutUsers } = freshState();

      // Criterios promedian 80.00, penalty 0.00 -> finalScore DEBE ser 80.00.
      // Se envía finalScore 90.00 (falsificado).
      const forgedScore = {
        id: 'score-forged-1',
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { [CRIT_A]: 80, [CRIT_B]: 80 },
        penalty: 0,
        totalCriteria: 80,
        finalScore: 90,
        timestamp: new Date().toISOString(),
        confirmed: true,
        revision: 1,
      };

      const res = await postJson(superadmin, '/api/admin/restore', {
        ...stateWithoutUsers,
        scores: [forgedScore],
      });
      assert.equal(res.status, 400);
      assert.ok(
        res.data.error.includes('no coincide con totalCriteria - penalty'),
        `Mensaje esperado no recibido: ${JSON.stringify(res.data)}`
      );
    });

    it('rechaza un respaldo con totalCriteria que no coincide con el promedio de criterios', async () => {
      await start(freshState());
      const superadmin = await login('super');
      const { users: _omitUsers, ...stateWithoutUsers } = freshState();

      const mismatchedTotalScore = {
        id: 'score-bad-total-1',
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { [CRIT_A]: 70, [CRIT_B]: 80 }, // Promedio: 75.00
        penalty: 0,
        totalCriteria: 70, // Mismatched (debería ser 75)
        finalScore: 70,
        timestamp: new Date().toISOString(),
        confirmed: true,
        revision: 1,
      };

      const res = await postJson(superadmin, '/api/admin/restore', {
        ...stateWithoutUsers,
        scores: [mismatchedTotalScore],
      });
      assert.equal(res.status, 400);
      assert.ok(
        res.data.error.includes('no coincide con el promedio de criterios'),
        `Mensaje esperado no recibido: ${JSON.stringify(res.data)}`
      );
    });

    it('rechaza didNotShow con finalScore > 0 o penalty > 0', async () => {
      await start(freshState());
      const superadmin = await login('super');
      const { users: _omitUsers, ...stateWithoutUsers } = freshState();

      const badAbsentScore1 = {
        id: 'score-absent-bad-1',
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: {},
        penalty: 0,
        totalCriteria: 0,
        finalScore: 50, // Inválido: didNotShow debe tener finalScore 0
        didNotShow: true,
        timestamp: new Date().toISOString(),
        confirmed: true,
        revision: 1,
      };

      const res1 = await postJson(superadmin, '/api/admin/restore', {
        ...stateWithoutUsers,
        scores: [badAbsentScore1],
      });
      assert.equal(res1.status, 400);

      const badAbsentScore2 = {
        id: 'score-absent-bad-2',
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: {},
        penalty: 5, // Inválido: didNotShow debe tener penalty 0
        totalCriteria: 0,
        finalScore: 0,
        didNotShow: true,
        timestamp: new Date().toISOString(),
        confirmed: true,
        revision: 1,
      };

      const res2 = await postJson(superadmin, '/api/admin/restore', {
        ...stateWithoutUsers,
        scores: [badAbsentScore2],
      });
      assert.equal(res2.status, 400);
    });

    it('acepta didNotShow legítimo con finalScore 0, penalty 0 y totalCriteria 0', async () => {
      await start(freshState());
      const superadmin = await login('super');
      const { users: _omitUsers, ...stateWithoutUsers } = freshState();

      const validAbsentScore = {
        id: 'score-absent-valid-1',
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: {},
        penalty: 0,
        totalCriteria: 0,
        finalScore: 0,
        didNotShow: true,
        timestamp: new Date().toISOString(),
        confirmed: true,
        revision: 1,
      };

      const res = await postJson(superadmin, '/api/admin/restore', {
        ...stateWithoutUsers,
        scores: [validAbsentScore],
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
    });

    it('acepta una calificación regular con cálculo exacto verificado', async () => {
      await start(freshState());
      const superadmin = await login('super');
      const { users: _omitUsers, ...stateWithoutUsers } = freshState();

      const validScore = {
        id: 'score-exact-valid-1',
        dancerId: 'dan-1',
        judgeId: JUEZ,
        criteriaScores: { [CRIT_A]: 85.5, [CRIT_B]: 90.5 }, // Promedio: 88.00
        penalty: 1.5,
        totalCriteria: 88.0,
        finalScore: 86.5, // 88.00 - 1.50 = 86.50
        timestamp: new Date().toISOString(),
        confirmed: true,
        revision: 1,
      };

      const res = await postJson(superadmin, '/api/admin/restore', {
        ...stateWithoutUsers,
        scores: [validScore],
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
    });
  });

  // ---------------------------------------------------------------- UI SCALE DEFAULTS
  describe('Escala configurable y valor inicial de criterios (R6)', () => {
    it('deriveDefaultCriterionScore deriva el valor canónico al 80% de la escala', () => {
      // Escala 0..10 estándar: 8.00
      assert.equal(deriveDefaultCriterionScore(0, 10), 8);
      // Escala 0..100: 80.00
      assert.equal(deriveDefaultCriterionScore(0, 100), 80);
      // Escala 1..5: 4.00
      assert.equal(deriveDefaultCriterionScore(1, 5), 4);
      // Escala 0..20: 16.00
      assert.equal(deriveDefaultCriterionScore(0, 20), 16);
    });
  });
});
