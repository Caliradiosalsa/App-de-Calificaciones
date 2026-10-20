import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.ts';
import { computeFileHash } from '../src/server/persistence.ts';

describe('Compatibilidad de Servidor JSON en Node.js (arranque, salud, estado, login y escritura temporal)', () => {
  let server: http.Server;
  let baseUrl: string;
  let testTempDir: string;
  let tempJsonDb: string;

  before(async () => {
    testTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danza-node20-test-'));
    tempJsonDb = path.join(testTempDir, 'temp_server_db.json');

    const app = createApp({
      dbPath: tempJsonDb,
      isProduction: false,
      skipDemoSeed: false,
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as any;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      fs.rmSync(testTempDir, { recursive: true, force: true });
    } catch {}
  });

  test('1. Arranque y salud: GET /api/health responde 200 OK sin cargar SQLite', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');

    // Verificar que en Node.js 20 ningún módulo de sqlite fue cargado
    const loadedSqlite = ((process as any).moduleLoadList || []).filter((m: string) => m.includes('sqlite'));
    assert.equal(loadedSqlite.length, 0, 'No debe existir ningún módulo de sqlite cargado en el proceso');
  });

  test('2. Sesión inicial anónima: GET /api/auth/me responde authenticated: false', async () => {
    const res = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.authenticated, false);
  });

  test('3. Autenticación: POST /api/auth/login inicia sesión y genera cookie danza_session', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'juez1', password: 'juez1' }),
    });
    assert.equal(res.status, 200);
    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie, 'Debe establecer encabezado Set-Cookie');
    assert.ok(setCookie.includes('danza_session='), 'Debe contener cookie danza_session');
    assert.ok(setCookie.includes('HttpOnly'), 'La cookie de sesión debe ser HttpOnly');
  });

  test('4. Estado público: GET /api/state responde con estado saneado para juez', async () => {
    // Login
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'juez1', password: 'juez1' }),
    });
    const cookieHeader = loginRes.headers.get('set-cookie')?.split(';')[0] || '';

    // Consultar estado
    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.ok(Array.isArray(state.categories), 'Debe incluir categorías');
    assert.ok(Array.isArray(state.dancers), 'Debe incluir participantes');
    assert.ok(Array.isArray(state.users), 'Debe incluir usuarios');

    // No debe exponer hashes ni auditoría
    for (const u of state.users) {
      assert.equal((u as any).passwordHash, undefined, 'No debe filtrar passwordHash');
    }
    assert.equal((state as any).auditLog, undefined, 'No debe filtrar auditLog a juez');
  });

  test('5. Escritura atómica JSON: POST /api/scores persiste calificación en archivo JSON temporal', async () => {
    // 1. Asignar juez1 al panel de la modalidad usando sesión de admin
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    const adminCookie = adminLoginRes.headers.get('set-cookie')?.split(';')[0] || '';

    const stateAdminRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: adminCookie } });
    const stateAdmin = await stateAdminRes.json();
    const dancer = stateAdmin.dancers[0];
    assert.ok(dancer, 'Debe existir un bailarín para calificar');

    const updatedCategories = stateAdmin.categories.map((c: any) => ({
      ...c,
      modalities: c.modalities.map((m: any) =>
        m.id === dancer.modalityId ? { ...m, assignedJudgeIds: ['usr-juez-1'] } : m
      ),
    }));

    const putCatRes = await fetch(`${baseUrl}/api/categories`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ categories: updatedCategories }),
    });
    assert.equal(putCatRes.status, 200);

    // 2. Login como juez1
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'juez1', password: 'juez1' }),
    });
    const cookieHeader = loginRes.headers.get('set-cookie')?.split(';')[0] || '';

    // Enviar calificación
    const criteriaScores: Record<string, number> = {};
    for (const crit of stateAdmin.criteria) {
      criteriaScores[crit.id] = 8.5;
    }

    const initialHash = fs.existsSync(tempJsonDb) ? computeFileHash(tempJsonDb) : null;

    const scoreRes = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        'X-Idempotency-Key': `idem-node20-test-${Date.now()}`,
      },
      body: JSON.stringify({
        submission: {
          dancerId: dancer.id,
          criteriaScores,
          penalty: 0,
        },
      }),
    });

    assert.equal(scoreRes.status, 200);
    const scoreBody = await scoreRes.json();
    assert.ok(scoreBody.score, 'Debe devolver el registro de la nota');
    assert.equal(scoreBody.score.dancerId, dancer.id);

    // Verificar que el archivo JSON en disco fue escrito y contiene la nota
    assert.ok(fs.existsSync(tempJsonDb), 'El archivo temp_server_db.json debe existir en disco');
    const diskContent = fs.readFileSync(tempJsonDb, 'utf-8');
    const parsedDisk = JSON.parse(diskContent);
    const foundScore = parsedDisk.scores.find((s: any) => s.dancerId === dancer.id);
    assert.ok(foundScore, 'La calificación debe estar guardada en el archivo JSON en disco');
    assert.equal(foundScore.finalScore, 8.5);

    // Hash debió cambiar
    const newHash = computeFileHash(tempJsonDb);
    assert.notEqual(newHash, initialHash, 'El archivo en disco fue modificado y actualizado');
  });
});
