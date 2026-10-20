import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { chromium } from 'playwright-core';
import { createApp, ServerDatabaseState } from '../../server.ts';
import { computeFileHash } from '../../src/server/persistence.ts';
import { INITIAL_CATEGORIES, INITIAL_DANCERS, INITIAL_CRITERIA } from '../../src/types/scoring.ts';
import { hashPassword } from '../../src/server/auth.ts';

declare global {
  interface Window {
    DanzaServices: any;
  }
}

/**
 * Resuelve la ruta del binario de Chromium sin asumir rutas fijas de una máquina específica.
 * Prioriza la variable de entorno CHROMIUM_PATH si está configurada,
 * y en su defecto consulta el método oficial chromium.executablePath() de Playwright.
 * Si no está disponible, lanza un error con instrucciones claras de instalación.
 */
function resolveChromiumPath(): string {
  const customPath = process.env.CHROMIUM_PATH;
  if (typeof customPath === 'string' && customPath.trim().length > 0) {
    if (!fs.existsSync(customPath)) {
      throw new Error(
        `CHROMIUM_NOT_FOUND: La variable CHROMIUM_PATH está configurada en "${customPath}", pero el archivo no existe.\n` +
        `Verifica la ruta o desconfigura la variable para usar la instalación oficial de Playwright.`
      );
    }
    return customPath;
  }

  try {
    const pwPath = chromium.executablePath();
    if (typeof pwPath === 'string' && pwPath.trim().length > 0 && fs.existsSync(pwPath)) {
      return pwPath;
    }
  } catch {
    // Si chromium.executablePath() lanza excepción o no existe el archivo, se reporta instrucción abajo
  }

  throw new Error(
    `CHROMIUM_NOT_FOUND: No se encontró un navegador Chromium compatible para ejecutar la prueba de navegador real.\n\n` +
    `Instrucciones de solución:\n` +
    `  1. Instala Chromium para Playwright ejecutando:\n` +
    `     npx playwright-core install chromium\n` +
    `  2. O define la variable de entorno CHROMIUM_PATH apuntando a tu binario de Chromium/Chrome local:\n` +
    `     export CHROMIUM_PATH=/usr/bin/google-chrome\n` +
    `     npm run test:browser\n`
  );
}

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

