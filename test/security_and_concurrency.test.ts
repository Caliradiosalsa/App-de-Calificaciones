import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import { INITIAL_CRITERIA } from '../src/types/scoring.ts';
import { hashPassword } from '../src/server/auth.ts';

/**
 * P0-3: el servidor exige el conjunto EXACTO de criterios activos de la rúbrica.
 * Estas pruebas fijan notas y promedios, no la forma de la rúbrica: se completan los
 * criterios que falten con la media de los enviados para no alterar el promedio.
 */
const withFullRubric = (partial: Record<string, number>): Record<string, number> => {
  const values = Object.values(partial);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const fill = Math.round(mean * 100) / 100;
  const result: Record<string, number> = {};
  for (const criterion of INITIAL_CRITERIA) {
    const alias = criterion.id.replace(/^crit-(\d+)$/, 'crit$1');
    result[criterion.id] = partial[criterion.id] ?? partial[alias] ?? fill;
  }
  return result;
};


function getFileHash(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('Pruebas de Seguridad, Sesiones por Cookie, Aislamiento y Concurrencia', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDbPath: string;
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;

  before(async () => {
    // 1. Registrar hash inicial de server_db.json para verificar aislamiento estricto
    initialOfficialDbHash = getFileHash(officialDbPath);

    // 2. Crear base de datos temporal independiente en os.tmpdir()
    tempDbPath = path.join(
      os.tmpdir(),
      `danza_test_db_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
    );

    // 3. Iniciar app aislada en puerto efímero
    const app = createApp({
      dbPath: tempDbPath,
      isProduction: false,
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    // Cerrar servidor de prueba
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    // Limpiar archivo temporal de prueba
    if (fs.existsSync(tempDbPath)) {
      try {
        fs.unlinkSync(tempDbPath);
      } catch {
        // ignore
      }
    }

    // 4. Verificar que server_db.json NO fue tocado, modificado ni borrado por ninguna prueba
    const finalOfficialDbHash = getFileHash(officialDbPath);
    assert.equal(
      finalOfficialDbHash,
      initialOfficialDbHash,
      'CRÍTICO: server_db.json fue modificado durante la ejecución de las pruebas. Las pruebas deben ser 100% aisladas.'
    );
  });

  // Helper para iniciar sesión y obtener la cookie HttpOnly
  async function loginAndGetCookie(username: string, password: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200, `Login falló para ${username}`);
    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie, 'El servidor debe responder con cabecera Set-Cookie');
    assert.match(setCookie, /danza_session=/);
    assert.match(setCookie, /HttpOnly/i, 'La cookie de sesión debe ser HttpOnly');
    return setCookie.split(';')[0];
  }

  // 1. Verificación de Estrategia Única de Sesión (Cookie HttpOnly sin token en JSON)
  test('Login exitoso establece cookie HttpOnly y NO incluye token en respuesta JSON', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'juez1', password: 'juez1' }),
    });

    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.ok(data.user);
    assert.equal(data.user.username, 'juez1');
    assert.equal(data.user.role, 'judge');
    assert.equal(data.user.password, undefined);
    assert.equal(data.user.passwordHash, undefined);

    // Verificación explícita de estrategia única de sesión
    assert.equal(data.token, undefined, 'El token NO debe enviarse en el cuerpo JSON de la respuesta');

    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie);
    assert.match(setCookie, /danza_session=/);
    assert.match(setCookie, /HttpOnly/i);

    // Comprobar /api/auth/me usando la cookie
    const cookie = setCookie.split(';')[0];
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookie },
    });
    assert.equal(meRes.status, 200);
    const meData = await meRes.json();
    assert.equal(meData.authenticated, true);
    assert.equal(meData.user.username, 'juez1');
  });

  // 2. Verificación de Logout con Cookie
  test('Logout invalida la sesión y limpia la cookie de sesión', async () => {
    const cookie = await loginAndGetCookie('juez1', 'juez1');

    // Confirmar sesión activa
    const meResBefore = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookie },
    });
    assert.equal((await meResBefore.json()).authenticated, true);

    // Ejecutar logout
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(logoutRes.status, 200);
    const setCookie = logoutRes.headers.get('set-cookie');
    assert.ok(setCookie);
    assert.match(setCookie, /Max-Age=0/i, 'La cookie debe expirar con Max-Age=0');

    // Comprobar que la sesión previa ya no es válida
    const meResAfter = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookie },
    });
    assert.equal((await meResAfter.json()).authenticated, false);
  });

  // 3. Verificación de Lectura Anónima Rechazada en /api/state
  test('GET /api/state sin autenticación es rechazado con 401', async () => {
    const res = await fetch(`${baseUrl}/api/state`);
    assert.equal(res.status, 401);
    const data = await res.json();
    assert.ok(data.error);
  });

  test('GET /api/state con cookie de sesión válida permite lectura compartida y sin contraseñas', async () => {
    const cookie = await loginAndGetCookie('juez1', 'juez1');
    const res = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: cookie },
    });
    assert.equal(res.status, 200);
    const state = await res.json();
    assert.ok(Array.isArray(state.categories));
    assert.ok(Array.isArray(state.dancers));
    assert.ok(Array.isArray(state.users));

    for (const u of state.users) {
      assert.equal(u.password, undefined);
      assert.equal(u.passwordHash, undefined);
    }
  });

  // 4. Verificación de No Alteración de Votos al Descartar Alerta de Debate
  test('Descartar alerta de debate NO altera PodiumVote.approved ni las notas del voto', async () => {
    const judgeCookie = await loginAndGetCookie('juez1', 'juez1');
    const adminCookie = await loginAndGetCookie('admin', 'admin');

    const roundKey = 'cat-salsa_mod-sal-3';
    const originalNotes = 'Discrepo del 2do puesto, deseo revisar criterios de técnica';

    // 1. Juez emite voto en desacuerdo (approved: false)
    const voteRes = await fetch(`${baseUrl}/api/podium/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: judgeCookie },
      body: JSON.stringify({
        roundKey,
        approved: false,
        notes: originalNotes,
      }),
    });
    assert.equal(voteRes.status, 200);
    const voteData = await voteRes.json();
    const voteId = voteData.vote.id;
    assert.equal(voteData.vote.approved, false);

    // 2. Administrador descarta la alerta
    const clearRes = await fetch(`${baseUrl}/api/podium/clear-alerts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    });
    assert.equal(clearRes.status, 200);

    // 3. Consultar el estado y verificar que el voto PERMANECE en desacuerdo
    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: judgeCookie },
    });
    const state = await stateRes.json();
    const storedVote = state.podiumVotes.find((v: any) => v.id === voteId);

    assert.ok(storedVote, 'El voto debe existir en la base de datos');
    assert.equal(storedVote.approved, false, 'CRÍTICO: approved debe permanecer false después de limpiar la alerta');
    assert.equal(storedVote.notes, originalNotes, 'Las notas del juez deben mantenerse intactas');

    // Verificar que la alerta fue visualmente descartada en dismissedDebateVoteIds
    assert.ok(Array.isArray(state.dismissedDebateVoteIds));
    assert.ok(
      state.dismissedDebateVoteIds.includes(voteId),
      'El ID del voto debe figurar en dismissedDebateVoteIds'
    );
  });

  // 5. Verificación de Asignación Segura de Claves (sin claves predecibles derivadas de username)
  test('Alta de usuarios genera claves aleatorias no predecibles si no se especifica clave', async () => {
    const superCookie = await loginAndGetCookie('superadmin', 'super');

    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: superCookie },
    });
    const { users } = await stateRes.json();

    const newUserId = `usr-test-${Date.now()}`;
    const newUsername = `jueznuevo_${Date.now()}`;
    const updatedUsers = [
      ...users,
      {
        id: newUserId,
        username: newUsername,
        name: 'Juez Nuevo de Prueba',
        role: 'judge',
        judgeIndex: 99,
      },
    ];

    const putRes = await fetch(`${baseUrl}/api/users`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: superCookie },
      body: JSON.stringify({ users: updatedUsers }),
    });

    assert.equal(putRes.status, 200);
    const putData = await putRes.json();
    assert.ok(putData.generatedCredentials, 'Debe devolver credenciales generadas de forma segura');
    const cred = putData.generatedCredentials.find((c: any) => c.userId === newUserId);
    assert.ok(cred, 'Debe contener credencial para el nuevo usuario');

    // Verificar que la clave generada NO es predecible ni igual al username
    assert.notEqual(cred.initialPassword, newUsername, 'La clave NO debe derivarse del username');
    assert.notEqual(cred.initialPassword, '123456');
    assert.ok(cred.initialPassword.length >= 6);

    // Probar login con la clave generada
    const loginOk = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: newUsername, password: cred.initialPassword }),
    });
    assert.equal(loginOk.status, 200);

    // Probar que login con username como clave falla
    const loginFail = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: newUsername, password: newUsername }),
    });
    assert.equal(loginFail.status, 401);
  });

  // 6. Verificación de Modo Producción y Bootstrap de Superadministrador con Secreto Externo
  test('En modo producción el bootstrap requiere autorización externa de un solo uso y rechaza solicitudes anónimas', async () => {
    const bootstrapSecret = 'TokenExternoSeguro2026!#$';
    const prodApp = createApp({
      inMemory: true,
      isProduction: true,
      skipDemoSeed: true,
      bootstrapSecret,
    });
    const prodServer = http.createServer(prodApp);
    let prodUrl = '';

    await new Promise<void>((resolve) => {
      prodServer.listen(0, '127.0.0.1', () => {
        const addr = prodServer.address() as any;
        prodUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    try {
      // 1. En producción no deben existir ni aceptarse claves ni usuarios demo
      const resAdmin = await fetch(`${prodUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin' }),
      });
      assert.equal(resAdmin.status, 401, 'No debe aceptar admin/admin en producción');

      const resSuper = await fetch(`${prodUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'superadmin', password: 'super' }),
      });
      assert.equal(resSuper.status, 401, 'No debe aceptar superadmin/super en producción');

      // 2. Intento de bootstrap sin autorización externa (anónimo) es rechazado con 401
      const anonBootstrap = await fetch(`${prodUrl}/api/auth/bootstrap-superadmin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'superadmin_oficial',
          name: 'SuperAdmin Oficial',
          password: 'ClaveFuerteProduccion2026!',
        }),
      });
      assert.equal(anonBootstrap.status, 401, 'Debe rechazar solicitudes de bootstrap sin autorización externa');

      // 3. Intento de bootstrap enviando el secreto SOLO en el cuerpo es rechazado con 401
      const bodyOnlyBootstrap = await fetch(`${prodUrl}/api/auth/bootstrap-superadmin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'superadmin_oficial',
          name: 'SuperAdmin Oficial',
          password: 'ClaveFuerteProduccion2026!',
          bootstrapSecret,
        }),
      });
      assert.equal(bodyOnlyBootstrap.status, 401, 'Debe rechazar solicitudes con secreto solo en el cuerpo');

      // 4. Intento de bootstrap enviando el secreto en Authorization Bearer es rechazado con 401
      const bearerBootstrap = await fetch(`${prodUrl}/api/auth/bootstrap-superadmin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bootstrapSecret}`,
        },
        body: JSON.stringify({
          username: 'superadmin_oficial',
          name: 'SuperAdmin Oficial',
          password: 'ClaveFuerteProduccion2026!',
        }),
      });
      assert.equal(bearerBootstrap.status, 401, 'Debe rechazar solicitudes con secreto en Authorization Bearer');

      // 5. Intento de bootstrap con secreto externo incorrecto en cabecera es rechazado con 401
      const wrongSecretBootstrap = await fetch(`${prodUrl}/api/auth/bootstrap-superadmin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-bootstrap-secret': 'secreto_totalmente_equivocado',
        },
        body: JSON.stringify({
          username: 'superadmin_oficial',
          name: 'SuperAdmin Oficial',
          password: 'ClaveFuerteProduccion2026!',
        }),
      });
      assert.equal(wrongSecretBootstrap.status, 401, 'Debe rechazar solicitudes con secreto de bootstrap incorrecto');

      // 6. Intento con cabecera válida pero contraseña débil es rechazado con 400
      const weakBootstrap = await fetch(`${prodUrl}/api/auth/bootstrap-superadmin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-bootstrap-secret': bootstrapSecret,
        },
        body: JSON.stringify({
          username: 'superadmin_oficial',
          name: 'SuperAdmin Oficial',
          password: 'admin',
        }),
      });
      assert.equal(weakBootstrap.status, 400, 'Debe rechazar contraseñas débiles');

      // 7. Creación exitosa del primer superadministrador con secreto válido y contraseña fuerte
      const validBootstrap = await fetch(`${prodUrl}/api/auth/bootstrap-superadmin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-bootstrap-secret': bootstrapSecret,
        },
        body: JSON.stringify({
          username: 'superadmin_oficial',
          name: 'SuperAdmin Oficial',
          password: 'ClaveFuerteProduccion2026!',
        }),
      });
      assert.equal(validBootstrap.status, 200);
      const bootData = await validBootstrap.json();
      assert.equal(bootData.success, true);
      assert.equal(bootData.user.username, 'superadmin_oficial');
      assert.equal(bootData.user.role, 'superadmin');

      // 8. Mecanismo de un solo uso: un segundo intento de bootstrap con secreto correcto es rechazado con 403 Forbidden
      const secondBootstrap = await fetch(`${prodUrl}/api/auth/bootstrap-superadmin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-bootstrap-secret': bootstrapSecret,
        },
        body: JSON.stringify({
          username: 'otro_superadmin',
          name: 'Otro Super',
          password: 'OtraClaveSegura2026!',
        }),
      });
      assert.equal(secondBootstrap.status, 403, 'Un segundo bootstrap debe ser rechazado con 403');

      // 9. El superadministrador creado puede iniciar sesión con su credencial
      const loginRes = await fetch(`${prodUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'superadmin_oficial',
          password: 'ClaveFuerteProduccion2026!',
        }),
      });
      assert.equal(loginRes.status, 200);
      const rawCookie = loginRes.headers.get('set-cookie') || '';
      const superCookie = rawCookie.split(';')[0];
      assert.ok(superCookie.startsWith('danza_session='));

      // 10. Verificar que sólo existe el superadministrador creado (cero cuentas demo)
      const stateRes = await fetch(`${prodUrl}/api/state`, {
        headers: { Cookie: superCookie },
      });
      assert.equal(stateRes.status, 200);
      const stateData = await stateRes.json();
      assert.equal(stateData.users.length, 1);
      assert.equal(stateData.users[0].username, 'superadmin_oficial');
    } finally {
      await new Promise<void>((resolve) => prodServer.close(() => resolve()));
    }
  });

  // 7. Migración de Base de Datos con Cuentas de Demostración a Producción
  test('Migración a producción de una base con cuentas demo revoca claves demo, no bloquea bootstrap y respalda la base', async () => {
    const tempMigratedDbPath = path.join(
      os.tmpdir(),
      `danza_migrate_test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
    );
    const bootstrapSecret = 'SecretMigration2026!#$';

    // Crear base de datos simulando una exportada de local con cuentas demo y una cuenta de juez real
    const initialRawState = {
      version: 1,
      users: [
        {
          id: 'usr-superadmin',
          username: 'superadmin',
          name: 'Super Demo',
          role: 'superadmin',
          passwordHash: hashPassword('super'),
        },
        {
          id: 'usr-admin',
          username: 'admin',
          name: 'Admin Demo',
          role: 'admin',
          passwordHash: hashPassword('admin'),
        },
        {
          id: 'usr-juez-1',
          username: 'juez1',
          name: 'Juez Demo 1',
          role: 'judge',
          judgeIndex: 1,
          passwordHash: hashPassword('juez1'),
        },
        {
          id: 'usr-juez-custom-real',
          username: 'juez_real',
          name: 'Juez Real Legítimo',
          role: 'judge',
          judgeIndex: 2,
          passwordHash: hashPassword('ClaveJuezLegitimo2026!'),
        },
      ],
      dancers: [
        {
          id: 'dan-test-1',
          dorsal: 101,
          names: 'Dancer Migrado',
          academy: 'Academia Danza',
          categoryId: 'cat-1',
          modalityId: 'mod-1',
        },
      ],
      scores: [],
      categories: [],
      criteria: [],
    };

    fs.writeFileSync(tempMigratedDbPath, JSON.stringify(initialRawState, null, 2), 'utf-8');

    const app = createApp({
      dbPath: tempMigratedDbPath,
      isProduction: true,
      bootstrapSecret,
    });
    const server = http.createServer(app);
    let appUrl = '';

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        appUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    try {
      // 1. Las cuentas demo con claves conocidas NO deben permitir login
      const resSuperDemo = await fetch(`${appUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'superadmin', password: 'super' }),
      });
      assert.equal(resSuperDemo.status, 401, 'El superadmin demo no debe tener acceso');

      const resAdminDemo = await fetch(`${appUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin' }),
      });
      assert.equal(resAdminDemo.status, 401, 'El admin demo no debe tener acceso');

      const resJuezDemo = await fetch(`${appUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'juez1', password: 'juez1' }),
      });
      assert.equal(resJuezDemo.status, 401, 'El juez demo no debe tener acceso con su clave demo');

      // 2. La cuenta legítima previa CONSERVA su acceso y clave válida
      const resJuezReal = await fetch(`${appUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'juez_real', password: 'ClaveJuezLegitimo2026!' }),
      });
      assert.equal(resJuezReal.status, 200, 'El juez legítimo con clave personalizada debe poder acceder');

      // 3. El superadmin demo NO debe bloquear la creación del superadministrador oficial
      const bootRes = await fetch(`${appUrl}/api/auth/bootstrap-superadmin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-bootstrap-secret': bootstrapSecret,
        },
        body: JSON.stringify({
          username: 'superadmin_produccion',
          name: 'Super Oficial Producción',
          password: 'SuperAdminOficial2026!',
        }),
      });
      assert.equal(bootRes.status, 200, 'El bootstrap debe permitirse porque el superadmin demo fue purgado');

      // 4. Iniciar sesión como el nuevo superadministrador oficial
      const superLogin = await fetch(`${appUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'superadmin_produccion', password: 'SuperAdminOficial2026!' }),
      });
      assert.equal(superLogin.status, 200);
      const superCookie = (superLogin.headers.get('set-cookie') || '').split(';')[0];

      // 5. Verificar que los datos de competencia (dancers, etc.) y la cuenta válida se preservaron
      const stateRes = await fetch(`${appUrl}/api/state`, {
        headers: { Cookie: superCookie },
      });
      assert.equal(stateRes.status, 200);
      const stateData = await stateRes.json();
      assert.ok(stateData.dancers.some((d: any) => d.id === 'dan-test-1'), 'Los bailarines deben conservarse');
      assert.ok(stateData.users.some((u: any) => u.username === 'juez_real'), 'El juez legítimo debe conservarse');

      // 6. Verificar que se generó un archivo de respaldo antes de sobreescribir la base de datos
      const dirFiles = fs.readdirSync(os.tmpdir());
      const baseFilename = path.basename(tempMigratedDbPath, '.json');
      const backupExists = dirFiles.some((f) => f.startsWith(baseFilename) && f.includes('.backup-'));
      assert.ok(backupExists, 'Debe crearse un archivo de respaldo al persistir modificaciones en una base existente');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      // Limpiar archivos temporales
      try {
        if (fs.existsSync(tempMigratedDbPath)) fs.unlinkSync(tempMigratedDbPath);
        const dirFiles = fs.readdirSync(os.tmpdir());
        const baseFilename = path.basename(tempMigratedDbPath, '.json');
        for (const f of dirFiles) {
          if (f.startsWith(baseFilename)) {
            try { fs.unlinkSync(path.join(os.tmpdir(), f)); } catch {}
          }
        }
      } catch {}
    }
  });

  // 8. Validación de Fortaleza de Contraseñas en Creación y Edición Manual
  test('Rechaza contraseñas débiles según la regla documentada en creación manual y edición', async () => {
    const superCookie = await loginAndGetCookie('superadmin', 'super');

    // 1. Crear juez con clave demasiado corta (<8 caracteres)
    const shortPassRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: superCookie },
      body: JSON.stringify({
        name: 'Juez Clave Corta',
        username: `juez_corta_${Date.now()}`,
        password: 'ab1',
      }),
    });
    assert.equal(shortPassRes.status, 400);
    const shortData = await shortPassRes.json();
    assert.ok(shortData.error.includes('8 caracteres'));

    // 2. Crear juez con clave sin números (solo letras)
    const noNumRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: superCookie },
      body: JSON.stringify({
        name: 'Juez Solo Letras',
        username: `juez_sololetras_${Date.now()}`,
        password: 'sololetraslargas',
      }),
    });
    assert.equal(noNumRes.status, 400);
    const noNumData = await noNumRes.json();
    assert.ok(noNumData.error.includes('letra y un número'));

    // 3. Crear juez con clave idéntica al username
    const usernameSame = `juez_mismo_${Date.now()}`;
    const sameUserRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: superCookie },
      body: JSON.stringify({
        name: 'Juez Mismo Usuario',
        username: usernameSame,
        password: usernameSame,
      }),
    });
    assert.equal(sameUserRes.status, 400);

    // 4. Edición de usuario intentando asignar una clave débil
    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: superCookie },
    });
    const { users } = await stateRes.json();
    const targetUser = users.find((u: any) => u.role === 'judge');

    const weakEditRes = await fetch(`${baseUrl}/api/users`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: superCookie },
      body: JSON.stringify({
        users: users.map((u: any) => {
          if (u.id === targetUser.id) {
            return { ...u, newPassword: 'admin123' };
          }
          return u;
        }),
      }),
    });
    assert.equal(weakEditRes.status, 400);
    const weakEditData = await weakEditRes.json();
    assert.ok(weakEditData.error.includes('insegura'));
  });

  // 9. Flujo del Superadministrador para crear juez con clave inicial y login exitoso
  test('Superadministrador crea cuenta de juez con contraseña inicial segura y el juez inicia sesión exitosamente', async () => {
    const superCookie = await loginAndGetCookie('superadmin', 'super');

    const newJudgeUsername = `juez_seguro_${Date.now()}`;
    const newJudgeName = 'Juez Seguro Oficial';

    // 1. Superadministrador crea la cuenta vía POST /api/users
    const createRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: superCookie },
      body: JSON.stringify({
        name: newJudgeName,
        username: newJudgeUsername,
        role: 'judge',
        judgeIndex: 7,
      }),
    });

    assert.equal(createRes.status, 200);
    const createData = await createRes.json();
    assert.equal(createData.success, true);
    assert.ok(createData.initialPassword, 'Debe devolver la contraseña inicial para mostrarla una sola vez');
    assert.notEqual(createData.initialPassword, newJudgeUsername, 'La contraseña no debe ser predecible');
    assert.ok(createData.initialPassword.length >= 8);

    // 2. El juez inicia sesión exitosamente usando la contraseña inicial generada
    const judgeLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: newJudgeUsername,
        password: createData.initialPassword,
      }),
    });
    assert.equal(judgeLoginRes.status, 200);
    const judgeCookieRaw = judgeLoginRes.headers.get('set-cookie') || '';
    const judgeCookie = judgeCookieRaw.split(';')[0];
    assert.ok(judgeCookie.startsWith('danza_session='));

    // 3. Verificar identidad del juez autenticado
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: judgeCookie },
    });
    assert.equal(meRes.status, 200);
    const meData = await meRes.json();
    assert.equal(meData.user.username, newJudgeUsername);
    assert.equal(meData.user.role, 'judge');
    assert.equal(meData.user.name, newJudgeName);
  });

  // 10. Edición normal de usuario sin cambio de clave conserva la clave existente
  test('Edición normal de usuario conserva la contraseña existente si no se solicitó rotación', async () => {
    const superCookie = await loginAndGetCookie('superadmin', 'super');

    // 1. Crear juez con clave conocida
    const judgeUsername = `juez_edicion_${Date.now()}`;
    const originalPassword = 'MiPasswordOriginalSeguro123';

    const createRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: superCookie },
      body: JSON.stringify({
        name: 'Juez Para Edicion',
        username: judgeUsername,
        role: 'judge',
        judgeIndex: 8,
        password: originalPassword,
      }),
    });
    assert.equal(createRes.status, 200);
    const createData = await createRes.json();
    const judgeUserId = createData.user.id;

    // Verificar login inicial
    const login1 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: judgeUsername, password: originalPassword }),
    });
    assert.equal(login1.status, 200);

    // 2. Obtener estado actual y realizar edición de nombre SIN enviar newPassword
    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: superCookie },
    });
    const { users } = await stateRes.json();

    const updatedUsers = users.map((u: any) => {
      if (u.id === judgeUserId) {
        return {
          ...u,
          name: 'Juez Para Edicion (Nombre Actualizado)',
        };
      }
      return u;
    });

    const updateRes = await fetch(`${baseUrl}/api/users`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: superCookie },
      body: JSON.stringify({ users: updatedUsers }),
    });
    assert.equal(updateRes.status, 200);

    // 3. Comprobar que el juez aún puede iniciar sesión con su contraseña original
    const login2 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: judgeUsername, password: originalPassword }),
    });
    assert.equal(login2.status, 200, 'El juez debe poder seguir logueándose con su clave original');

    const judgeCookieRaw = login2.headers.get('set-cookie') || '';
    const judgeCookie = judgeCookieRaw.split(';')[0];

    // 4. Comprobar que los datos del perfil se actualizaron
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: judgeCookie },
    });
    assert.equal(meRes.status, 200);
    const meData = await meRes.json();
    assert.equal(meData.user.name, 'Juez Para Edicion (Nombre Actualizado)');

    // 5. Comprobar que una clave incorrecta es rechazada
    const loginFail = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: judgeUsername, password: 'WrongPassword123!' }),
    });
    assert.equal(loginFail.status, 401);
  });

  // 11. Concurrencia entre Dos Jueces
  test('Dos jueces guardando calificaciones concurrentemente conservan ambas calificaciones sin sobrescrituras destructivas', async () => {
    // Configurar panel asignado para la modalidad de dan-3 (mod-urb-1)
    const cookieAdmin = await loginAndGetCookie('admin', 'admin');
    const statePreRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
    const statePre = await statePreRes.json();
    const updatedCategories = statePre.categories.map((c: any) => ({
      ...c,
      modalities: c.modalities.map((m: any) =>
        m.id === 'mod-urb-1' ? { ...m, assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'] } : m
      ),
    }));
    await fetch(`${baseUrl}/api/categories`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({ categories: updatedCategories }),
    });

    const cookie1 = await loginAndGetCookie('juez1', 'juez1');
    const cookie2 = await loginAndGetCookie('juez2', 'juez2');

    const [subRes1, subRes2] = await Promise.all([
      fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
        body: JSON.stringify({
          dancerId: 'dan-3',
          criteriaScores: withFullRubric({ 'crit-1': 8.5, 'crit-2': 8.8 }),
          penalty: 0,
        }),
      }),
      fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie2 },
        body: JSON.stringify({
          dancerId: 'dan-3',
          criteriaScores: withFullRubric({ 'crit-1': 9.2, 'crit-2': 9.0 }),
          penalty: 0.5,
          penaltyReason: 'Elemento acrobático no reglamentario',
        }),
      }),
    ]);

    assert.equal(subRes1.status, 200);
    assert.equal(subRes2.status, 200);

    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: cookie1 },
    });
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();

    const dancerScores = state.scores.filter((s: any) => s.dancerId === 'dan-3');
    assert.equal(dancerScores.length, 2, 'Deben existir exactamente 2 calificaciones para dan-3');

    const scoreJuez1 = dancerScores.find((s: any) => s.judgeId === 'usr-juez-1');
    const scoreJuez2 = dancerScores.find((s: any) => s.judgeId === 'usr-juez-2');

    assert.ok(scoreJuez1, 'La calificación de Juez 1 debe conservarse');
    assert.ok(scoreJuez2, 'La calificación de Juez 2 debe conservarse');
    assert.equal(scoreJuez1.criteriaScores['crit-1'], 8.5);
    assert.equal(scoreJuez2.criteriaScores['crit-1'], 9.2);
    assert.equal(scoreJuez2.penalty, 0.5);
  });
});
