/**
 * STEP 3G — WS-B: integridad de la ruta JSON (ADR-3G-014a/b/c, AC-3G-21)
 *
 * Contrato: §9.4.8 y AC-3G-21.
 *
 * Demuestra que la ruta JSON (fuente de verdad) falla CERRADO:
 *  - una clave de estado desconocida impide cargar y NO reescribe el archivo;
 *  - un schemaVersion no soportado impide cargar;
 *  - una escritura atómica fallida revierte el estado en memoria al último
 *    estado confirmado (no se presenta como durable algo que no llegó al disco);
 *  - `/api/admin/restore` rechaza un respaldo con esquema/clave inválidos sin mutar.
 *
 * Todo ocurre en directorios temporales. `server_db.json` no se toca.
 */

import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { createApp } from '../server.ts';
import { JsonStateStore } from '../src/server/stateStore.ts';
import { hashPassword } from '../src/server/auth.ts';
import { INITIAL_CRITERIA } from '../src/types/scoring.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

function md5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

function baseState(): any {
  return {
    schemaVersion: 3,
    version: 1,
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-super', username: 'super3gj', name: 'Super', role: 'superadmin', passwordHash: hashPassword('SuperFuerte1x') },
    ],
    categories: [],
    criteria: INITIAL_CRITERIA,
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

describe('STEP 3G — AC-21: integridad de la ruta JSON', () => {
  let dir = '';
  let officialBefore = '';

  before(() => {
    officialBefore = md5(OFFICIAL_DB_PATH);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'step3g-json-route-'));
  });

  after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
    assert.equal(md5(OFFICIAL_DB_PATH), officialBefore, 'server_db.json intacto');
    assert.equal(officialBefore, EXPECTED_OFFICIAL_MD5, 'MD5 oficial esperado');
  });

  it('J-01: una clave desconocida impide cargar y no reescribe el archivo', () => {
    const dbPath = path.join(dir, 'unknown.json');
    const state = { ...baseState(), claveNoSoportada: { a: 1 } };
    fs.writeFileSync(dbPath, JSON.stringify(state, null, 2), 'utf-8');
    const before = crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex');

    assert.throws(
      () => createApp({ dbPath, isProduction: false }),
      (err: any) => {
        assert.equal(err?.code, 'unsupported_state_key');
        return true;
      }
    );

    const after = crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex');
    assert.equal(after, before, 'el archivo no debe reescribirse');
  });

  it('J-02: un schemaVersion no soportado impide cargar', () => {
    const dbPath = path.join(dir, 'schema.json');
    fs.writeFileSync(dbPath, JSON.stringify({ ...baseState(), schemaVersion: 99 }, null, 2), 'utf-8');

    assert.throws(
      () => createApp({ dbPath, isProduction: false }),
      (err: any) => {
        assert.equal(err?.code, 'unsupported_schema_version');
        return true;
      }
    );
  });

  it('J-03: una escritura fallida revierte el estado en memoria', () => {
    // El "archivo" es un path cuyo padre es un ARCHIVO, no un directorio: la escritura
    // atómica falla de forma determinista (ENOTDIR) en cualquier SO/POSIX.
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'no soy un directorio', 'utf-8');
    const dbPath = path.join(blocker, 'db.json');

    const store = new JsonStateStore({ filePath: dbPath, inMemory: false, migrator: (s: any) => s });
    const committed = JSON.parse(JSON.stringify(store.getState()));

    // Mutación en memoria compartida, sin pasar por persist().
    const live: any = store.getState();
    live.version = (live.version || 0) + 500;

    assert.throws(() => store.persist());

    const reverted: any = store.getState();
    assert.equal(reverted.version, committed.version, 'debe revertir al último estado confirmado');
  });

  it('J-04: /api/admin/restore rechaza un respaldo con esquema inválido sin mutar', async () => {
    const dbPath = path.join(dir, 'restore.json');
    fs.writeFileSync(dbPath, JSON.stringify(baseState(), null, 2), 'utf-8');
    const app = createApp({ dbPath, isProduction: false });
    const server = http.createServer(app as any);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
    try {
      const login = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'super3gj', password: 'SuperFuerte1x' }),
      });
      assert.equal(login.status, 200);
      const cookie = login.headers.get('set-cookie')?.split(';')[0] || '';

      const before = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookie } })).json();

      const res = await fetch(`${baseUrl}/api/admin/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ ...baseState(), schemaVersion: 99 }),
      });
      assert.equal(res.status, 400, JSON.stringify(await res.clone().json().catch(() => null)));
      const body = await res.json();
      assert.equal(body.code, 'unsupported_schema_version');

      const after = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookie } })).json();
      assert.deepEqual(after.categories, before.categories, 'el estado no debe mutar');
      assert.equal(after.version, before.version, 'la versión no debe cambiar');
    } finally {
      (server as any).closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