describe('Fase 4: Prueba de Navegador Real con IndexedDB Nativo (Playwright Chromium)', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;
  let clientBundleJs = '';
  let chromiumExecutablePath = '';
  let browserServer: http.Server;
  let browserBaseUrl: string;
  let tempBrowserDbPath: string;
  let tempUserDataDir: string;

  before(async () => {
    initialOfficialDbHash = computeFileHash(officialDbPath);

    // Resolver binario de Chromium sin rutas absolutas fijas a este equipo
    chromiumExecutablePath = resolveChromiumPath();

    // Compilar dinámicamente paquete de servicios de cliente con esbuild
    const buildResult = await esbuild.build({
      stdin: {
        contents: `
          import * as storage from './src/services/storage.ts';
          import * as syncQueue from './src/services/syncQueue.ts';
          import * as apiModule from './src/services/api.ts';

          window.DanzaServices = {
            storage,
            syncQueue,
            apiModule,
            api: apiModule.api,
            ApiService: apiModule.ApiService,
            IndexedDbQueueStorage: storage.IndexedDbQueueStorage,
            SyncQueue: syncQueue.SyncQueue,
          };
        `,
        resolveDir: process.cwd(),
        loader: 'ts',
      },
      bundle: true,
      format: 'iife',
      write: false,
      target: 'es2022',
      define: {
        'process.env.NODE_ENV': '"test"',
      },
    });

    clientBundleJs = buildResult.outputFiles[0].text;
    assert.ok(clientBundleJs.length > 1000, 'El bundle del cliente debe haberse compilado correctamente');

    // Inicializar servidor de prueba local con base de datos temporal
    tempBrowserDbPath = path.join(
      os.tmpdir(),
      `test_browser_db_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
    );
    fs.writeFileSync(tempBrowserDbPath, JSON.stringify(createTestDatabaseState(), null, 2), 'utf-8');
    tempUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome_user_data_'));

    const app = createApp({
      dbPath: tempBrowserDbPath,
      isProduction: false,
    });

    app.get('/test-bundle.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.send(clientBundleJs);
    });

    app.get('/test-harness', (_req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>DanzaJuez Real Browser Test</title>
  <script src="/test-bundle.js"></script>
</head>
<body>
  <h1>Entorno de Navegador Real con IndexedDB Nativo</h1>
  <div id="status">listo</div>
</body>
</html>`);
    });

    browserServer = http.createServer(app);
    await new Promise<void>((resolve) => {
      browserServer.listen(0, '127.0.0.1', () => {
        const addr = browserServer.address() as any;
        browserBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (browserServer) {
      (browserServer as any).closeAllConnections?.();
      browserServer.close();
    }
    if (fs.existsSync(tempBrowserDbPath)) {
      try { fs.unlinkSync(tempBrowserDbPath); } catch {}
    }
    if (fs.existsSync(tempUserDataDir)) {
      try { fs.rmSync(tempUserDataDir, { recursive: true, force: true }); } catch {}
    }

    const finalHash = computeFileHash(officialDbPath);
    assert.equal(
      finalHash,
      initialOfficialDbHash,
      'server_db.json oficial DEBE permanecer 100% inalterado tras la prueba de navegador'
    );
  });

  it('captura calificación sin conexión en IndexedDB nativo, resiste cierre de navegador y conserva clave de idempotencia', async () => {
    let capturedIdempotencyKey = '';
    const testDancerId = 'dan-1';
    const testJudgeId = 'usr-juez-1';
    const testJudgeName = 'Juez 1 - Técnica';

    // =========================================================================
    // SESIÓN 1: Abrir navegador real Chromium con perfil persistente en disco
    // =========================================================================
    const context1 = await chromium.launchPersistentContext(tempUserDataDir, {
      executablePath: chromiumExecutablePath,
      headless: true,
    });

    try {
      const page1 = await context1.newPage();
      await page1.goto(`${browserBaseUrl}/test-harness`, { waitUntil: 'load' });

      // Verificar que el entorno de ejecución cuenta con window.indexedDB nativo real
      const envInfo = await page1.evaluate(() => {
        const hasIndexedDb = typeof window !== 'undefined' && 'indexedDB' in window && !!window.indexedDB;
        const storage = window.DanzaServices.api.getSyncQueue().getStorage();
        return {
          hasIndexedDb,
          storageType: window.DanzaServices.api.getQueueStorageType(),
          isDurable: window.DanzaServices.api.isDurableStorage(),
          dbName: storage.dbName || 'danza_juez_offline_v1',
        };
      });

      assert.equal(envInfo.hasIndexedDb, true, 'window.indexedDB nativo debe estar presente en el navegador');
      assert.equal(envInfo.isDurable, true, 'El almacenamiento debe reportarse como durable');
      assert.equal(envInfo.storageType, 'indexeddb', 'El tipo de almacenamiento debe ser indexeddb');

      // Autenticar al juez en la sesión del navegador
      const loginResult = await page1.evaluate(async () => {
        return await window.DanzaServices.api.login('juez1', 'juez1');
      });
      assert.equal(loginResult.success, true, 'Inicio de sesión del juez exitoso en navegador');

      // Cortar la conexión de red (simular tableta o juez que pierde la señal Wi-Fi)
      await context1.setOffline(true);

      // Capturar calificación mientras el navegador está sin conexión
      const submitResult = await page1.evaluate(
        async ({
          dancerId,
          judgeId,
          judgeName,
          criteriaScores,
        }: {
          dancerId: string;
          judgeId: string;
          judgeName: string;
          criteriaScores: Record<string, number>;
        }) => {
          try {
            const res = await window.DanzaServices.api.submitScore({
              dancerId,
              judgeId,
              judgeName,
              criteriaScores,
              penalty: 0,
              penaltyReason: '',
              totalCriteria: 8.5,
              finalScore: 8.5,
            });
            return { success: true, score: res };
          } catch (err: any) {
            return { success: false, error: err?.message };
          }
        },
        {
          dancerId: testDancerId,
          judgeId: testJudgeId,
          judgeName: testJudgeName,
          // P0-3: el servidor exige la rúbrica activa completa.
          criteriaScores: Object.fromEntries(INITIAL_CRITERIA.map((c) => [c.id, 8.5])),
        }
      );

      assert.equal(submitResult.success, true, 'La calificación debe registrarse localmente sin error');
      assert.equal(submitResult.score.confirmed, false, 'La calificación sin conexión debe permanecer con confirmed = false');
      assert.ok(submitResult.score.idempotencyKey, 'Debe generar una clave de idempotencia');
      capturedIdempotencyKey = submitResult.score.idempotencyKey;

      // Inspeccionar directamente la base de datos nativa IndexedDB de Chromium en disco
      const idbDirectRead = await page1.evaluate(async (key: string) => {
        return new Promise((resolve, reject) => {
          const req = window.indexedDB.open('danza_juez_offline_v1', 1);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('sync_queue', 'readonly');
            const store = tx.objectStore('sync_queue');
            const getReq = store.get(key);
            getReq.onsuccess = () => {
              const item = getReq.result;
              db.close();
              resolve(item);
            };
            getReq.onerror = () => reject(getReq.error);
          };
          req.onerror = () => reject(req.error);
        });
      }, capturedIdempotencyKey);

      assert.ok(idbDirectRead, 'El registro debe existir físicamente en IndexedDB nativo de Chromium');
      assert.equal((idbDirectRead as any).idempotencyKey, capturedIdempotencyKey);
      assert.equal((idbDirectRead as any).status, 'pending', 'El estado en IndexedDB debe ser pending');
      assert.equal((idbDirectRead as any).type, 'submit_score');
    } finally {
      // CERRAR COMPLETAMENTE LA PÁGINA Y EL CONTEXTO DEL NAVEGADOR
      await context1.close();
    }

    // =========================================================================
    // SESIÓN 2: Reabrir un nuevo contexto de navegador con el mismo perfil persistente
    // =========================================================================
    const context2 = await chromium.launchPersistentContext(tempUserDataDir, {
      executablePath: chromiumExecutablePath,
      headless: true,
    });

    try {
      const page2 = await context2.newPage();
      // Simular que el navegador arranca sin conexión a la red
      await page2.route('**/api/**', (route: any) => route.abort('failed'));
      await page2.goto(`${browserBaseUrl}/test-harness`, { waitUntil: 'load' });

      // Esperar a que initSync() concluya su ciclo offline y la cola se asiente en estado estable
      await page2.evaluate(async (key: string) => {
        await window.DanzaServices.api.loadAndMergePendingQueue();
        const queue = window.DanzaServices.api.getSyncQueue();
        // Se espera a que la cola se asiente: un ítem en 'sending' se está intentando
        // enviar ahora mismo, no es un estado estable.
        for (let i = 0; i < 100; i++) {
          const isSyncing = Boolean((window.DanzaServices.api as any).isSyncing);
          const item = await queue.getItem(key);
          if (!isSyncing && item && item.status !== 'sending') break;
          await new Promise((r) => setTimeout(r, 50));
        }
      }, capturedIdempotencyKey);

      // 1. Confirmar directamente en el motor nativo de IndexedDB que los datos sobrevivieron al reinicio
      const idbReadAfterReopen = await page2.evaluate(async (key: string) => {
        let lastItem: any = null;
        for (let i = 0; i < 60; i++) {
          lastItem = await new Promise((resolve, reject) => {
            const req = window.indexedDB.open('danza_juez_offline_v1', 1);
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction('sync_queue', 'readonly');
              const store = tx.objectStore('sync_queue');
              const getReq = store.get(key);
              getReq.onsuccess = () => {
                const item = getReq.result;
                db.close();
                resolve(item);
              };
              getReq.onerror = () => reject(getReq.error);
            };
            req.onerror = () => reject(req.error);
          });
          if (lastItem && lastItem.status === 'pending') {
            return lastItem;
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        return lastItem;
      }, capturedIdempotencyKey);

      assert.ok(idbReadAfterReopen, 'El registro persistido en IndexedDB debe existir tras reiniciar el navegador');
      assert.equal(
        (idbReadAfterReopen as any).idempotencyKey,
        capturedIdempotencyKey,
        'La clave de idempotencia DEBE ser exactamente la misma tras reiniciar el navegador'
      );
      assert.equal(
        (idbReadAfterReopen as any).status,
        'pending',
        'El estado en IndexedDB sigue siendo pending'
      );

      // 2. Comprobar que ApiService y SyncQueue al inicializarse cargan la operación pendiente
      const loadedQueueItems = await page2.evaluate(async () => {
        const queue = window.DanzaServices.api.getSyncQueue();
        for (let i = 0; i < 30; i++) {
          const all = await queue.getAll();
          const pending = all.filter((item: any) => item.status === 'pending');
          if (pending.length > 0) return pending;
          await new Promise((r) => setTimeout(r, 50));
        }
        return await queue.getAll();
      });

      assert.equal(loadedQueueItems.length, 1, 'Debe haber exactamente 1 ítem pendiente en la cola');
      assert.equal(
        loadedQueueItems[0].idempotencyKey,
        capturedIdempotencyKey,
        'El ítem cargado en memoria tiene la misma clave de idempotencia'
      );
      assert.equal(loadedQueueItems[0].status, 'pending');

      // 3. Reconectar la red (quitar intercepción) y procesar la sincronización pendiente
      await page2.unroute('**/api/**');

      const syncResult = await page2.evaluate(async (key: string) => {
        await window.DanzaServices.api.login('juez1', 'juez1');
        const queue = window.DanzaServices.api.getSyncQueue();
        while ((window.DanzaServices.api as any).isSyncing) {
          await new Promise((r) => setTimeout(r, 50));
        }
        await window.DanzaServices.api.processSyncQueue();
        for (let i = 0; i < 50; i++) {
          const isSyncing = Boolean((window.DanzaServices.api as any).isSyncing);
          const item = await queue.getItem(key);
          if (!isSyncing && item && item.status === 'confirmed') break;
          await new Promise((r) => setTimeout(r, 50));
        }
        const remote = await window.DanzaServices.api.fetchRemoteState();
        return {
          scores: remote.scores,
          pendingCount: (await queue.getPendingItems()).length,
        };
      }, capturedIdempotencyKey);

      assert.equal(syncResult.pendingCount, 0, 'La cola no debe tener elementos pendientes tras sincronizar');
      const confirmedScore = syncResult.scores.find(
        (s: any) => s.idempotencyKey === capturedIdempotencyKey
      );
      assert.ok(confirmedScore, 'La nota debe estar confirmada en el servidor');
      assert.equal(confirmedScore.confirmed, true, 'La nota ahora está confirmada por el servidor');
    } finally {
      await context2.close();
    }
  });
});
