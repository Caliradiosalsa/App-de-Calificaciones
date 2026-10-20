import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp, ServerDatabaseState } from '../server.ts';
import { INITIAL_CATEGORIES, INITIAL_CRITERIA, INITIAL_DANCERS } from '../src/types/scoring.ts';
import { hashPassword } from '../src/server/auth.ts';

/**
 * Regresión del defecto corregido el 2026-10-16.
 *
 * `GET /api/state` sirve usuarios saneados, SIN `passwordHash` (por diseño, para no
 * exponer hashes). Antes de la corrección, `POST /api/admin/restore` alimentado con la
 * salida de ese endpoint reemplazaba el estado completo y dejaba todas las cuentas con
 * hash vacío. `verifyPassword` fallaba siempre y el sistema quedaba inaccesible para
 * todos, incluido quien ejecutó la restauración.
 *
 * Este archivo es deliberadamente AISLADO: base propia, servidor propio y sin
 * reinicios previos. Una prueba que depende del estado que dejaron otras no puede
 * afirmar nada sobre un defecto de credenciales.
 *
 * Se usan contraseñas explícitas que NO coinciden con las de demostración, para que el
 * camino de semilla no pueda interferir con lo que se está midiendo.
 */

const ACCOUNTS = [
  { id: 'aud-admin', username: 'auditor.admin', name: 'Control', role: 'admin' as const, pass: 'ClaveAuditor1' },
  { id: 'aud-super', username: 'auditor.super', name: 'Super', role: 'superadmin' as const, pass: 'ClaveSuper1' },
  { id: 'aud-juez', username: 'auditor.juez', name: 'Juez', role: 'judge' as const, pass: 'ClaveJuez1' },
];

function freshState(): ServerDatabaseState {
  return {
    competition: { minScore: 5.0, maxScore: 10.0 },
    users: ACCOUNTS.map((a) => ({
      id: a.id,
      username: a.username,
      name: a.name,
      role: a.role,
      judgeIndex: a.role === 'judge' ? 1 : undefined,
      passwordHash: hashPassword(a.pass),
    })),
    categories: INITIAL_CATEGORIES.map((c) => ({
      ...c,
      modalities: c.modalities.map((m) =>
        m.id === 'mod-urb-1'
          ? { ...m, assignedJudgeIds: ['aud-juez'], roundType: 'final' as const }
          : m
      ),
    })),
    criteria: INITIAL_CRITERIA,
    dancers: INITIAL_DANCERS,
    scores: [],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    auditLog: [],
    version: 1,
  } as ServerDatabaseState;
}

describe('Regresión: restaurar no destruye las credenciales', () => {
  let server: http.Server;
  let dbPath: string;
  let baseUrl: string;

  const loginStatus = async (username: string, password: string) =>
    (
      await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })
    ).status;

  before(async () => {
    dbPath = path.join(os.tmpdir(), `test_restore_creds_${Date.now()}.json`);
    fs.writeFileSync(dbPath, JSON.stringify(freshState(), null, 2), 'utf-8');
    const app = createApp({ dbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  });

  after(async () => {
    if (server) {
      // `server.close()` por sí solo espera indefinidamente a las conexiones keep-alive
      // que fetch (undici) mantiene abiertas. Se destruyen primero y no se espera el
      // callback, o el proceso queda colgado al terminar la suite.
      (server as any).closeAllConnections?.();
      (server as any).closeIdleConnections?.();
      server.unref?.();
      server.close();
    }
    if (fs.existsSync(dbPath)) {
      try { fs.unlinkSync(dbPath); } catch {}
    }
    // Margen para que el agente de undici suelte sus sockets antes de salir.
    await new Promise((r) => setTimeout(r, 50));
  });

  it('Precondición: todas las cuentas entran antes de restaurar', async () => {
    for (const a of ACCOUNTS) {
      assert.equal(await loginStatus(a.username, a.pass), 200, `${a.username} debe entrar`);
    }
  });

  it('Precondición: /api/state no expone los hashes', async () => {
    const cookie = (
      await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: ACCOUNTS[1].username, password: ACCOUNTS[1].pass }),
      })
    ).headers.get('set-cookie')!.split(';')[0];

    const state = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookie } })).json();
    assert.ok(
      state.users.every((u: any) => !('passwordHash' in u)),
      'El estado público jamás debe incluir passwordHash'
    );
  });

  it('Restaurar con la salida de /api/state conserva las tres credenciales', async () => {
    const cookie = (
      await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: ACCOUNTS[1].username, password: ACCOUNTS[1].pass }),
      })
    ).headers.get('set-cookie')!.split(';')[0];

    const state = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookie } })).json();

    const restore = await fetch(`${baseUrl}/api/admin/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(state),
    });
    assert.equal(restore.status, 200, 'La restauración debe aceptarse');

    for (const a of ACCOUNTS) {
      assert.equal(
        await loginStatus(a.username, a.pass),
        200,
        `${a.username} debe conservar su credencial tras restaurar`
      );
    }
  });

  it('Tres restauraciones seguidas tampoco agotan las credenciales', async () => {
    let cookie = (
      await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: ACCOUNTS[1].username, password: ACCOUNTS[1].pass }),
      })
    ).headers.get('set-cookie')!.split(';')[0];

    for (let i = 0; i < 3; i++) {
      const state = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookie } })).json();
      const r = await fetch(`${baseUrl}/api/admin/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(state),
      });
      assert.equal(r.status, 200, `restauración ${i + 1} debe aceptarse`);
      for (const a of ACCOUNTS) {
        assert.equal(await loginStatus(a.username, a.pass), 200, `${a.username} tras restore ${i + 1}`);
      }
      cookie = (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: ACCOUNTS[1].username, password: ACCOUNTS[1].pass }),
        })
      ).headers.get('set-cookie')!.split(';')[0];
    }
  });

  it('Las credenciales también sobreviven a reiniciar el servidor', async () => {
    (server as any).closeAllConnections?.();
    server.unref?.();
    server.close();

    const app = createApp({ dbPath, skipDemoSeed: true });
    server = http.createServer(app as any);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;

    for (const a of ACCOUNTS) {
      assert.equal(await loginStatus(a.username, a.pass), 200, `${a.username} tras reiniciar`);
    }
  });
});