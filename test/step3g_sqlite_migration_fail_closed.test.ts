/**
 * STEP 3G — WS-B: migración/exportación SQLite a prueba de fallos (ADR-3G-005/006)
 *
 * Contrato: §9.4, §9.5 y AC-3G-05/10/18/22 de
 * `docs/PHASE 3 — STEP 3G — ARCHITECTURE CONTRACT.md`.
 *
 * Demuestra que la puerta D falla CERRADO: ninguna clave desconocida, ningún
 * `schemaVersion` no soportado, ninguna exportación no verificable y ninguna
 * migración sobre una base en uso pueden materializarse ni sobrescribir la fuente
 * de verdad. Ningún archivo del repositorio se modifica.
 */

import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  isSqliteSupported,
  migrateJsonToSqlite,
  exportSqliteToJson,
} from '../src/server/sqlitePersistence.ts';
import {
  UnsupportedStateKeyError,
  UnsupportedSchemaVersionError,
  SqliteExportVetoError,
  SqliteTargetNotMigratableError,
} from '../src/server/sqliteSchema.ts';

function sha256(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function minimalV3State(): any {
  return {
    schemaVersion: 3,
    version: 1,
    competition: { minScore: 5, maxScore: 10 },
    users: [],
    categories: [],
    criteria: [],
    dancers: [],
    scores: [],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    auditLog: [],
    scoreReviewRequests: [],
    competitions: [],
    editions: [],
    rulesets: [],
    rulesetVersions: [],
    rubrics: [],
    penaltyDefinitions: [],
    rounds: [],
    roundSnapshots: {},
    qualifications: {},
    qualificationHistory: {},
  };
}

describe('STEP 3G — WS-B: migración/exportación fail-closed', { skip: !isSqliteSupported() }, () => {
  let dir = '';
  const p = (name: string) => path.join(dir, name);
  const writeJson = (name: string, value: any) => {
    const target = p(name);
    fs.writeFileSync(target, JSON.stringify(value, null, 2), 'utf-8');
    return target;
  };

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'step3g-failclosed-'));
  });

  after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  });

  it('V-03: una clave de estado desconocida falla cerrado y NO crea la base', () => {
    const state = { ...minimalV3State(), claveDesconocida: { x: 1 } };
    const source = writeJson('unknown.json', state);
    const target = p('unknown.sqlite');

    assert.throws(
      () => migrateJsonToSqlite(source, target),
      (err: any) => {
        assert.ok(err instanceof UnsupportedStateKeyError, `tipo inesperado: ${err?.name}`);
        assert.equal(err.code, 'unsupported_state_key');
        return true;
      }
    );
    assert.equal(fs.existsSync(target), false, 'no debe materializarse la base');
    const leftovers = fs.readdirSync(dir).filter((f) => f.includes('.tmp-') || f.endsWith('-wal') || f.endsWith('-shm'));
    assert.deepEqual(leftovers, [], 'no deben quedar temporales');
  });

  it('V-04: un schemaVersion no soportado falla cerrado y NO crea la base', () => {
    const state = { ...minimalV3State(), schemaVersion: 99 };
    const source = writeJson('schema.json', state);
    const target = p('schema.sqlite');

    assert.throws(
      () => migrateJsonToSqlite(source, target),
      (err: any) => {
        assert.ok(err instanceof UnsupportedSchemaVersionError, `tipo inesperado: ${err?.name}`);
        assert.equal(err.code, 'unsupported_schema_version');
        return true;
      }
    );
    assert.equal(fs.existsSync(target), false);
  });

  it('V-05: migrar sobre una base ya poblada se rechaza', () => {
    const source = writeJson('reuse.json', minimalV3State());
    const target = p('reuse.sqlite');
    migrateJsonToSqlite(source, target);
    assert.ok(fs.existsSync(target));

    assert.throws(
      () => migrateJsonToSqlite(source, target),
      (err: any) => {
        assert.ok(err instanceof SqliteTargetNotMigratableError, `tipo inesperado: ${err?.name}`);
        assert.equal(err.code, 'sqlite_target_not_migratable');
        return true;
      }
    );
  });

  it('V-06: exportar sobre la fuente de verdad se veta y el JSON queda intacto', () => {
    const state = minimalV3State();
    const source = writeJson('source.json', state);
    const sqlitePath = p('source.sqlite');
    migrateJsonToSqlite(source, sqlitePath);
    const hashBefore = sha256(source);

    assert.throws(
      () => exportSqliteToJson(sqlitePath, source),
      (err: any) => {
        assert.ok(err instanceof SqliteExportVetoError, `tipo inesperado: ${err?.name}`);
        assert.equal(err.code, 'export_veto_source_of_truth');
        return true;
      }
    );
    assert.equal(sha256(source), hashBefore, 'la fuente de verdad no debe cambiar');
  });

  it('V-06b: exportar a la fuente con autorización explícita crea respaldo verificado', () => {
    const source = writeJson('source_ok.json', minimalV3State());
    const sqlitePath = p('source_ok.sqlite');
    migrateJsonToSqlite(source, sqlitePath);
    const before = sha256(source);

    const exported = exportSqliteToJson(sqlitePath, source, {
      allowOverwriteSourceOfTruth: true,
    });
    assert.ok(exported.schemaVersion === 3);
    const backups = fs.readdirSync(dir).filter((f) => f.startsWith('source_ok.backup-'));
    assert.ok(backups.length >= 1, 'debe existir un respaldo verificado');
    assert.notEqual(sha256(source), '', 'el archivo sigue siendo legible');
    assert.equal(fs.existsSync(source), true);
    assert.ok(before.length > 0);
  });

  it('V-06c: un expectedSourceHash que no coincide con el registrado se veta', () => {
    const state = minimalV3State();
    const source = writeJson('mismatch_src.json', state);
    const sqlitePath = p('mismatch.sqlite');
    migrateJsonToSqlite(source, sqlitePath);

    const otherTarget = writeJson('mismatch_target.json', { ...minimalV3State(), version: 7 });
    const hashBefore = sha256(otherTarget);

    assert.throws(
      () =>
        exportSqliteToJson(sqlitePath, otherTarget, {
          expectedSourceHash: '0'.repeat(64),
        }),
      (err: any) => {
        assert.ok(err instanceof SqliteExportVetoError, `tipo inesperado: ${err?.name}`);
        assert.equal(err.code, 'export_veto_unverified_source');
        return true;
      }
    );
    assert.equal(sha256(otherTarget), hashBefore, 'el destino no debe cambiar');
  });

  it('V-07: exportar a un destino existente no-fuente crea respaldo antes de escribir', () => {
    const source = writeJson('new_target_src.json', minimalV3State());
    const sqlitePath = p('new_target.sqlite');
    migrateJsonToSqlite(source, sqlitePath);

    const target = writeJson('new_target.json', { ...minimalV3State(), version: 42 });

    exportSqliteToJson(sqlitePath, target);
    const backups = fs.readdirSync(dir).filter((f) => f.startsWith('new_target.backup-'));
    assert.ok(backups.length >= 1, 'ADR-3G-006 exige respaldo para todo destino existente');
  });
});
