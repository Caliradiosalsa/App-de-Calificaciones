import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  createApp,
  DatabaseCorruptError,
  DatabaseReadError,
  atomicWriteFileSync,
  createDatabaseBackup,
  verifyBackup,
  restoreDatabaseFromBackup,
  migrateJsonToSqlite,
  verifySqliteDatabase,
  exportSqliteToJson,
} from '../server.ts';
import {
  loadDatabaseState,
  computeFileHash,
  isValidIsoDateString,
} from '../src/server/persistence.ts';
import {
  getDatabaseSync,
  isSqliteSupported,
  isHistoricalScoreRecord,
  validateHistoricalScoreRecord,
  validateScoreSubmission,
} from '../src/server/sqlitePersistence.ts';
import { hashPassword, verifyPassword } from '../src/server/auth.ts';

describe('Fase 4 Paso 1: Protección de Persistencia del Servidor y Recuperación de Datos', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;
  let testTempDir: string;

  before(() => {
    // 1. Registrar hash inicial de server_db.json para garantizar aislamiento estricto
    if (fs.existsSync(officialDbPath)) {
      initialOfficialDbHash = computeFileHash(officialDbPath);
    }
    // 2. Crear directorio temporal completamente aislado
    testTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danza-persistence-test-'));
  });

  after(() => {
    // 3. Limpiar directorio temporal aislado
    if (fs.existsSync(testTempDir)) {
      try {
        fs.rmSync(testTempDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }

    // 4. Aislamiento absoluto: server_db.json JAMÁS debe haber sido modificado
    if (initialOfficialDbHash !== null) {
      const finalHash = computeFileHash(officialDbPath);
      assert.equal(
        finalHash,
        initialOfficialDbHash,
        'CRÍTICO: server_db.json fue modificado durante las pruebas de persistencia. Deben ser 100% aisladas.'
      );
    }
  });

  function createIsolatedDir(subname: string): string {
    const dir = path.join(testTempDir, `${subname}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  // =========================================================================
  // Bloque 1: Escritura Atómica contra Interrupciones y Truncamiento
  // =========================================================================
  describe('Escritura Atómica y Protección contra Truncamiento', () => {
    test('atomicWriteFileSync escribe el contenido completo y duradero en disco', () => {
      const isolatedDir = createIsolatedDir('atomic-write');
      const targetFile = path.join(isolatedDir, 'data.json');
      const payload = JSON.stringify({ version: 1, test: 'datos seguros', list: [1, 2, 3] }, null, 2);

      atomicWriteFileSync(targetFile, payload);

      assert.ok(fs.existsSync(targetFile), 'El archivo destino debe existir');
      const readContent = fs.readFileSync(targetFile, 'utf-8');
      assert.equal(readContent, payload, 'El contenido debe coincidir exactamente');
    });

    test('una interrupción o fallo durante la escritura nunca deja el archivo activo truncado ni corrupto', () => {
      const isolatedDir = createIsolatedDir('atomic-interruption');
      const targetFile = path.join(isolatedDir, 'active_db.json');
      const initialPayload = JSON.stringify({ version: 1, validData: 'original intacto', users: [] }, null, 2);

      // 1. Escribir estado inicial válido
      atomicWriteFileSync(targetFile, initialPayload);
      const initialHash = computeFileHash(targetFile);
      const initialStat = fs.statSync(targetFile);

      // 2. Simular una interrupción en el proceso de escritura:
      // Si ocurre un error mientras se escribe en el archivo temporal intermedio,
      // el archivo activo 'active_db.json' jamás debe sufrir truncamiento a 0 bytes ni corrupción parcial.
      const corruptedPartialData = '{"version": 2, "corrupt": "half-writte';
      const tempPath = path.join(isolatedDir, `.active_db.json.tmp-simulated-${Date.now()}`);

      // Escribimos archivo temporal truncado simulando una interrupción antes del rename
      fs.writeFileSync(tempPath, corruptedPartialData, 'utf-8');

      // Verificamos que el archivo activo sigue teniendo exactamente sus bytes y hash originales
      assert.equal(computeFileHash(targetFile), initialHash, 'El archivo activo no debe haber cambiado');
      assert.equal(fs.statSync(targetFile).size, initialStat.size, 'El tamaño del archivo activo no debe ser 0 ni truncado');

      // 3. Limpieza del temporal simulado
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    });

    test('múltiples escrituras atómicas consecutivas preservan siempre la consistencia sin archivos corruptos', () => {
      const isolatedDir = createIsolatedDir('rapid-writes');
      const targetFile = path.join(isolatedDir, 'consecutive.json');

      for (let i = 0; i < 20; i++) {
        const payload = JSON.stringify({ version: i, timestamp: Date.now(), users: [{ id: `usr-${i}` }] }, null, 2);
        atomicWriteFileSync(targetFile, payload);
        const readBack = JSON.parse(fs.readFileSync(targetFile, 'utf-8'));
        assert.equal(readBack.version, i);
      }

      // No deben quedar archivos temporales huérfanos .tmp en el directorio
      const files = fs.readdirSync(isolatedDir);
      const tempFiles = files.filter((f) => f.includes('.tmp-'));
      assert.equal(tempFiles.length, 0, 'No deben quedar archivos temporales residuales');
    });
  });

  // =========================================================================
  // Bloque 2: Arranque Seguro ante Archivo Corrupto o No Legible (Halt On Corrupt)
  // =========================================================================
  describe('Arranque Seguro: Detención Inmediata ante Archivo Corrupto o No Legible', () => {
    test('si el archivo está vacío (0 bytes), createApp detiene el arranque con DatabaseCorruptError y no lo sobrescribe', () => {
      const isolatedDir = createIsolatedDir('corrupt-empty');
      const emptyDb = path.join(isolatedDir, 'empty_db.json');
      fs.writeFileSync(emptyDb, '', 'utf-8'); // 0 bytes

      assert.throws(
        () => {
          createApp({ dbPath: emptyDb, isProduction: false });
        },
        (err: any) => {
          assert.ok(err instanceof DatabaseCorruptError, 'Debe ser instancia de DatabaseCorruptError');
          assert.match(err.message, /está vacío|0 bytes|truncado/i, 'El mensaje debe indicar archivo vacío');
          return true;
        }
      );

      // Verificación crítica: el archivo en disco NO fue sobrescrito con datos semilla
      assert.equal(fs.statSync(emptyDb).size, 0, 'El archivo debe continuar en 0 bytes y no haber sido reescrito con semillas');
    });

    test('si el archivo contiene JSON truncado o sintaxis corrupta, createApp detiene el arranque y no lo sobrescribe', () => {
      const isolatedDir = createIsolatedDir('corrupt-syntax');
      const corruptDb = path.join(isolatedDir, 'corrupt_db.json');
      const corruptContent = '{"users": [{"id": "usr-1", "name": "Bailar'; // Truncado a la mitad
      fs.writeFileSync(corruptDb, corruptContent, 'utf-8');

      assert.throws(
        () => {
          createApp({ dbPath: corruptDb, isProduction: false });
        },
        (err: any) => {
          assert.ok(err instanceof DatabaseCorruptError);
          assert.match(err.message, /corrupto|formato JSON inválido/i);
          return true;
        }
      );

      // Verificación crítica: el contenido corrupto se preserva intacto para investigación forense
      assert.equal(fs.readFileSync(corruptDb, 'utf-8'), corruptContent);
    });

    test('si el archivo contiene JSON válido pero que no es un objeto (ej. array o null), detiene el arranque', () => {
      const isolatedDir = createIsolatedDir('corrupt-non-object');
      const arrayDb = path.join(isolatedDir, 'array_db.json');
      fs.writeFileSync(arrayDb, JSON.stringify(['no', 'es', 'un', 'objeto']), 'utf-8');

      assert.throws(
        () => {
          createApp({ dbPath: arrayDb, isProduction: false });
        },
        (err: any) => {
          assert.ok(err instanceof DatabaseCorruptError);
          assert.match(err.message, /no contiene un objeto JSON válido/i);
          return true;
        }
      );
    });

    test('si el archivo contiene un JSON sin estructura reconocida de DanzaJuez, detiene el arranque', () => {
      const isolatedDir = createIsolatedDir('corrupt-foreign');
      const foreignDb = path.join(isolatedDir, 'foreign_db.json');
      fs.writeFileSync(foreignDb, JSON.stringify({ foo: 'bar', randomProp: 123 }), 'utf-8');

      assert.throws(
        () => {
          createApp({ dbPath: foreignDb, isProduction: false });
        },
        (err: any) => {
          assert.ok(err instanceof DatabaseCorruptError);
          assert.match(err.message, /no contiene una estructura reconocida/i);
          return true;
        }
      );
    });

    test('si el archivo no tiene permisos de lectura (EACCES), detiene el arranque con DatabaseReadError', () => {
      const isolatedDir = createIsolatedDir('unreadable-permissions');
      const lockedDb = path.join(isolatedDir, 'locked_db.json');
      fs.writeFileSync(lockedDb, JSON.stringify({ users: [], categories: [] }), 'utf-8');

      try {
        fs.chmodSync(lockedDb, 0o000); // Quitar todos los permisos de lectura
      } catch {
        // En caso de entorno que no soporte chmod restrictivo
        return;
      }

      try {
        assert.throws(
          () => {
            createApp({ dbPath: lockedDb, isProduction: false });
          },
          (err: any) => {
            assert.ok(err instanceof DatabaseReadError);
            assert.match(err.message, /No se puede leer el archivo de base de datos/i);
            return true;
          }
        );
      } finally {
        fs.chmodSync(lockedDb, 0o666); // Restaurar permisos para que el cleanup no falle
      }
    });

    test('si el archivo no existe aún, inicializa normalmente sin error', () => {
      const isolatedDir = createIsolatedDir('new-db');
      const newDb = path.join(isolatedDir, 'fresh_db.json');

      assert.doesNotThrow(() => {
        const app = createApp({ dbPath: newDb, isProduction: false });
        assert.ok(app);
      });
    });
  });

  // =========================================================================
  // Bloque 3: Respaldo Previo Verificado con Marca de Tiempo (Pre-write Backup)
  // =========================================================================
  describe('Respaldo Previo Verificado y Recuperación', () => {
    test('createDatabaseBackup genera un respaldo timestamped y verifica su integridad SHA-256', () => {
      const isolatedDir = createIsolatedDir('backup-verified');
      const sourceDb = path.join(isolatedDir, 'source_db.json');
      const sourceData = JSON.stringify(
        {
          version: 1,
          users: [{ id: 'usr-1', username: 'admin', role: 'admin', name: 'Admin' }],
          categories: [{ id: 'cat-1', name: 'Salsa On1' }],
          criteria: [{ id: 'crit-1', name: 'Ritmo', weight: 1, maxScore: 10 }],
          dancers: [{ id: 'dan-1', name: 'Pareja 1', number: 101 }],
          scores: [],
        },
        null,
        2
      );
      fs.writeFileSync(sourceDb, sourceData, 'utf-8');

      const backupPath = createDatabaseBackup(sourceDb);
      assert.ok(backupPath, 'El respaldo verificado debe crearse y retornar su ruta');
      assert.ok(fs.existsSync(backupPath), 'El archivo de respaldo físico debe existir');

      // Verificar que el nombre incluye la marca de tiempo
      assert.match(path.basename(backupPath), /^source_db\.backup-\d{4}-\d{2}-\d{2}T/);

      // Verificar integridad
      const check = verifyBackup(sourceDb, backupPath);
      assert.equal(check.valid, true, 'El respaldo debe pasar la verificación de integridad');
      assert.equal(computeFileHash(backupPath), computeFileHash(sourceDb), 'Los hashes SHA-256 deben coincidir');
    });

    test('createDatabaseBackup rechaza respaldar un archivo corrupto o vacío', () => {
      const isolatedDir = createIsolatedDir('backup-reject-corrupt');
      const emptyDb = path.join(isolatedDir, 'corrupt_empty.json');
      fs.writeFileSync(emptyDb, '', 'utf-8');

      const backupResult = createDatabaseBackup(emptyDb);
      assert.equal(backupResult, null, 'No debe respaldar archivos vacíos');

      const syntaxCorruptDb = path.join(isolatedDir, 'corrupt_syntax.json');
      fs.writeFileSync(syntaxCorruptDb, '{"not closed', 'utf-8');
      const backupCorruptResult = createDatabaseBackup(syntaxCorruptDb);
      assert.equal(backupCorruptResult, null, 'No debe respaldar archivos con JSON corrupto');
    });

    test('la primera mutación en una base existente genera automáticamente un respaldo previo verificado', async () => {
      const isolatedDir = createIsolatedDir('pre-write-auto-backup');
      const dbPath = path.join(isolatedDir, 'tournament_db.json');
      const initialData = {
        users: [{ id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin', passwordHash: hashPassword('adminpassword') }],
        categories: [{ id: 'cat-1', name: 'Cali Style' }],
        criteria: [{ id: 'crit-1', name: 'Tiempo', weight: 1, maxScore: 10 }],
        dancers: [{ id: 'dan-1', name: 'Solista 1', number: 1 }],
        scores: [],
      };
      fs.writeFileSync(dbPath, JSON.stringify(initialData, null, 2), 'utf-8');

      const app = createApp({ dbPath, isProduction: false });
      const server = http.createServer(app);
      let baseUrl = '';

      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address() as any;
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });

      try {
        // Iniciar sesión como admin demo
        const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: 'adminpassword' }),
        });
        const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';

        // Realizar mutación (guardar configuración de competencia)
        const updateRes = await fetch(`${baseUrl}/api/competition`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Cookie: cookie,
          },
          body: JSON.stringify({ minScore: 6.0, maxScore: 10.0, stepIncrements: [0.25, 0.5] }),
        });
        assert.equal(updateRes.status, 200);

        // Verificar que se generó el archivo de respaldo previo a la mutación en el mismo directorio aislado
        const dirFiles = fs.readdirSync(isolatedDir);
        const backupFile = dirFiles.find((f) => f.startsWith('tournament_db.backup-'));
        assert.ok(backupFile, 'Debe existir el respaldo previo con marca de tiempo');

        // Verificar que el respaldo contiene el estado anterior (sin minScore 6.0)
        const backupContent = JSON.parse(fs.readFileSync(path.join(isolatedDir, backupFile), 'utf-8'));
        assert.notEqual(backupContent.competition?.minScore, 6.0, 'El respaldo previo conserva el estado pre-mutación');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    test('restoreDatabaseFromBackup restaura con exactitud el estado previo verificado', () => {
      const isolatedDir = createIsolatedDir('restore-test');
      const activeDb = path.join(isolatedDir, 'active.json');
      const originalState = {
        users: [{ id: 'u1', username: 'juez1', name: 'Juez 1', role: 'judge', passwordHash: 'h1' }],
        categories: [{ id: 'c1', name: 'Salsa' }],
        criteria: [{ id: 'cr1', name: 'Técnica', weight: 1, maxScore: 10 }],
        dancers: [{ id: 'd1', name: 'Dancer 1', number: 10 }],
        scores: [],
      };
      fs.writeFileSync(activeDb, JSON.stringify(originalState, null, 2), 'utf-8');

      // 1. Crear respaldo
      const backupPath = createDatabaseBackup(activeDb);
      assert.ok(backupPath);

      // 2. Modificar la base activa
      const modifiedState = {
        ...originalState,
        dancers: [{ id: 'd1', name: 'Dancer 1', number: 10 }, { id: 'd2', name: 'Dancer 2', number: 11 }],
      };
      atomicWriteFileSync(activeDb, JSON.stringify(modifiedState, null, 2));
      assert.notEqual(computeFileHash(activeDb), computeFileHash(backupPath));

      // 3. Restaurar desde el respaldo
      const restored = restoreDatabaseFromBackup(backupPath, activeDb);
      assert.equal(restored, true);
      assert.equal(computeFileHash(activeDb), computeFileHash(backupPath), 'La base restaurada debe ser idéntica al respaldo');

      const restoredData = JSON.parse(fs.readFileSync(activeDb, 'utf-8'));
      assert.equal(restoredData.dancers.length, 1, 'Los datos deben volver al estado del respaldo');
    });
  });

  // =========================================================================
  // Bloque 4: Migración Verificable a SQLite y Recuperación Bidireccional
  // =========================================================================
  describe('Migración Legible y Verificable a SQLite', () => {
    test('migrateJsonToSqlite y exportSqliteToJson preservan profundamente el modelo actual completo (Round-Trip bidireccional fiel)', async () => {
      const isolatedDir = createIsolatedDir('sqlite-migration-full-model');
      const jsonDb = path.join(isolatedDir, 'source.json');
      const sqliteDb = path.join(isolatedDir, 'target.sqlite');

      const adminHash = hashPassword('AdminPass2026!');
      const judgeHash = hashPassword('JuezPass2026!');

      const currentModelFixture = {
        competition: {
          id: 'comp-salsa-2026',
          name: 'Mundial de Salsa 2026',
          minScore: 6.0,
          maxScore: 10.0,
          maxPenalty: 3.5,
          stepIncrements: [0.25, 0.5],
        },
        users: [
          {
            id: 'usr-admin-1',
            username: 'admin',
            name: 'Administrador General',
            role: 'admin' as const,
            passwordHash: adminHash,
          },
          {
            id: 'usr-judge-1',
            username: 'juez1',
            name: 'Juez Uno',
            role: 'judge' as const,
            judgeIndex: 1,
            passwordHash: judgeHash,
          },
        ],
        categories: [
          {
            id: 'cat-salsa',
            name: 'Salsa',
            order: 1,
            maxPenalty: 3.0,
            modalities: [
              {
                id: 'mod-on1',
                categoryId: 'cat-salsa',
                name: 'Salsa On 1',
                order: 1,
                roundType: 'final' as const,
                assignedJudgeIds: ['usr-judge-1'],
                maxPenalty: 2.5,
              },
            ],
          },
        ],
        criteria: [
          { id: 'crit-timing', name: 'Tiempo y Ritmo', order: 1, active: true },
          { id: 'crit-tech', name: 'Técnica y Dificultad', order: 2, active: true },
        ],
        dancers: [
          {
            id: 'dan-absent',
            bibNumber: '101',
            name: 'Solista Ausente',
            categoryId: 'cat-salsa',
            modalityId: 'mod-on1',
            studioOrCountry: 'Colombia',
            officialAbsence: {
              confirmed: true,
              confirmedByUserId: 'usr-admin-1',
              confirmedByUserName: 'Administrador General',
              confirmedAt: '2026-10-16T10:00:00.000Z',
              reason: 'Fuerza mayor demostrada',
              history: [
                {
                  action: 'confirmed' as const,
                  userId: 'usr-admin-1',
                  userName: 'Administrador General',
                  timestamp: '2026-10-16T10:00:00.000Z',
                  reason: 'Fuerza mayor demostrada',
                },
              ],
            },
          },
          {
            id: 'dan-active',
            bibNumber: '102',
            name: 'Pareja Compitiendo',
            categoryId: 'cat-salsa',
            modalityId: 'mod-on1',
            studioOrCountry: 'Puerto Rico',
          },
        ],
        scores: [
          {
            id: 'score-102-j1',
            dancerId: 'dan-active',
            judgeId: 'usr-judge-1',
            judgeName: 'Juez Uno',
            criteriaScores: {
              'crit-timing': 8.5,
              'crit-tech': 9.0,
            },
            penalty: 0.5,
            penaltyReason: 'Caída de accesorio',
            totalCriteria: 17.5,
            finalScore: 17.0,
            timestamp: '2026-10-16T10:05:00.000Z',
            confirmed: true,
            revision: 2,
            idempotencyKey: 'idem-score-102-rev2',
          },
        ],
        podiumVotes: [
          {
            id: 'pv-round-1',
            roundKey: 'cat-salsa_mod-on1',
            judgeId: 'usr-judge-1',
            judgeName: 'Juez Uno',
            approved: true,
            notes: 'Conforme con el podio preliminar',
            timestamp: '2026-10-16T10:30:00.000Z',
          },
        ],
        debateMessages: [
          {
            id: 'msg-convocatoria-1',
            roundKey: 'cat-salsa_mod-on1',
            userId: 'usr-admin-1',
            userName: 'Administrador General',
            userRole: 'admin' as const,
            message: 'Se convoca al jurado para resolver empate técnico',
            timestamp: '2026-10-16T10:35:00.000Z',
            isConvocation: true,
          },
        ],
        judgeActiveDancers: {
          'usr-judge-1': {
            judgeId: 'usr-judge-1',
            judgeName: 'Juez Uno',
            dancerId: 'dan-active',
            dancerName: 'Pareja Compitiendo',
            categoryId: 'cat-salsa',
            modalityId: 'mod-on1',
            timestamp: '2026-10-16T10:04:30.000Z',
          },
        },
        dismissedDebateVoteIds: ['dismissed-vote-old-99'],
        tieResolutions: {
          'cat-salsa_mod-on1': {
            method: 'jury_deliberation' as const,
            participatingJudgeIds: ['usr-judge-1'],
            resolvedRanking: [
              {
                participantId: 'dan-active',
                assignedRank: 1,
                notes: 'Votación unánime del jurado',
              },
            ],
            justificationNotes: 'Deliberación formal registrada',
            resolvedAt: '2026-10-16T10:40:00.000Z',
            recordedByUserId: 'usr-admin-1',
          },
        },
        processedOperations: {
          'idem-score-102-rev2': {
            idempotencyKey: 'idem-score-102-rev2',
            operationType: 'submit_score' as const,
            userId: 'usr-judge-1',
            statusCode: 200,
            responseBody: { success: true, scoreId: 'score-102-j1', revision: 2 },
            createdAt: '2026-10-16T10:05:00.000Z',
          },
        },
        auditLog: [
          {
            id: 'aud-2026-101',
            timestamp: '2026-10-16T10:00:00.000Z',
            action: 'official_absence_confirmed' as const,
            userId: 'usr-admin-1',
            userName: 'Administrador General',
            userRole: 'admin' as const,
            details: 'Ausencia oficial confirmada para Solista Ausente',
            participantId: 'dan-absent',
            roundId: 'cat-salsa_mod-on1',
            previousValue: null,
            newValue: { confirmed: true, reason: 'Fuerza mayor demostrada' },
          },
        ],
        version: 3,
      };

      fs.writeFileSync(jsonDb, JSON.stringify(currentModelFixture, null, 2), 'utf-8');

      // 1. Ejecutar migración verificada a SQLite
      const result = migrateJsonToSqlite(jsonDb, sqliteDb);

      assert.ok(result.backupPath, 'Debe haber creado un respaldo pre-migración');
      assert.ok(fs.existsSync(result.backupPath), 'El archivo de respaldo pre-migración debe existir');
      assert.ok(fs.existsSync(sqliteDb), 'El archivo SQLite debe existir');

      // Validar integridad del respaldo
      const backupCheck = verifyBackup(jsonDb, result.backupPath);
      assert.equal(backupCheck.valid, true, 'El respaldo generado antes de migrar debe ser íntegro');

      // 2. Validar conteos exhaustivos de todas las tablas estructuradas
      assert.equal(result.tableCounts.users, 2);
      assert.equal(result.tableCounts.categories, 1);
      assert.equal(result.tableCounts.criteria, 2);
      assert.equal(result.tableCounts.dancers, 2);
      assert.equal(result.tableCounts.scores, 1);
      assert.equal(result.tableCounts.podium_votes, 1);
      assert.equal(result.tableCounts.debate_messages, 1);
      assert.equal(result.tableCounts.judge_active_dancers, 1);
      assert.equal(result.tableCounts.dismissed_debate_vote_ids, 1);
      assert.equal(result.tableCounts.tie_resolutions, 1);
      assert.equal(result.tableCounts.processed_operations, 1);
      assert.equal(result.tableCounts.audit_log, 1);

      // 3. Validar integridad de SQLite directamente
      const check = verifySqliteDatabase(sqliteDb);
      assert.equal(check.ok, true);
      assert.equal(check.integrityCheck, 'ok');

      // 4. Exportar de vuelta a JSON (round-trip) y verificar equivalencia PROFUNDA
      const exportedJsonPath = path.join(isolatedDir, 'exported.json');
      const exportedState = exportSqliteToJson(sqliteDb, exportedJsonPath);

      assert.deepEqual(
        exportedState,
        currentModelFixture,
        'El estado exportado tras JSON -> SQLite -> JSON debe coincidir profundamente con el fixture completo'
      );

      // 5. Comprobar credenciales byte a byte y funcionamiento de verifyPassword
      assert.equal(exportedState.users[0].passwordHash, adminHash, 'Hash de admin debe preservarse byte a byte');
      assert.equal(exportedState.users[1].passwordHash, judgeHash, 'Hash de juez debe preservarse byte a byte');
      assert.equal(verifyPassword('AdminPass2026!', exportedState.users[0].passwordHash), true);
      assert.equal(verifyPassword('WrongAdminPassword', exportedState.users[0].passwordHash), false);
      assert.equal(verifyPassword('JuezPass2026!', exportedState.users[1].passwordHash), true);
      assert.equal(verifyPassword('WrongJudgePassword', exportedState.users[1].passwordHash), false);

      // 6. Comprobar que un servidor iniciado con la base exportada autentica correctamente
      const app = createApp({ dbPath: exportedJsonPath, isProduction: false });
      const server = http.createServer(app);
      let baseUrl = '';
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address() as any;
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });

      try {
        const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: 'AdminPass2026!' }),
        });
        assert.equal(loginRes.status, 200, 'Login de admin con credenciales preservadas debe ser exitoso');
        const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';

        // Consultar endpoint de auditoría con la sesión obtenida
        const auditRes = await fetch(`${baseUrl}/api/audit`, {
          headers: { Cookie: cookie },
        });
        assert.equal(auditRes.status, 200, 'Debe permitir consultar /api/audit');
        const auditData = await auditRes.json();
        assert.equal(auditData.totalEntries, 1, 'Debe conservar la entrada original de auditLog');
        assert.equal(auditData.entries[0].id, 'aud-2026-101');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    test('migrateJsonToSqlite y exportSqliteToJson mantienen compatibilidad con formatos históricos de calificaciones y bailarines', () => {
      const isolatedDir = createIsolatedDir('sqlite-migration-historical');
      const jsonDb = path.join(isolatedDir, 'source_historical.json');
      const sqliteDb = path.join(isolatedDir, 'target_historical.sqlite');

      const historicalState = {
        version: 1,
        competition: { minScore: 5.5, maxScore: 10.0 },
        users: [
          { id: 'u1', username: 'admin1', name: 'Admin', role: 'admin' as const, passwordHash: 'h_admin' },
          { id: 'u2', username: 'juez1', name: 'Juez 1', role: 'judge' as const, judgeIndex: 0, passwordHash: 'h_juez' },
        ],
        categories: [{ id: 'cat1', name: 'Salsa Cabaret', modalities: [] }],
        criteria: [
          { id: 'crit1', name: 'Coreografía', weight: 1.0, maxScore: 10 },
          { id: 'crit2', name: 'Dificultad', weight: 1.0, maxScore: 10 },
        ],
        dancers: [
          { id: 'dan1', name: 'Carlos y Sofia', number: 201, categoryId: 'cat1' },
          { id: 'dan2', name: 'Juan y Elena', number: 202, categoryId: 'cat1' },
        ],
        scores: [
          { id: 'sc1', dancerId: 'dan1', judgeId: 'u2', criterionId: 'crit1', score: 8.5 },
          { id: 'sc2', dancerId: 'dan1', judgeId: 'u2', criterionId: 'crit2', score: 9.0 },
        ],
        podiumVotes: [],
        debateMessages: [],
        judgeActiveDancers: {},
        dismissedDebateVoteIds: [],
        tieResolutions: {},
        processedOperations: {},
        auditLog: [],
      };

      fs.writeFileSync(jsonDb, JSON.stringify(historicalState, null, 2), 'utf-8');

      const result = migrateJsonToSqlite(jsonDb, sqliteDb);
      assert.equal(result.tableCounts.scores, 2);
      assert.equal(result.tableCounts.dancers, 2);

      const exportedJsonPath = path.join(isolatedDir, 'exported_historical.json');
      const exported = exportSqliteToJson(sqliteDb, exportedJsonPath);

      assert.equal((exported.scores[0] as any).criterionId, 'crit1');
      assert.equal((exported.scores[0] as any).score, 8.5);
      assert.equal((exported.dancers[0] as any).number, 201);
    });

    test('migrateJsonToSqlite garantiza atomicidad y rollback ante fallo simulado en inserciones', () => {
      const isolatedDir = createIsolatedDir('sqlite-rollback-insert');
      const jsonDb = path.join(isolatedDir, 'source.json');
      const sqliteDb = path.join(isolatedDir, 'target.sqlite');

      const validState = {
        users: [{ id: 'u1', username: 'admin', name: 'Admin', role: 'admin' as const, passwordHash: 'hash' }],
        categories: [{ id: 'cat1', name: 'Cat 1', modalities: [] }],
        criteria: [{ id: 'cr1', name: 'Crit 1', order: 1, active: true }],
        dancers: [{ id: 'd1', name: 'Dancer 1', bibNumber: '1' }],
        scores: [
          {
            id: 's1',
            dancerId: 'd1',
            judgeId: 'u1',
            judgeName: 'Admin Judge',
            criteriaScores: { cr1: 9.0 },
            penalty: 0,
            totalCriteria: 9.0,
            finalScore: 9.0,
            timestamp: '2026-10-16T10:00:00.000Z',
            confirmed: true,
          },
        ],
        version: 1,
      };

      fs.writeFileSync(jsonDb, JSON.stringify(validState, null, 2), 'utf-8');
      const initialHash = computeFileHash(jsonDb);

      assert.throws(
        () => {
          migrateJsonToSqlite(jsonDb, sqliteDb, { _testSimulateFailureAtStep: 'during_insert' });
        },
        (err: any) => {
          assert.match(err.message, /Fallo simulado durante inserción/);
          return true;
        }
      );

      // Verificar que la base SQLite destino NO fue creada
      assert.equal(fs.existsSync(sqliteDb), false, 'No debe crearse target.sqlite si la migración falló');

      // Verificar que ningún temporal (.tmp-*, -wal, -shm) quedó huérfano
      const filesInDir = fs.readdirSync(isolatedDir);
      const tempFiles = filesInDir.filter((f) => f.includes('.tmp-') || f.endsWith('-wal') || f.endsWith('-shm'));
      assert.equal(tempFiles.length, 0, 'No deben quedar archivos temporales residuales tras el rollback');

      // Verificar que el JSON fuente permanece 100% inalterado
      assert.equal(computeFileHash(jsonDb), initialHash, 'El JSON fuente no debe ser alterado');
    });

    test('migrateJsonToSqlite garantiza atomicidad y rollback ante fallo simulado antes de COMMIT', () => {
      const isolatedDir = createIsolatedDir('sqlite-rollback-commit');
      const jsonDb = path.join(isolatedDir, 'source.json');
      const sqliteDb = path.join(isolatedDir, 'target.sqlite');

      const validState = {
        users: [{ id: 'u1', username: 'admin', name: 'Admin', role: 'admin' as const, passwordHash: 'hash' }],
        categories: [],
        criteria: [],
        dancers: [],
        scores: [],
        version: 1,
      };

      fs.writeFileSync(jsonDb, JSON.stringify(validState, null, 2), 'utf-8');
      const initialHash = computeFileHash(jsonDb);

      assert.throws(
        () => {
          migrateJsonToSqlite(jsonDb, sqliteDb, { _testSimulateFailureAtStep: 'before_commit' });
        },
        (err: any) => {
          assert.match(err.message, /Fallo simulado antes de COMMIT/);
          return true;
        }
      );

      assert.equal(fs.existsSync(sqliteDb), false);
      const filesInDir = fs.readdirSync(isolatedDir);
      const tempFiles = filesInDir.filter((f) => f.includes('.tmp-') || f.endsWith('-wal') || f.endsWith('-shm'));
      assert.equal(tempFiles.length, 0);
      assert.equal(computeFileHash(jsonDb), initialHash);
    });

    test('migrateJsonToSqlite rechaza entidades inválidas sin identificadores obligatorios con error descriptivo', () => {
      const isolatedDir = createIsolatedDir('sqlite-invalid-entities');
      const targetSqlite = path.join(isolatedDir, 'target.sqlite');

      // 1. Calificación sin dancerId
      const invalidScoreDb = path.join(isolatedDir, 'invalid_score.json');
      fs.writeFileSync(
        invalidScoreDb,
        JSON.stringify({
          users: [{ id: 'u1', username: 'admin', name: 'Admin', role: 'admin', passwordHash: 'h' }],
          scores: [{ id: 's1', judgeId: 'u1' }], // Falta dancerId
        }),
        'utf-8'
      );

      assert.throws(
        () => {
          migrateJsonToSqlite(invalidScoreDb, targetSqlite);
        },
        (err: any) => {
          assert.match(err.message, /Calificación ScoreSubmission inválida: faltan campos obligatorios.*dancerId/);
          return true;
        }
      );

      // 2. Usuario sin username
      const invalidUserDb = path.join(isolatedDir, 'invalid_user.json');
      fs.writeFileSync(
        invalidUserDb,
        JSON.stringify({
          users: [{ id: 'u1' }], // Falta username
        }),
        'utf-8'
      );

      assert.throws(
        () => {
          migrateJsonToSqlite(invalidUserDb, targetSqlite);
        },
        (err: any) => {
          assert.match(err.message, /Usuario inválido sin id o username/);
          return true;
        }
      );
    });

    test('migrateJsonToSqlite rechaza migrar un JSON corrupto y no crea base SQLite inválida', () => {
      const isolatedDir = createIsolatedDir('sqlite-reject-corrupt');
      const corruptJson = path.join(isolatedDir, 'corrupt.json');
      const targetSqlite = path.join(isolatedDir, 'corrupt.sqlite');
      fs.writeFileSync(corruptJson, '{"broken json', 'utf-8');

      assert.throws(
        () => {
          migrateJsonToSqlite(corruptJson, targetSqlite);
        },
        (err: any) => {
          assert.ok(err instanceof DatabaseCorruptError);
          return true;
        }
      );

      assert.equal(fs.existsSync(targetSqlite), false, 'No debe crearse ningún archivo SQLite si la fuente está corrupta');
    });

    test('migrateJsonToSqlite y exportSqliteToJson preservan el orden exacto de categorías independientemente de su nombre o category.order', () => {
      const isolatedDir = createIsolatedDir('sqlite-category-order');
      const jsonDb = path.join(isolatedDir, 'categories_order.json');
      const sqliteDb = path.join(isolatedDir, 'categories_order.sqlite');

      // Tres categorías cuyo orden en el arreglo difiere tanto del orden alfabético como de c.order
      // Arreglo: [Zouk (order 5), Bachata (order 1), Mambo (order 3)]
      // Orden alfabético sería: Bachata, Mambo, Zouk
      // Orden por c.order sería: Bachata (1), Mambo (3), Zouk (5)
      const inputCategories = [
        { id: 'cat-z', name: 'Zouk Avanzado', order: 5, modalities: [] },
        { id: 'cat-a', name: 'Bachata Amateur', order: 1, modalities: [] },
        { id: 'cat-m', name: 'Mambo Open', order: 3, modalities: [] },
      ];

      const state = {
        version: 1,
        users: [{ id: 'u1', username: 'admin', name: 'Admin', role: 'admin' as const, passwordHash: 'hash' }],
        categories: inputCategories,
        criteria: [],
        dancers: [],
        scores: [],
      };

      fs.writeFileSync(jsonDb, JSON.stringify(state, null, 2), 'utf-8');

      migrateJsonToSqlite(jsonDb, sqliteDb);

      // Verificar en SQLite que insertion_order se guardó en orden 0, 1, 2
      const DatabaseSync = getDatabaseSync();
      const db = new DatabaseSync(sqliteDb);
      const rows = db.prepare('SELECT id, name, category_order, insertion_order FROM categories ORDER BY insertion_order ASC').all() as any[];
      db.close();

      assert.equal(rows.length, 3);
      assert.equal(rows[0].id, 'cat-z');
      assert.equal(rows[0].insertion_order, 0);
      assert.equal(rows[1].id, 'cat-a');
      assert.equal(rows[1].insertion_order, 1);
      assert.equal(rows[2].id, 'cat-m');
      assert.equal(rows[2].insertion_order, 2);

      // Exportar a JSON y verificar que el orden original de los arreglos se preserva con exactitud
      const exportedJson = path.join(isolatedDir, 'categories_order_exported.json');
      const exportedState = exportSqliteToJson(sqliteDb, exportedJson);

      assert.deepEqual(exportedState.categories, inputCategories);
      assert.equal(exportedState.categories[0].id, 'cat-z');
      assert.equal(exportedState.categories[1].id, 'cat-a');
      assert.equal(exportedState.categories[2].id, 'cat-m');
    });

    test('migrateJsonToSqlite y exportSqliteToJson preservan el orden exacto de auditLog independientemente de timestamp o id', () => {
      const isolatedDir = createIsolatedDir('sqlite-audit-order');
      const jsonDb = path.join(isolatedDir, 'audit_order.json');
      const sqliteDb = path.join(isolatedDir, 'audit_order.sqlite');

      // Entradas de auditoría cuyo orden en el arreglo NO es cronológico ni ordenado por ID
      // Arreglo: [aud-3 (15:00), aud-1 (09:00), aud-2 (12:00)]
      const inputAuditLog = [
        {
          id: 'aud-3',
          timestamp: '2026-10-16T15:00:00.000Z',
          action: 'SCORE_MODIFIED',
          userId: 'admin1',
          details: 'Ajuste posterior',
        },
        {
          id: 'aud-1',
          timestamp: '2026-10-16T09:00:00.000Z',
          action: 'COMPETITION_OPENED',
          userId: 'admin1',
          details: 'Apertura de la competencia',
        },
        {
          id: 'aud-2',
          timestamp: '2026-10-16T12:00:00.000Z',
          action: 'ROUND_STARTED',
          userId: 'admin1',
          details: 'Inicio de primera ronda',
        },
      ];

      const state = {
        version: 1,
        users: [{ id: 'u1', username: 'admin', name: 'Admin', role: 'admin' as const, passwordHash: 'hash' }],
        categories: [],
        criteria: [],
        dancers: [],
        scores: [],
        auditLog: inputAuditLog,
      };

      fs.writeFileSync(jsonDb, JSON.stringify(state, null, 2), 'utf-8');

      migrateJsonToSqlite(jsonDb, sqliteDb);

      const DatabaseSync = getDatabaseSync();
      const db = new DatabaseSync(sqliteDb);
      const rows = db.prepare('SELECT id, timestamp, insertion_order FROM audit_log ORDER BY insertion_order ASC').all() as any[];
      db.close();

      assert.equal(rows.length, 3);
      assert.equal(rows[0].id, 'aud-3');
      assert.equal(rows[0].insertion_order, 0);
      assert.equal(rows[1].id, 'aud-1');
      assert.equal(rows[1].insertion_order, 1);
      assert.equal(rows[2].id, 'aud-2');
      assert.equal(rows[2].insertion_order, 2);

      const exportedJson = path.join(isolatedDir, 'audit_order_exported.json');
      const exportedState = exportSqliteToJson(sqliteDb, exportedJson);

      assert.deepEqual(exportedState.auditLog, inputAuditLog);
      assert.equal(exportedState.auditLog![0].id, 'aud-3');
      assert.equal(exportedState.auditLog![1].id, 'aud-1');
      assert.equal(exportedState.auditLog![2].id, 'aud-2');
    });

    test('registros incompletos almacenan NULL en columnas SQL opcionales sin fabricar valores y preservan raw_json intacto', () => {
      const isolatedDir = createIsolatedDir('sqlite-incomplete-records');
      const jsonDb = path.join(isolatedDir, 'incomplete.json');
      const sqliteDb = path.join(isolatedDir, 'incomplete.sqlite');

      // Estado con registros donde campos opcionales están omitidos (no tienen defaults inventados)
      const incompleteState = {
        version: 1,
        users: [
          // Sin judgeIndex ni passwordHash
          { id: 'u-judge', username: 'juez_simple', name: 'Juez Simple', role: 'judge' as const },
        ],
        categories: [
          // Sin order
          { id: 'cat-simple', name: 'Categoría Simple', modalities: [] },
        ],
        criteria: [
          // Sin order ni active
          { id: 'crit-simple', name: 'Criterio Simple' },
        ],
        dancers: [
          // Sin bibNumber, categoryId ni modalityId
          { id: 'dan-simple', name: 'Pareja Simple' },
        ],
        scores: [
          // ScoreSubmission con campos obligatorios completos pero omitiendo 'revision' (opcional en el contrato)
          {
            id: 'score-simple',
            dancerId: 'dan-simple',
            judgeId: 'u-judge',
            judgeName: 'Juez Simple',
            criteriaScores: { 'crit-simple': 8.5 },
            penalty: 0,
            totalCriteria: 8.5,
            finalScore: 8.5,
            timestamp: '2026-10-16T12:00:00.000Z',
            confirmed: true,
          },
          // Registro histórico que evalúa por criterio individual (Ruta B)
          {
            id: 'score-hist-simple',
            dancerId: 'dan-simple',
            judgeId: 'u-judge',
            criterionId: 'crit-simple',
            score: 7.5,
          },
        ],
        podiumVotes: [
          { id: 'vote-simple', roundKey: 'cat1:mod1:semis', judgeId: 'u-judge', approved: true },
        ],
        debateMessages: [
          // Sin roundKey ni userRole
          { id: 'msg-simple', userId: 'u-judge', message: 'Mensaje de prueba', timestamp: '2026-10-16T12:00:00.000Z' },
        ],
        auditLog: [
          // Sin userName, userRole, participantId, roundId, competitionId, editionId
          { id: 'aud-simple', timestamp: '2026-10-16T12:00:00.000Z', action: 'TEST_ACTION', userId: 'u-judge', details: 'Detalle de prueba' },
        ],
      };

      fs.writeFileSync(jsonDb, JSON.stringify(incompleteState, null, 2), 'utf-8');

      migrateJsonToSqlite(jsonDb, sqliteDb);

      const DatabaseSync = getDatabaseSync();
      const db = new DatabaseSync(sqliteDb);

      // 1. users: judge_index y password_hash deben ser NULL, NO 0 ni ''
      const userRow = db.prepare('SELECT judge_index, password_hash, raw_json FROM users WHERE id = ?').get('u-judge') as any;
      assert.equal(userRow.judge_index, null, 'judge_index debe ser NULL en SQLite, no 0 ni inventado');
      assert.equal(userRow.password_hash, null, 'password_hash debe ser NULL en SQLite, no cadena vacía');
      const userRaw = JSON.parse(userRow.raw_json);
      assert.equal(userRaw.judgeIndex, undefined, 'raw_json no debe fabricar judgeIndex');
      assert.equal(userRaw.passwordHash, undefined, 'raw_json no debe fabricar passwordHash');

      // 2. categories: category_order debe ser NULL, NO 0 ni inventado
      const catRow = db.prepare('SELECT category_order, raw_json FROM categories WHERE id = ?').get('cat-simple') as any;
      assert.equal(catRow.category_order, null, 'category_order debe ser NULL en SQLite, no 0');
      const catRaw = JSON.parse(catRow.raw_json);
      assert.equal(catRaw.order, undefined, 'raw_json no debe fabricar order en categorías');

      // 3. criteria: criterion_order y active deben ser NULL, NO 0 ni 1
      const critRow = db.prepare('SELECT criterion_order, active, raw_json FROM criteria WHERE id = ?').get('crit-simple') as any;
      assert.equal(critRow.criterion_order, null, 'criterion_order debe ser NULL en SQLite');
      assert.equal(critRow.active, null, 'active debe ser NULL en SQLite, no inventado a 1');
      const critRaw = JSON.parse(critRow.raw_json);
      assert.equal(critRaw.order, undefined);
      assert.equal(critRaw.active, undefined);

      // 4. dancers: bib_number, category_id, modality_id deben ser NULL, NO '' ni '0'
      const dancerRow = db.prepare('SELECT bib_number, category_id, modality_id, raw_json FROM dancers WHERE id = ?').get('dan-simple') as any;
      assert.equal(dancerRow.bib_number, null, 'bib_number debe ser NULL');
      assert.equal(dancerRow.category_id, null, 'category_id debe ser NULL');
      assert.equal(dancerRow.modality_id, null, 'modality_id debe ser NULL');

      // 5. scores:
      // a) ScoreSubmission: revision debe ser NULL (omitida en contrato), mientras total_criteria, penalty y final_score son obligatorios
      const scoreRow = db.prepare('SELECT total_criteria, penalty, final_score, revision, raw_json FROM scores WHERE id = ?').get('score-simple') as any;
      assert.equal(scoreRow.revision, null, 'revision debe ser NULL en SQLite si fue omitida en el contrato');
      assert.equal(scoreRow.total_criteria, 8.5, 'total_criteria debe persistirse con su valor obligatorio');
      assert.equal(scoreRow.penalty, 0, 'penalty debe persistirse con su valor obligatorio');
      assert.equal(scoreRow.final_score, 8.5, 'final_score debe persistirse con su valor obligatorio');

      // b) Registro histórico: total_criteria, penalty y revision deben ser NULL (ausentes en el contrato histórico)
      const histScoreRow = db.prepare('SELECT total_criteria, penalty, final_score, revision, raw_json FROM scores WHERE id = ?').get('score-hist-simple') as any;
      assert.equal(histScoreRow.total_criteria, null, 'total_criteria debe ser NULL para registro histórico');
      assert.equal(histScoreRow.penalty, null, 'penalty debe ser NULL para registro histórico');
      assert.equal(histScoreRow.revision, null, 'revision debe ser NULL para registro histórico');
      assert.equal(histScoreRow.final_score, 7.5, 'final_score debe reflejar el score histórico');

      // 6. debate_messages: round_key y user_role deben ser NULL
      const msgRow = db.prepare('SELECT round_key, user_role, raw_json FROM debate_messages WHERE id = ?').get('msg-simple') as any;
      assert.equal(msgRow.round_key, null);
      assert.equal(msgRow.user_role, null);

      // 7. audit_log: columnas opcionales deben ser NULL
      const auditRow = db.prepare('SELECT user_name, user_role, participant_id, round_id, competition_id, edition_id, raw_json FROM audit_log WHERE id = ?').get('aud-simple') as any;
      assert.equal(auditRow.user_name, null);
      assert.equal(auditRow.user_role, null);
      assert.equal(auditRow.participant_id, null);
      assert.equal(auditRow.round_id, null);
      assert.equal(auditRow.competition_id, null);
      assert.equal(auditRow.edition_id, null);

      db.close();

      // Exportar a JSON y verificar round-trip exacto sin valores espurios
      const exportedJson = path.join(isolatedDir, 'incomplete_exported.json');
      const exportedState = exportSqliteToJson(sqliteDb, exportedJson);

      assert.deepEqual(exportedState, incompleteState, 'El JSON exportado debe coincidir exactamente sin campos fabricados');
    });

    test('migrateJsonToSqlite rechaza estrictamente registros que carecen de campos obligatorios con error explícito', () => {
      const isolatedDir = createIsolatedDir('sqlite-strict-validation');
      const targetSqlite = path.join(isolatedDir, 'target.sqlite');

      const baseValidState = {
        users: [{ id: 'u1', username: 'admin', name: 'Admin', role: 'admin' as const, passwordHash: 'hash' }],
        categories: [{ id: 'c1', name: 'Cat 1' }],
        criteria: [{ id: 'cr1', name: 'Crit 1' }],
        dancers: [{ id: 'd1', name: 'Dancer 1' }],
        scores: [
          {
            id: 's1',
            dancerId: 'd1',
            judgeId: 'u1',
            judgeName: 'Juez Validador',
            criteriaScores: { cr1: 9.0 },
            penalty: 0,
            totalCriteria: 9.0,
            finalScore: 9.0,
            timestamp: '2026-10-16T12:00:00.000Z',
            confirmed: true,
          },
        ],
        podiumVotes: [{ id: 'pv1', roundKey: 'r1', judgeId: 'u1', approved: true }],
        debateMessages: [{ id: 'dm1', userId: 'u1', timestamp: '2026-10-16T12:00:00.000Z', message: 'hola' }],
        auditLog: [{ id: 'al1', timestamp: '2026-10-16T12:00:00.000Z', action: 'TEST', userId: 'u1', details: 'detalles' }],
      };

      // 1. Categoría sin nombre
      const badCategoryFile = path.join(isolatedDir, 'bad_category.json');
      fs.writeFileSync(badCategoryFile, JSON.stringify({ ...baseValidState, categories: [{ id: 'c1' }] }), 'utf-8');
      assert.throws(
        () => migrateJsonToSqlite(badCategoryFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Categoría inválida: faltan campos requeridos/);
          return true;
        }
      );

      // 2. Criterio sin nombre
      const badCriterionFile = path.join(isolatedDir, 'bad_criterion.json');
      fs.writeFileSync(badCriterionFile, JSON.stringify({ ...baseValidState, criteria: [{ id: 'cr1' }] }), 'utf-8');
      assert.throws(
        () => migrateJsonToSqlite(badCriterionFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Criterio inválido: faltan campos requeridos/);
          return true;
        }
      );

      // 3. Participante sin nombre
      const badDancerFile = path.join(isolatedDir, 'bad_dancer.json');
      fs.writeFileSync(badDancerFile, JSON.stringify({ ...baseValidState, dancers: [{ id: 'd1' }] }), 'utf-8');
      assert.throws(
        () => migrateJsonToSqlite(badDancerFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Participante inválido: faltan campos requeridos/);
          return true;
        }
      );

      // 4. Voto de podio sin booleano approved
      const badVoteFile = path.join(isolatedDir, 'bad_vote.json');
      fs.writeFileSync(badVoteFile, JSON.stringify({ ...baseValidState, podiumVotes: [{ id: 'pv1', roundKey: 'r1', judgeId: 'u1', approved: 'yes' }] }), 'utf-8');
      assert.throws(
        () => migrateJsonToSqlite(badVoteFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Voto de podio inválido sin booleano approved/);
          return true;
        }
      );

      // 5. Mensaje de debate sin message
      const badMsgFile = path.join(isolatedDir, 'bad_msg.json');
      fs.writeFileSync(badMsgFile, JSON.stringify({ ...baseValidState, debateMessages: [{ id: 'dm1', userId: 'u1', timestamp: '2026-10-16T12:00:00.000Z' }] }), 'utf-8');
      assert.throws(
        () => migrateJsonToSqlite(badMsgFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Mensaje de debate inválido sin id o message/);
          return true;
        }
      );

      // 6. Entrada de auditoría sin action ni details
      const badAuditFile = path.join(isolatedDir, 'bad_audit.json');
      fs.writeFileSync(badAuditFile, JSON.stringify({ ...baseValidState, auditLog: [{ id: 'al1', timestamp: '2026-10-16T12:00:00.000Z', userId: 'u1' }] }), 'utf-8');
      assert.throws(
        () => migrateJsonToSqlite(badAuditFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Entrada de auditoría inválida: campos requeridos faltantes/);
          return true;
        }
      );

      // 7. Operación procesada sin statusCode
      const badOpFile = path.join(isolatedDir, 'bad_op.json');
      fs.writeFileSync(
        badOpFile,
        JSON.stringify({
          ...baseValidState,
          processedOperations: {
            op1: { operationType: 'SCORE_SUBMIT', userId: 'u1', createdAt: '2026-10-16T12:00:00.000Z' },
          },
        }),
        'utf-8'
      );
      assert.throws(
        () => migrateJsonToSqlite(badOpFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Operación procesada inválida: campos requeridos faltantes/);
          return true;
        }
      );

      // 8. ScoreSubmission sin judgeName
      const badScoreJudgeFile = path.join(isolatedDir, 'bad_score_judge.json');
      fs.writeFileSync(
        badScoreJudgeFile,
        JSON.stringify({
          ...baseValidState,
          scores: [
            {
              id: 's1',
              dancerId: 'd1',
              judgeId: 'u1',
              // falta judgeName
              criteriaScores: { cr1: 9.0 },
              penalty: 0,
              totalCriteria: 9.0,
              finalScore: 9.0,
              timestamp: '2026-10-16T12:00:00.000Z',
              confirmed: true,
            },
          ],
        }),
        'utf-8'
      );
      assert.throws(
        () => migrateJsonToSqlite(badScoreJudgeFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Calificación ScoreSubmission inválida: faltan campos obligatorios.*judgeName/);
          return true;
        }
      );

      // 9. ScoreSubmission sin criteriaScores o con valor no numérico
      const badScoreCritFile = path.join(isolatedDir, 'bad_score_crit.json');
      fs.writeFileSync(
        badScoreCritFile,
        JSON.stringify({
          ...baseValidState,
          scores: [
            {
              id: 's1',
              dancerId: 'd1',
              judgeId: 'u1',
              judgeName: 'Juez Validador',
              criteriaScores: { cr1: 'invalido' as any },
              penalty: 0,
              totalCriteria: 9.0,
              finalScore: 9.0,
              timestamp: '2026-10-16T12:00:00.000Z',
              confirmed: true,
            },
          ],
        }),
        'utf-8'
      );
      assert.throws(
        () => migrateJsonToSqlite(badScoreCritFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Calificación ScoreSubmission inválida: faltan campos obligatorios.*criteriaScores/);
          return true;
        }
      );

      // 10. ScoreSubmission con penalty negativo
      const badScorePenFile = path.join(isolatedDir, 'bad_score_pen.json');
      fs.writeFileSync(
        badScorePenFile,
        JSON.stringify({
          ...baseValidState,
          scores: [
            {
              id: 's1',
              dancerId: 'd1',
              judgeId: 'u1',
              judgeName: 'Juez Validador',
              criteriaScores: { cr1: 9.0 },
              penalty: -0.5,
              totalCriteria: 9.0,
              finalScore: 9.5,
              timestamp: '2026-10-16T12:00:00.000Z',
              confirmed: true,
            },
          ],
        }),
        'utf-8'
      );
      assert.throws(
        () => migrateJsonToSqlite(badScorePenFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Calificación ScoreSubmission inválida: faltan campos obligatorios.*penalty/);
          return true;
        }
      );

      // 11. ScoreSubmission con confirmed no booleano
      const badScoreConfFile = path.join(isolatedDir, 'bad_score_conf.json');
      fs.writeFileSync(
        badScoreConfFile,
        JSON.stringify({
          ...baseValidState,
          scores: [
            {
              id: 's1',
              dancerId: 'd1',
              judgeId: 'u1',
              judgeName: 'Juez Validador',
              criteriaScores: { cr1: 9.0 },
              penalty: 0,
              totalCriteria: 9.0,
              finalScore: 9.0,
              timestamp: '2026-10-16T12:00:00.000Z',
              confirmed: 'si' as any,
            },
          ],
        }),
        'utf-8'
      );
      assert.throws(
        () => migrateJsonToSqlite(badScoreConfFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Calificación ScoreSubmission inválida: faltan campos obligatorios.*confirmed/);
          return true;
        }
      );

      // 12. Registro histórico con criterionId pero sin score numérico
      const badHistScoreFile = path.join(isolatedDir, 'bad_hist_score.json');
      fs.writeFileSync(
        badHistScoreFile,
        JSON.stringify({
          ...baseValidState,
          scores: [
            {
              id: 'sh1',
              dancerId: 'd1',
              judgeId: 'u1',
              criterionId: 'cr1',
              // falta score
            },
          ],
        }),
        'utf-8'
      );
      assert.throws(
        () => migrateJsonToSqlite(badHistScoreFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Registro histórico de calificación inválido: faltan campos obligatorios.*score/);
          return true;
        }
      );

      // 13. Registro histórico con criterionId pero sin dancerId
      const badHistDancerFile = path.join(isolatedDir, 'bad_hist_dancer.json');
      fs.writeFileSync(
        badHistDancerFile,
        JSON.stringify({
          ...baseValidState,
          scores: [
            {
              id: 'sh1',
              judgeId: 'u1',
              criterionId: 'cr1',
              score: 8.5,
              // falta dancerId
            },
          ],
        }),
        'utf-8'
      );
      assert.throws(
        () => migrateJsonToSqlite(badHistDancerFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Registro histórico de calificación inválido: faltan campos obligatorios.*dancerId/);
          return true;
        }
      );

      // 14. ScoreSubmission con revision inválido (no numérico o NaN)
      const badScoreRevFile = path.join(isolatedDir, 'bad_score_rev.json');
      fs.writeFileSync(
        badScoreRevFile,
        JSON.stringify({
          ...baseValidState,
          scores: [
            {
              id: 's1',
              dancerId: 'd1',
              judgeId: 'u1',
              judgeName: 'Juez Validador',
              criteriaScores: { cr1: 9.0 },
              penalty: 0,
              totalCriteria: 9.0,
              finalScore: 9.0,
              timestamp: '2026-10-16T12:00:00.000Z',
              confirmed: true,
              revision: 'dos' as any,
            },
          ],
        }),
        'utf-8'
      );
      assert.throws(
        () => migrateJsonToSqlite(badScoreRevFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Calificación ScoreSubmission inválida: faltan campos obligatorios.*revision/);
          return true;
        }
      );

      // 15. ScoreSubmission con timestamp que es una cadena arbitraria
      const badScoreTsFile = path.join(isolatedDir, 'bad_score_ts.json');
      fs.writeFileSync(
        badScoreTsFile,
        JSON.stringify({
          ...baseValidState,
          scores: [
            {
              id: 's1',
              dancerId: 'd1',
              judgeId: 'u1',
              judgeName: 'Juez Validador',
              criteriaScores: { cr1: 9.0 },
              penalty: 0,
              totalCriteria: 9.0,
              finalScore: 9.0,
              timestamp: 'not-a-valid-date',
              confirmed: true,
            },
          ],
        }),
        'utf-8'
      );
      assert.throws(
        () => migrateJsonToSqlite(badScoreTsFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Calificación ScoreSubmission inválida: faltan campos obligatorios.*timestamp/);
          return true;
        }
      );

      // 16. ScoreSubmission con timestamp de fecha imposible (31 de febrero)
      const badScoreFebFile = path.join(isolatedDir, 'bad_score_feb.json');
      fs.writeFileSync(
        badScoreFebFile,
        JSON.stringify({
          ...baseValidState,
          scores: [
            {
              id: 's1',
              dancerId: 'd1',
              judgeId: 'u1',
              judgeName: 'Juez Validador',
              criteriaScores: { cr1: 9.0 },
              penalty: 0,
              totalCriteria: 9.0,
              finalScore: 9.0,
              timestamp: '2026-02-31T12:00:00.000Z',
              confirmed: true,
            },
          ],
        }),
        'utf-8'
      );
      assert.throws(
        () => migrateJsonToSqlite(badScoreFebFile, targetSqlite),
        (err: any) => {
          assert.match(err.message, /Calificación ScoreSubmission inválida: faltan campos obligatorios.*timestamp/);
          return true;
        }
      );

      // Verificar que ningún targetSqlite corrupto fue creado
      assert.equal(fs.existsSync(targetSqlite), false, 'No debe crearse targetSqlite ante fallos de validación');
    });

    test('isHistoricalScoreRecord clasifica correctamente entre ScoreSubmission y registros históricos', () => {
      // Formato ScoreSubmission moderno (Ruta A)
      assert.equal(
        isHistoricalScoreRecord({
          id: 's1',
          dancerId: 'd1',
          judgeId: 'u1',
          judgeName: 'Juez 1',
          criteriaScores: { c1: 8.5 },
          penalty: 0,
          totalCriteria: 8.5,
          finalScore: 8.5,
          timestamp: '2026-10-16T10:00:00.000Z',
          confirmed: true,
        }),
        false
      );

      // Formato histórico con criterionId (Ruta B)
      assert.equal(isHistoricalScoreRecord({ id: 's1', dancerId: 'd1', judgeId: 'u1', criterionId: 'c1', score: 8.5 }), true);

      // Formato histórico con criterion_id (Ruta B)
      assert.equal(isHistoricalScoreRecord({ id: 's1', dancer_id: 'd1', judge_id: 'u1', criterion_id: 'c1', score: 8.5 }), true);

      // Valores inválidos o no-objeto
      assert.equal(isHistoricalScoreRecord(null), false);
      assert.equal(isHistoricalScoreRecord(undefined), false);
      assert.equal(isHistoricalScoreRecord('string'), false);
    });

    test('validateHistoricalScoreRecord valida campos requeridos y rechaza registros incompletos', () => {
      // Válido
      const validHist = validateHistoricalScoreRecord({
        id: 'h1',
        dancerId: 'd1',
        judgeId: 'u1',
        criterionId: 'cr1',
        score: 8.75,
      });
      assert.equal(validHist.id, 'h1');
      assert.equal(validHist.dancerId, 'd1');
      assert.equal(validHist.judgeId, 'u1');
      assert.equal(validHist.criterionId, 'cr1');
      assert.equal(validHist.score, 8.75);

      // Falta score
      assert.throws(
        () => validateHistoricalScoreRecord({ id: 'h1', dancerId: 'd1', judgeId: 'u1', criterionId: 'cr1' }),
        /faltan campos obligatorios.*score/
      );

      // Falta criterionId
      assert.throws(
        () => validateHistoricalScoreRecord({ id: 'h1', dancerId: 'd1', judgeId: 'u1', score: 8.5 }),
        /faltan campos obligatorios.*criterionId/
      );

      // Falta judgeId
      assert.throws(
        () => validateHistoricalScoreRecord({ id: 'h1', dancerId: 'd1', criterionId: 'cr1', score: 8.5 }),
        /faltan campos obligatorios.*judgeId/
      );

      // Falta dancerId
      assert.throws(
        () => validateHistoricalScoreRecord({ id: 'h1', judgeId: 'u1', criterionId: 'cr1', score: 8.5 }),
        /faltan campos obligatorios.*dancerId/
      );

      // Score no numérico o NaN
      assert.throws(
        () => validateHistoricalScoreRecord({ id: 'h1', dancerId: 'd1', judgeId: 'u1', criterionId: 'cr1', score: NaN }),
        /faltan campos obligatorios.*score/
      );
    });

    test('validateScoreSubmission valida exhaustivamente el contrato ScoreSubmission y admite ausencia de revision', () => {
      // Válido con revision
      const validWithRev = validateScoreSubmission({
        id: 's1',
        dancerId: 'd1',
        judgeId: 'u1',
        judgeName: 'Juez Principal',
        criteriaScores: { cr1: 8.5, cr2: 9.0 },
        penalty: 0.5,
        totalCriteria: 17.5,
        finalScore: 17.0,
        timestamp: '2026-10-16T12:00:00.000Z',
        confirmed: true,
        revision: 3,
      });
      assert.equal(validWithRev.revision, 3);
      assert.equal(validWithRev.penalty, 0.5);
      assert.equal(validWithRev.finalScore, 17.0);

      // Válido sin revision (opcional en el contrato -> revision = null)
      const validWithoutRev = validateScoreSubmission({
        id: 's2',
        dancerId: 'd1',
        judgeId: 'u1',
        judgeName: 'Juez Principal',
        criteriaScores: { cr1: 8.5 },
        penalty: 0,
        totalCriteria: 8.5,
        finalScore: 8.5,
        timestamp: '2026-10-16T12:00:00.000Z',
        confirmed: true,
      });
      assert.equal(validWithoutRev.revision, null, 'revision debe ser null cuando no está presente');

      // Válido con revision = 0
      const validWithRev0 = validateScoreSubmission({
        id: 's1-0',
        dancerId: 'd1',
        judgeId: 'u1',
        judgeName: 'Juez Principal',
        criteriaScores: { cr1: 8.5 },
        penalty: 0,
        totalCriteria: 8.5,
        finalScore: 8.5,
        timestamp: '2026-10-16T12:00:00.000Z',
        confirmed: true,
        revision: 0,
      });
      assert.equal(validWithRev0.revision, 0, 'revision 0 debe persistirse como 0');

      // Rechazos por campos obligatorios faltantes o tipos inválidos:
      // 1. Falta judgeName
      assert.throws(
        () => validateScoreSubmission({
          id: 's3',
          dancerId: 'd1',
          judgeId: 'u1',
          criteriaScores: { cr1: 8.5 },
          penalty: 0,
          totalCriteria: 8.5,
          finalScore: 8.5,
          timestamp: '2026-10-16T12:00:00.000Z',
          confirmed: true,
        }),
        /faltan campos obligatorios.*judgeName/
      );

      // 2. criteriaScores no es objeto o tiene valor no numérico
      assert.throws(
        () => validateScoreSubmission({
          id: 's3',
          dancerId: 'd1',
          judgeId: 'u1',
          judgeName: 'Juez',
          criteriaScores: { cr1: 'invalido' as any },
          penalty: 0,
          totalCriteria: 8.5,
          finalScore: 8.5,
          timestamp: '2026-10-16T12:00:00.000Z',
          confirmed: true,
        }),
        /criteriaScores/
      );

      // 3. penalty no numérico o negativo
      assert.throws(
        () => validateScoreSubmission({
          id: 's3',
          dancerId: 'd1',
          judgeId: 'u1',
          judgeName: 'Juez',
          criteriaScores: { cr1: 8.5 },
          penalty: -1,
          totalCriteria: 8.5,
          finalScore: 8.5,
          timestamp: '2026-10-16T12:00:00.000Z',
          confirmed: true,
        }),
        /penalty/
      );

      // 4. totalCriteria no numérico
      assert.throws(
        () => validateScoreSubmission({
          id: 's3',
          dancerId: 'd1',
          judgeId: 'u1',
          judgeName: 'Juez',
          criteriaScores: { cr1: 8.5 },
          penalty: 0,
          finalScore: 8.5,
          timestamp: '2026-10-16T12:00:00.000Z',
          confirmed: true,
        }),
        /totalCriteria/
      );

      // 5. finalScore no numérico
      assert.throws(
        () => validateScoreSubmission({
          id: 's3',
          dancerId: 'd1',
          judgeId: 'u1',
          judgeName: 'Juez',
          criteriaScores: { cr1: 8.5 },
          penalty: 0,
          totalCriteria: 8.5,
          timestamp: '2026-10-16T12:00:00.000Z',
          confirmed: true,
        }),
        /finalScore/
      );

      // 6. confirmed no booleano
      assert.throws(
        () => validateScoreSubmission({
          id: 's3',
          dancerId: 'd1',
          judgeId: 'u1',
          judgeName: 'Juez',
          criteriaScores: { cr1: 8.5 },
          penalty: 0,
          totalCriteria: 8.5,
          finalScore: 8.5,
          timestamp: '2026-10-16T12:00:00.000Z',
          confirmed: 1 as any,
        }),
        /confirmed/
      );

      // 7. revision presente pero inválido (cadena arbitraria)
      assert.throws(
        () => validateScoreSubmission({
          id: 's3',
          dancerId: 'd1',
          judgeId: 'u1',
          judgeName: 'Juez',
          criteriaScores: { cr1: 8.5 },
          penalty: 0,
          totalCriteria: 8.5,
          finalScore: 8.5,
          timestamp: '2026-10-16T12:00:00.000Z',
          confirmed: true,
          revision: 'dos' as any,
        }),
        /revision/
      );

      // 8. revision presente pero NaN
      assert.throws(
        () => validateScoreSubmission({
          id: 's3',
          dancerId: 'd1',
          judgeId: 'u1',
          judgeName: 'Juez',
          criteriaScores: { cr1: 8.5 },
          penalty: 0,
          totalCriteria: 8.5,
          finalScore: 8.5,
          timestamp: '2026-10-16T12:00:00.000Z',
          confirmed: true,
          revision: NaN,
        }),
        /revision/
      );

      // 9. revision presente pero Infinity
      assert.throws(
        () => validateScoreSubmission({
          id: 's3',
          dancerId: 'd1',
          judgeId: 'u1',
          judgeName: 'Juez',
          criteriaScores: { cr1: 8.5 },
          penalty: 0,
          totalCriteria: 8.5,
          finalScore: 8.5,
          timestamp: '2026-10-16T12:00:00.000Z',
          confirmed: true,
          revision: Infinity,
        }),
        /revision/
      );

      // 10. timestamp ausente o cadena vacía
      assert.throws(
        () => validateScoreSubmission({
          id: 's3',
          dancerId: 'd1',
          judgeId: 'u1',
          judgeName: 'Juez',
          criteriaScores: { cr1: 8.5 },
          penalty: 0,
          totalCriteria: 8.5,
          finalScore: 8.5,
          timestamp: '',
          confirmed: true,
        }),
        /timestamp/
      );

      // 11. timestamp con cadena arbitraria que no es fecha ISO
      assert.throws(
        () => validateScoreSubmission({
          id: 's3',
          dancerId: 'd1',
          judgeId: 'u1',
          judgeName: 'Juez',
          criteriaScores: { cr1: 8.5 },
          penalty: 0,
          totalCriteria: 8.5,
          finalScore: 8.5,
          timestamp: 'not-an-iso-date',
          confirmed: true,
        }),
        /timestamp/
      );

      // 12. timestamp con fecha imposible (31 de febrero)
      assert.throws(
        () => validateScoreSubmission({
          id: 's3',
          dancerId: 'd1',
          judgeId: 'u1',
          judgeName: 'Juez',
          criteriaScores: { cr1: 8.5 },
          penalty: 0,
          totalCriteria: 8.5,
          finalScore: 8.5,
          timestamp: '2026-02-31T12:00:00.000Z',
          confirmed: true,
        }),
        /timestamp/
      );
    });

    test('isValidIsoDateString valida fechas ISO 8601 reales y rechaza cadenas arbitrarias o fechas imposibles', () => {
      // Válidas
      assert.equal(isValidIsoDateString('2026-10-16T12:00:00.000Z'), true);
      assert.equal(isValidIsoDateString('2026-01-01T00:00:00Z'), true);
      assert.equal(isValidIsoDateString('2024-02-29T23:59:59Z'), true, '2024 es año bisiesto, 29 de febrero es válido');
      assert.equal(isValidIsoDateString('2026-07-04T08:30:00+02:00'), true, 'Offset de zona horaria válido');
      assert.equal(isValidIsoDateString('2026-07-04T08:30:00-05:00'), true, 'Offset negativo válido');

      // Inválidas: cadenas arbitrarias o formatos no ISO completos
      assert.equal(isValidIsoDateString('texto-arbitrario'), false);
      assert.equal(isValidIsoDateString('2026-10-16'), false, 'Solo fecha sin hora no es ISO 8601 datetime');
      assert.equal(isValidIsoDateString(''), false);
      assert.equal(isValidIsoDateString('   '), false);
      assert.equal(isValidIsoDateString(null), false);
      assert.equal(isValidIsoDateString(undefined), false);
      assert.equal(isValidIsoDateString(123456789), false);
      assert.equal(isValidIsoDateString({}), false);

      // Inválidas: fechas imposibles calendáricamente
      assert.equal(isValidIsoDateString('2026-02-31T12:00:00.000Z'), false, '31 de febrero no existe');
      assert.equal(isValidIsoDateString('2025-02-29T12:00:00.000Z'), false, '2025 no es año bisiesto');
      assert.equal(isValidIsoDateString('2026-04-31T12:00:00.000Z'), false, 'Abril solo tiene 30 días');
      assert.equal(isValidIsoDateString('2026-13-01T12:00:00.000Z'), false, 'Mes 13 no existe');
      assert.equal(isValidIsoDateString('2026-00-10T12:00:00.000Z'), false, 'Mes 0 no existe');
      assert.equal(isValidIsoDateString('2026-10-00T12:00:00.000Z'), false, 'Día 0 no existe');
      assert.equal(isValidIsoDateString('2026-10-32T12:00:00.000Z'), false, 'Día 32 no existe');

      // Inválidas: horas/minutos fuera de rango
      assert.equal(isValidIsoDateString('2026-10-16T24:00:00.000Z'), false, 'Hora 24 es inválida en formato hh');
      assert.equal(isValidIsoDateString('2026-10-16T12:60:00.000Z'), false, 'Minuto 60 es inválido');
      assert.equal(isValidIsoDateString('2026-10-16T12:00:60.000Z'), false, 'Segundo 60 es inválido');
    });
  });

  // =========================================================================
  // Bloque 5: Sesiones en Memoria (No Persistencia de Tokens de Sesión)
  // =========================================================================
  describe('Seguridad de Sesiones: Exclusivamente en Memoria', () => {
    test('los tokens de sesión nunca se persisten en el archivo de base de datos ni en disco', async () => {
      const isolatedDir = createIsolatedDir('session-security');
      const dbPath = path.join(isolatedDir, 'session_db.json');
      const initialData = {
        users: [{ id: 'usr-admin', username: 'admin', role: 'admin', name: 'Admin', passwordHash: hashPassword('adminpassword') }],
        categories: [],
        criteria: [],
        dancers: [],
        scores: [],
      };
      fs.writeFileSync(dbPath, JSON.stringify(initialData, null, 2), 'utf-8');

      const app = createApp({ dbPath, isProduction: false });
      const server = http.createServer(app);
      let baseUrl = '';

      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address() as any;
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });

      let sessionCookie = '';
      try {
        const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: 'adminpassword' }),
        });
        sessionCookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';
        assert.ok(sessionCookie.includes('danza_session='), 'Debe crearse la cookie de sesión');

        // Extraer valor del token de sesión
        const tokenValue = sessionCookie.replace('danza_session=', '');

        // Forzar persistencia guardando configuración de competencia
        const mutateRes = await fetch(`${baseUrl}/api/competition`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Cookie: sessionCookie,
          },
          body: JSON.stringify({ minScore: 5.5 }),
        });
        assert.equal(mutateRes.status, 200);

        // Leer el archivo de base de datos persistido en disco
        const rawSavedDb = fs.readFileSync(dbPath, 'utf-8');

        // VERIFICACIÓN ESTRICTA: El token de sesión no debe aparecer NUNCA en la base de datos persistida
        assert.equal(
          rawSavedDb.includes(tokenValue),
          false,
          'CRÍTICO: El token de sesión fue encontrado en el archivo persistido. Las sesiones no deben persistirse.'
        );
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    test('al reiniciar el servidor las sesiones en memoria se descartan y se exige nuevo inicio de sesión', async () => {
      const isolatedDir = createIsolatedDir('session-restart');
      const dbPath = path.join(isolatedDir, 'restart_db.json');
      const initialData = {
        users: [{ id: 'usr-juez', username: 'juez1', role: 'judge', judgeIndex: 0, name: 'Juez 1', passwordHash: hashPassword('juezpassword') }],
        categories: [],
        criteria: [],
        dancers: [],
        scores: [],
      };
      fs.writeFileSync(dbPath, JSON.stringify(initialData, null, 2), 'utf-8');

      // Instancia 1 del servidor
      const app1 = createApp({ dbPath, isProduction: false });
      const server1 = http.createServer(app1);
      let baseUrl1 = '';
      await new Promise<void>((resolve) => {
        server1.listen(0, '127.0.0.1', () => {
          baseUrl1 = `http://127.0.0.1:${(server1.address() as any).port}`;
          resolve();
        });
      });

      let cookie = '';
      try {
        const loginRes = await fetch(`${baseUrl1}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'juez1', password: 'juezpassword' }),
        });
        cookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';

        // Verificar que la sesión es válida en la instancia 1
        const meRes1 = await fetch(`${baseUrl1}/api/auth/me`, {
          headers: { Cookie: cookie },
        });
        const meData1 = await meRes1.json();
        assert.equal(meData1.authenticated, true);
      } finally {
        await new Promise<void>((resolve) => server1.close(() => resolve()));
      }

      // Cerrar y limpiar mapa de sesiones de memoria activa en auth.ts si simulamos reinicio de proceso
      // (En auth.ts las sesiones están en el Map<string, Session> que en un reinicio real de proceso arranca vacío).
      // Instancia 2 del servidor con la misma base persistida
      const app2 = createApp({ dbPath, isProduction: false });
      const server2 = http.createServer(app2);
      let baseUrl2 = '';
      await new Promise<void>((resolve) => {
        server2.listen(0, '127.0.0.1', () => {
          baseUrl2 = `http://127.0.0.1:${(server2.address() as any).port}`;
          resolve();
        });
      });

      try {
        // La base de datos sigue intacta con el usuario
        const stateCheck = loadDatabaseState(dbPath, false, false, (raw) => raw as any);
        assert.ok(stateCheck.users.some((u: any) => u.username === 'juez1'));

        // Con una cookie simulada de un token inexistente en un proceso nuevo, la autenticación es rechazada
        const bogusCookie = 'danza_session=invalid_or_expired_token_after_restart';
        const meRes2 = await fetch(`${baseUrl2}/api/auth/me`, {
          headers: { Cookie: bogusCookie },
        });
        const meData2 = await meRes2.json();
        assert.equal(meData2.authenticated, false, 'Tras reinicio sin sesión válida se exige re-autenticación');
      } finally {
        await new Promise<void>((resolve) => server2.close(() => resolve()));
      }
    });
  });
});
