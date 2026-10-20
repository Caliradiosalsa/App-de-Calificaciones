import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type http from 'node:http';
import { startServer, apiErrorHandler } from '../server.ts';

/**
 * P0-2: `npm start` es el arranque de PRODUCCIÓN.
 *
 * Estas pruebas no dependen de que exista un `dist/` real: usan un directorio temporal
 * como build y un puerto efímero, para verificar el contrato sin tocar `server_db.json`
 * ni el puerto 3000.
 */
describe('P0-2: arranque de producción', () => {
  let tempDist: string;
  let tempDb: string;
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    tempDist = fs.mkdtempSync(path.join(os.tmpdir(), 'danzajuez-dist-'));
    fs.writeFileSync(
      path.join(tempDist, 'index.html'),
      '<!doctype html><html><body>PRODUCTION BUILD</body></html>',
      'utf-8'
    );
    // Un source map en el build no puede servirse nunca.
    fs.writeFileSync(path.join(tempDist, 'assets.js.map'), '{"version":3}', 'utf-8');

    tempDb = path.join(tempDist, 'db.json');
    fs.writeFileSync(tempDb, JSON.stringify({ version: 1 }), 'utf-8');

    server = await startServer({
      isProduction: true,
      dbPath: tempDb,
      skipDemoSeed: true,
      distPath: tempDist,
      port: 0,
    });
    const address = server.address() as any;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(() => {
    (server as any)?.closeAllConnections?.();
    (server as any)?.unref?.();
    server?.close();
    try {
      fs.rmSync(tempDist, { recursive: true, force: true });
    } catch {}
  });

  it('npm start declara NODE_ENV=production y no comparte guion con dev', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf-8'));
    assert.match(pkg.scripts.start, /NODE_ENV=production/);
    assert.notEqual(pkg.scripts.start, pkg.scripts.dev);
    assert.ok(pkg.dependencies.tsx, 'tsx debe ser dependencia de ejecución, no de desarrollo');
  });

  it('sin dist/ el arranque de producción falla de forma explícita', async () => {
    await assert.rejects(
      () =>
        startServer({
          isProduction: true,
          dbPath: tempDb,
          skipDemoSeed: true,
          distPath: path.join(tempDist, 'no-existe'),
          port: 0,
        }),
      /no se encontró la compilación de producción/i
    );
  });

  it('sirve el build y no expone el servidor de desarrollo', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /PRODUCTION BUILD/);

    // Vite no está montado: no existe el cliente de HMR; el fallback SPA devuelve el
    // index del build, nunca el módulo del servidor de desarrollo.
    const hmr = await fetch(`${baseUrl}/@vite/client`);
    assert.match(String(hmr.headers.get('content-type')), /text\/html/);
    assert.match(await hmr.text(), /PRODUCTION BUILD/);
  });

  it('no expone código del servidor, package.json ni la base de datos', async () => {
    for (const target of ['/server.ts', '/src/server/auth.ts', '/package.json', '/server_db.json']) {
      const res = await fetch(`${baseUrl}${target}`);
      assert.equal(res.status, 404, `${target} no debe servirse`);
      assert.match(
        String(res.headers.get('content-type')),
        /application\/json/,
        `${target} debe responder JSON, no HTML`
      );
    }
  });

  it('no sirve source maps', async () => {
    const res = await fetch(`${baseUrl}/assets.js.map`);
    assert.equal(res.status, 404);
  });

  it('las credenciales de demostración no funcionan en producción', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    assert.equal(res.status, 401);
  });

  it('un JSON malformado responde JSON 400', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"username": "admin", ',
    });
    assert.equal(res.status, 400);
    assert.match(String(res.headers.get('content-type')), /application\/json/);
    const body = await res.json();
    assert.equal(body.code, 'invalid_json');
    assert.ok(!JSON.stringify(body).includes('at '), 'no debe filtrar el stack');
  });

  it('una ruta de API inexistente responde JSON 404, no index.html', async () => {
    const res = await fetch(`${baseUrl}/api/no-existe`);
    assert.equal(res.status, 404);
    assert.match(String(res.headers.get('content-type')), /application\/json/);
  });

  it('un error inesperado responde JSON 500 sin stack', async () => {
    const app = express();
    app.get('/boom', () => {
      throw new Error('secreto-interno-no-debe-salir');
    });
    app.use(apiErrorHandler);

    const probe = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => probe.once('listening', () => resolve()));
    const port = (probe.address() as any).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/boom`);
      assert.equal(res.status, 500);
      const body = await res.json();
      assert.equal(body.code, 'internal_error');
      const serialized = JSON.stringify(body);
      assert.ok(!serialized.includes('secreto-interno-no-debe-salir'));
      assert.ok(!serialized.includes('at '));
    } finally {
      probe.close();
    }
  });

  it('en producción la cookie de sesión lleva Secure y HttpOnly', async () => {
    const dbPath = path.join(tempDist, 'bootstrap_db.json');
    fs.writeFileSync(dbPath, JSON.stringify({ version: 1 }), 'utf-8');

    const bootstrapServer = await startServer({
      isProduction: true,
      dbPath,
      skipDemoSeed: true,
      distPath: tempDist,
      port: 0,
      bootstrapSecret: 'secreto-de-prueba-bootstrap-123',
    });
    const address = bootstrapServer.address() as any;
    const url = `http://127.0.0.1:${address.port}`;
    try {
      const bootstrap = await fetch(`${url}/api/auth/bootstrap-superadmin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bootstrap-Secret': 'secreto-de-prueba-bootstrap-123',
        },
        body: JSON.stringify({
          username: 'supervisor',
          name: 'Supervisor',
          password: 'ClaveSegura-2026!',
        }),
      });
      assert.equal(bootstrap.status, 200, JSON.stringify(await bootstrap.clone().json().catch(() => null)));

      const login = await fetch(`${url}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'supervisor', password: 'ClaveSegura-2026!' }),
      });
      assert.equal(login.status, 200);
      const cookie = String(login.headers.get('set-cookie'));
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /Secure/, 'sin Secure la cookie viajaría por HTTP en producción');
      assert.match(cookie, /SameSite=Lax/);
    } finally {
      (bootstrapServer as any).closeAllConnections?.();
      await new Promise<void>((resolve) => bootstrapServer.close(() => resolve()));
    }
  });

  it('mantiene las cabeceras de seguridad en producción', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.ok(res.headers.get('strict-transport-security'));
    assert.match(String(res.headers.get('content-security-policy')), /default-src 'self'/);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
  });
});
