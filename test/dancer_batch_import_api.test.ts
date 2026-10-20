import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';

function getFileHash(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('UX-007 — API: Importación Masiva, RBAC, Atomicidad y Registro de Auditoría', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDbPath: string;
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;

  before(async () => {
    // 1. Registrar hash inicial de server_db.json
    initialOfficialDbHash = getFileHash(officialDbPath);

    // 2. Base de datos temporal aislada
    tempDbPath = path.join(
      os.tmpdir(),
      `danza_import_api_test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
    );

    // 3. Iniciar app en puerto efímero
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
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    if (fs.existsSync(tempDbPath)) {
      try {
        fs.unlinkSync(tempDbPath);
      } catch {
        // ignore
      }
    }

    // Verificar aislamiento estricto de server_db.json
    const finalOfficialDbHash = getFileHash(officialDbPath);
    assert.equal(
      finalOfficialDbHash,
      initialOfficialDbHash,
      'CRÍTICO: server_db.json fue alterado durante las pruebas.'
    );
  });

  async function loginAndGetCookie(username: string, pass: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: pass }),
    });
    assert.equal(res.status, 200, `Login falló para ${username}`);
    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie);
    return setCookie.split(';')[0];
  }

  test('1. RBAC: Solicitudes no autenticadas son rechazadas con 401', async () => {
    const res = await fetch(`${baseUrl}/api/dancers/batch-import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newDancers: [] }),
    });
    assert.equal(res.status, 401);
  });

  test('2. RBAC: Un juez es rechazado con 403 Forbidden', async () => {
    const judgeCookie = await loginAndGetCookie('juez1', 'juez1');
    const res = await fetch(`${baseUrl}/api/dancers/batch-import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: judgeCookie,
      },
      body: JSON.stringify({ newDancers: [] }),
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.match(body.error, /permiso denegado/i);
  });

  test('3. Validación de Payload: newDancers inválido o vacío responde 400', async () => {
    const adminCookie = await loginAndGetCookie('admin', 'admin');

    // No es array
    const resNotArray = await fetch(`${baseUrl}/api/dancers/batch-import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ newDancers: 'invalido' }),
    });
    assert.equal(resNotArray.status, 400);

    // Array vacío
    const resEmpty = await fetch(`${baseUrl}/api/dancers/batch-import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ newDancers: [] }),
    });
    assert.equal(resEmpty.status, 400);
  });

  test('4. Atomicidad Total (All-or-Nothing): Un participante inválido rechaza TODO el lote', async () => {
    const adminCookie = await loginAndGetCookie('admin', 'admin');

    // Obtener conteo previo de bailarines
    const stateBeforeRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: adminCookie },
    });
    const stateBefore = await stateBeforeRes.json();
    const initialCount = stateBefore.dancers.length;
    const initialVersion = stateBefore.version;

    // Lote con 2 válidos y 1 inválido (sin nombre)
    const payload = {
      newDancers: [
        {
          name: 'Participante Válido Uno',
          categoryId: stateBefore.categories[0].id,
          modalityId: stateBefore.categories[0].modalities[0].id,
        },
        {
          name: '', // INVÁLIDO: nombre vacío
          categoryId: stateBefore.categories[0].id,
          modalityId: stateBefore.categories[0].modalities[0].id,
        },
        {
          name: 'Participante Válido Dos',
          categoryId: stateBefore.categories[0].id,
          modalityId: stateBefore.categories[0].modalities[0].id,
        },
      ],
    };

    const res = await fetch(`${baseUrl}/api/dancers/batch-import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify(payload),
    });

    assert.equal(res.status, 400);
    const errBody = await res.json();
    assert.match(errBody.error, /validación/i);

    // Comprobar que NINGÚN participante fue insertado (cero mutación)
    const stateAfterRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: adminCookie },
    });
    const stateAfter = await stateAfterRes.json();
    assert.equal(stateAfter.dancers.length, initialCount, 'No debe haber inserciones parciales');
    assert.equal(stateAfter.version, initialVersion, 'La versión no debe incrementarse en fallos');
  });

  test('5. Importación Exitosa: Inserta bailarines, crea categorías y genera asiento en Audit Log', async () => {
    const adminCookie = await loginAndGetCookie('admin', 'admin');

    const newCatId = `cat-test-batch-${Date.now()}`;
    const newModId = `mod-test-batch-${Date.now()}`;

    const payload = {
      newCategories: [
        {
          id: newCatId,
          name: 'Salsa & Bachata Open 2026',
          order: 99,
          modalities: [
            {
              id: newModId,
              categoryId: newCatId,
              name: 'Pareja Cabaret Profesional',
              order: 1,
            },
          ],
        },
      ],
      newDancers: [
        {
          name: 'Camilo Restrepo & Valeria Gomez',
          categoryId: newCatId,
          modalityId: newModId,
          studioOrCountry: 'Cali Salsa Viva',
          bibNumber: '901',
        },
        {
          name: 'Carlos Andrade & Elena Morales',
          categoryId: newCatId,
          modalityId: newModId,
          studioOrCountry: 'Rumba y Sabor',
          bibNumber: '902',
        },
      ],
    };

    const res = await fetch(`${baseUrl}/api/dancers/batch-import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify(payload),
    });

    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.createdDancersCount, 2);
    assert.ok(data.auditEntryId);

    // Verificar en el estado del servidor
    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: adminCookie },
    });
    const state = await stateRes.json();

    const createdDancer1 = state.dancers.find((d: any) => d.name === 'Camilo Restrepo & Valeria Gomez');
    assert.ok(createdDancer1);
    assert.equal(createdDancer1.categoryId, newCatId);
    assert.equal(createdDancer1.modalityId, newModId);
    assert.equal(createdDancer1.bibNumber, '901');

    // Verificar el registro en auditLog
    const auditRes = await fetch(`${baseUrl}/api/audit`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(auditRes.status, 200);
    const auditBody = await auditRes.json();
    const entry = auditBody.entries.find((a: any) => a.id === data.auditEntryId);
    assert.ok(entry, 'El asiento de auditoría debe existir en auditLog');
    assert.equal(entry.action, 'participant_batch_imported');
    assert.equal(entry.userName, 'Administrador de Torneo');
    assert.equal(entry.newValue.createdCount, 2);
  });
});
