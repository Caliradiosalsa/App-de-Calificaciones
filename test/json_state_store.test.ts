import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createApp,
  DEFAULT_DB_FILE,
  JsonStateStore,
  StateStore,
  migrateState,
  ServerDatabaseState,
  DatabaseCorruptError,
  DatabaseReadError,
} from '../server.ts';
import { computeFileHash } from '../src/server/persistence.ts';
import { INITIAL_CATEGORIES, INITIAL_CRITERIA, INITIAL_DANCERS } from '../src/types/scoring.ts';
import { hashPassword } from '../src/server/auth.ts';

describe('Etapa 1: Abstracción de Persistencia con StateStore y JsonStateStore', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;
  let testTempDir: string;

  before(() => {
    if (fs.existsSync(officialDbPath)) {
      initialOfficialDbHash = computeFileHash(officialDbPath);
    }
    testTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danza-store-test-'));
  });

  after(() => {
    if (fs.existsSync(testTempDir)) {
      try {
        fs.rmSync(testTempDir, { recursive: true, force: true });
      } catch {}
    }
    if (initialOfficialDbHash !== null) {
      const finalHash = computeFileHash(officialDbPath);
      assert.equal(
        finalHash,
        initialOfficialDbHash,
        'CRÍTICO: server_db.json oficial no debe ser modificado jamás por las pruebas'
      );
    }
  });

  // =========================================================================
  // Bloque 1: Pruebas Unitarias de JsonStateStore
  // =========================================================================
  describe('Pruebas Unitarias de JsonStateStore', () => {
    test('1.1 Inicializa con archivo nuevo no existente usando migrator por defecto', () => {
      const dbPath = path.join(testTempDir, 'new_store.json');
      const store = new JsonStateStore({ filePath: dbPath, migrator: migrateState });

      assert.equal(store.getFilePath(), dbPath);
      assert.equal(store.isInMemory(), false);

      const state = store.getState();
      assert.ok(state);
      assert.equal(typeof state.competition, 'object');
      assert.ok(Array.isArray(state.categories));
      assert.ok(Array.isArray(state.criteria));
      assert.ok(Array.isArray(state.dancers));
      assert.ok(Array.isArray(state.scores));
      assert.ok(Array.isArray(state.auditLog));
      assert.equal(typeof state.processedOperations, 'object');
    });

    test('1.2 Carga y preserva estado desde un archivo JSON válido existente', () => {
      const dbPath = path.join(testTempDir, 'existing_store.json');
      const sampleState = {
        version: 2,
        competition: { minScore: 6.0, maxScore: 10.0 },
        users: [{ id: 'u1', username: 'admin1', name: 'Admin', role: 'admin' as const, passwordHash: 'hash1' }],
        categories: [{ id: 'cat1', name: 'Salsa On2', modalities: [] }],
        criteria: [{ id: 'cr1', name: 'Musicalidad', active: true }],
        dancers: [{ id: 'd1', name: 'Danzante 1', bibNumber: '101' }],
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        judgeActiveDancers: {},
        dismissedDebateVoteIds: [],
        tieResolutions: {},
        processedOperations: { op1: { idempotencyKey: 'op1', operationType: 'submit_score' as const, userId: 'u1', statusCode: 200, responseBody: {}, createdAt: '2026-10-16T12:00:00Z' } },
        auditLog: [{ id: 'a1', timestamp: '2026-10-16T12:00:00Z', action: 'INIT', userId: 'u1', details: 'Setup' }],
      };
      fs.writeFileSync(dbPath, JSON.stringify(sampleState, null, 2), 'utf-8');

      const store = new JsonStateStore({ filePath: dbPath });
      const state = store.getState();

      assert.equal(state.version, 2);
      assert.ok(state.competition);
      assert.equal(state.competition.minScore, 6.0);
      assert.equal(state.users[0].username, 'admin1');
      assert.equal(state.categories[0].name, 'Salsa On2');
      assert.equal(state.processedOperations?.op1?.userId, 'u1');
      assert.equal(state.auditLog?.[0]?.action, 'INIT');
    });

    test('1.3 Detiene el arranque inmediatamente si el archivo está corrupto o vacío', () => {
      const corruptPath = path.join(testTempDir, 'corrupt_store.json');
      fs.writeFileSync(corruptPath, '{ json invalido', 'utf-8');

      assert.throws(
        () => new JsonStateStore({ filePath: corruptPath }),
        (err: any) => {
          assert.ok(err instanceof DatabaseCorruptError);
          return true;
        }
      );

      const emptyPath = path.join(testTempDir, 'empty_store.json');
      fs.writeFileSync(emptyPath, '   ', 'utf-8');

      assert.throws(
        () => new JsonStateStore({ filePath: emptyPath }),
        (err: any) => {
          assert.ok(err instanceof DatabaseCorruptError);
          return true;
        }
      );
    });

    test('1.4 Escritura atómica (persist): escribe a disco y genera respaldo verificado', () => {
      const dbPath = path.join(testTempDir, 'persist_store.json');
      const initial = {
        version: 1,
        competition: { minScore: 5.0, maxScore: 10.0 },
        users: [],
        categories: [],
        criteria: [],
        dancers: [],
        scores: [],
      };
      fs.writeFileSync(dbPath, JSON.stringify(initial, null, 2), 'utf-8');

      const store = new JsonStateStore({ filePath: dbPath });
      store.getState().competition!.minScore = 6.5;

      const result = store.persist();
      assert.ok(result.backupPath, 'Debe crear respaldo previo al modificar un archivo existente');
      assert.ok(fs.existsSync(result.backupPath!));

      // El archivo persistido en disco debe contener el valor actualizado
      const diskContent = JSON.parse(fs.readFileSync(dbPath, 'utf-8'));
      assert.equal(diskContent.competition.minScore, 6.5);

      // Segunda mutación no debe recrear el respaldo inicial a menos que se fuerce
      store.getState().competition!.minScore = 7.0;
      const secondResult = store.persist();
      assert.equal(secondResult.backupPath, null, 'No debe repetir respaldo inicial en escrituras subsecuentes');
      const secondDiskContent = JSON.parse(fs.readFileSync(dbPath, 'utf-8'));
      assert.equal(secondDiskContent.competition.minScore, 7.0);
    });

    test('1.5 setState reemplaza el estado completo y persist lo refleja en disco', () => {
      const dbPath = path.join(testTempDir, 'set_state_store.json');
      const store = new JsonStateStore({ filePath: dbPath });

      const newState: ServerDatabaseState = {
        version: 5,
        competition: { minScore: 7.5, maxScore: 10.0 },
        users: [{ id: 'u99', username: 'nuevo', name: 'Nuevo', role: 'admin' as const, passwordHash: 'hash99' }],
        categories: [],
        criteria: [],
        dancers: [],
        scores: [],
        podiumVotes: [],
        debateMessages: [],
      };

      store.setState(newState);
      assert.equal(store.getState().version, 5);
      assert.equal(store.getState().competition!.minScore, 7.5);

      store.persist();
      const readBack = JSON.parse(fs.readFileSync(dbPath, 'utf-8'));
      assert.equal(readBack.version, 5);
      assert.equal(readBack.users[0].username, 'nuevo');
    });

    test('1.6 createBackup y restoreBackup operan correctamente con verificación de integridad', () => {
      const dbPath = path.join(testTempDir, 'backup_restore_store.json');
      const store = new JsonStateStore({ filePath: dbPath, migrator: migrateState });
      store.getState().version = 10;
      store.persist();

      const backupPath = store.createBackup();
      assert.ok(backupPath);
      assert.ok(fs.existsSync(backupPath!));

      // Mutar estado actual
      store.getState().version = 20;
      store.persist();
      assert.equal(store.getState().version, 20);

      // Restaurar desde el respaldo
      const restored = store.restoreBackup(backupPath!);
      assert.equal(restored, true);
      assert.equal(store.getState().version, 10, 'Debe volver a la versión 10 respaldada');
    });

    test('1.7 Modo en memoria opera sin tocar disco', () => {
      const inMemoryStore = new JsonStateStore({ inMemory: true, migrator: migrateState });
      assert.equal(inMemoryStore.isInMemory(), true);
      assert.equal(inMemoryStore.getFilePath(), null);

      inMemoryStore.getState().version = 99;
      const res = inMemoryStore.persist();
      assert.equal(res.backupPath, null);
      assert.equal(inMemoryStore.createBackup(), null);
      assert.equal(inMemoryStore.restoreBackup('/fake/path'), false);
    });
  });

  // =========================================================================
  // Bloque 2: Integración de createApp con StateStore
  // =========================================================================
  describe('Integración de createApp con StateStore', () => {
    test('2.1 createApp acepta un JsonStateStore inyectado mediante options.store', async () => {
      const dbPath = path.join(testTempDir, 'injected_store.json');
      const customStore = new JsonStateStore({ filePath: dbPath, migrator: migrateState, skipDemoSeed: false });

      const app = createApp({ store: customStore, isProduction: false });
      assert.equal(app.locals.store, customStore, 'app.locals.store debe coincidir con el store inyectado');

      const server = http.createServer(app);
      let baseUrl = '';
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
          resolve();
        });
      });

      try {
        const res = await fetch(`${baseUrl}/api/health`);
        assert.equal(res.status, 200);
        const data = await res.json();
        assert.equal(data.status, 'ok');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    test('2.2 Aislamiento total entre dos instancias concurrentes de createApp con stores distintos', async () => {
      const dbPathA = path.join(testTempDir, 'instance_A.json');
      const dbPathB = path.join(testTempDir, 'instance_B.json');

      const storeA = new JsonStateStore({ filePath: dbPathA, migrator: migrateState });
      const storeB = new JsonStateStore({ filePath: dbPathB, migrator: migrateState });

      const appA = createApp({ store: storeA });
      const appB = createApp({ store: storeB });

      const serverA = http.createServer(appA);
      const serverB = http.createServer(appB);

      let urlA = '';
      let urlB = '';

      await Promise.all([
        new Promise<void>((resolve) => serverA.listen(0, '127.0.0.1', () => {
          urlA = `http://127.0.0.1:${(serverA.address() as any).port}`;
          resolve();
        })),
        new Promise<void>((resolve) => serverB.listen(0, '127.0.0.1', () => {
          urlB = `http://127.0.0.1:${(serverB.address() as any).port}`;
          resolve();
        })),
      ]);

      try {
        // Mutar servidor A
        storeA.getState().competition!.minScore = 8.0;
        storeA.persist();

        // Mutar servidor B de forma distinta
        storeB.getState().competition!.minScore = 6.0;
        storeB.persist();

        // Verificar que el estado del store y el disco están completamente aislados
        assert.equal(storeA.getState().competition!.minScore, 8.0);
        assert.equal(storeB.getState().competition!.minScore, 6.0);

        const diskA = JSON.parse(fs.readFileSync(dbPathA, 'utf-8'));
        const diskB = JSON.parse(fs.readFileSync(dbPathB, 'utf-8'));

        assert.equal(diskA.competition.minScore, 8.0);
        assert.equal(diskB.competition.minScore, 6.0);
      } finally {
        await Promise.all([
          new Promise<void>((r) => serverA.close(() => r())),
          new Promise<void>((r) => serverB.close(() => r())),
        ]);
      }
    });

    test('2.3 Compatibilidad HTTP: Login, Calificación con Idempotencia y Trazabilidad en JsonStateStore', async () => {
      const dbPath = path.join(testTempDir, 'http_compat.json');

      const initialData: ServerDatabaseState = {
        competition: { minScore: 5.0, maxScore: 10.0 },
        users: [
          { id: 'u-admin', username: 'admin', name: 'Admin', role: 'admin', passwordHash: hashPassword('admin123') },
          { id: 'u-juez', username: 'juez1', name: 'Juez 1', role: 'judge', judgeIndex: 0, passwordHash: hashPassword('juez123') },
        ],
        categories: [
          {
            id: 'cat-test',
            name: 'Cat Test',
            order: 0,
            modalities: [{ id: 'mod-test', name: 'Mod Test', categoryId: 'cat-test', order: 0, assignedJudgeIds: ['u-juez'], roundType: 'final' }],
          },
        ],
        criteria: [{ id: 'crit-1', name: 'Ritmo', order: 0, active: true }],
        dancers: [{ id: 'dan-1', name: 'Bailarín 1', bibNumber: '10', categoryId: 'cat-test', modalityId: 'mod-test' }],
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

      fs.writeFileSync(dbPath, JSON.stringify(initialData, null, 2), 'utf-8');

      const store = new JsonStateStore({ filePath: dbPath });
      const app = createApp({ store });
      const server = http.createServer(app);

      let baseUrl = '';
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
          resolve();
        });
      });

      try {
        // 1. Iniciar sesión como juez
        const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'juez1', password: 'juez123' }),
        });
        assert.equal(loginRes.status, 200);
        const judgeCookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';

        // 2. Enviar calificación con clave de idempotencia
        const idempotencyKey = 'op-idem-test-101';
        const scorePayload = {
          dancerId: 'dan-1',
          criteriaScores: { 'crit-1': 8.5 },
          penalty: 0,
          confirmed: true,
          idempotencyKey,
        };

        const scoreRes = await fetch(`${baseUrl}/api/scores`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: judgeCookie,
          },
          body: JSON.stringify(scorePayload),
        });
        assert.equal(scoreRes.status, 200);
        const scoreData = await scoreRes.json();
        assert.equal(scoreData.success, true);
        assert.equal(scoreData.score.finalScore, 8.5);

        // 3. Verificar que la calificación y la operación procesada se persistieron en el store y en disco
        const currentState = store.getState();
        assert.equal(currentState.scores.length, 1);
        assert.equal(currentState.scores[0].finalScore, 8.5);
        assert.ok(currentState.processedOperations?.[idempotencyKey], 'Debe persistir idempotencyKey en processedOperations');

        const onDisk = JSON.parse(fs.readFileSync(dbPath, 'utf-8'));
        assert.equal(onDisk.scores.length, 1);
        assert.equal(onDisk.scores[0].finalScore, 8.5);
        assert.ok(onDisk.processedOperations?.[idempotencyKey]);

        // 4. Iniciar sesión como admin y verificar auditoría de la calificación
        const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: 'admin123' }),
        });
        const adminCookie = adminLoginRes.headers.get('set-cookie')?.split(';')[0] || '';

        const auditRes = await fetch(`${baseUrl}/api/audit`, {
          headers: { Cookie: adminCookie },
        });
        assert.equal(auditRes.status, 200);
        const auditData = await auditRes.json();
        assert.ok(auditData.totalEntries >= 1);
        const hasScoreEntry = auditData.entries.some((e: any) => e.action === 'score_submission');
        assert.ok(hasScoreEntry, 'Debe registrar la entrada de auditoría de la calificación');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    test('2.4 /api/admin/restore actualiza el estado en el store y lo persiste a disco', async () => {
      const dbPath = path.join(testTempDir, 'restore_endpoint_store.json');
      const store = new JsonStateStore({ filePath: dbPath, migrator: migrateState });
      const app = createApp({ store });
      const server = http.createServer(app);

      let baseUrl = '';
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
          resolve();
        });
      });

      try {
        // Login como superadmin
        const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'superadmin', password: 'super' }),
        });
        assert.equal(loginRes.status, 200);
        const superadminCookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';

        // Restaurar estado externo con nueva categoría
        const incomingBackup = {
          version: 15,
          competition: { minScore: 5.5, maxScore: 10.0 },
          categories: [{ id: 'cat-restored', name: 'Categoría Restaurada', modalities: [] }],
          criteria: [{ id: 'cr-restored', name: 'Criterio Restaurado' }],
          dancers: [],
          scores: [],
        };

        const restoreRes = await fetch(`${baseUrl}/api/admin/restore`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: superadminCookie,
          },
          body: JSON.stringify(incomingBackup),
        });
        assert.equal(restoreRes.status, 200);

        // Verificar que el store en memoria y el archivo en disco tienen el nuevo estado
        assert.equal(store.getState().version, 16);
        assert.equal(store.getState().categories[0].id, 'cat-restored');

        const diskContent = JSON.parse(fs.readFileSync(dbPath, 'utf-8'));
        assert.equal(diskContent.version, 16);
        assert.equal(diskContent.categories[0].id, 'cat-restored');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});
