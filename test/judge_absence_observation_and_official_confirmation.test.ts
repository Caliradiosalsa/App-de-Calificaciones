import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createApp, ServerDatabaseState } from '../server.ts';
import {
  isDancerOfficiallyAbsent,
  Dancer,
  getEffectiveMinScore,
} from '../src/types/scoring.ts';

describe('Tratamiento de Inasistencias de Jueces y Confirmación Oficial de Ausencias', () => {
  let server: http.Server;
  let baseUrl: string;
  const tempDbPath = path.join(
    os.tmpdir(),
    `test_absence_temp_db_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
  );

  const testDancers: Dancer[] = [
    {
      id: 'dan-test-1',
      bibNumber: '101',
      name: 'Pareja Salsa Test 1',
      categoryId: 'cat-salsa',
      modalityId: 'mod-sal-1',
      studioOrCountry: 'Cali Salsa Studio',
    },
    {
      id: 'dan-test-2',
      bibNumber: '102',
      name: 'Pareja Salsa Test 2',
      categoryId: 'cat-salsa',
      modalityId: 'mod-sal-1',
      studioOrCountry: 'Bogota Dance',
    },
    {
      id: 'dan-test-historical',
      bibNumber: '103',
      name: 'Pareja Historica Ausente',
      categoryId: 'cat-salsa',
      modalityId: 'mod-sal-1',
      didNotShow: true, // Caso histórico
    },
  ];

  before(async () => {
    // Configurar base temporal con mod-sal-1 asignada a juez 1 y juez 2
    const initialTestState: Partial<ServerDatabaseState> = {
      categories: [
        {
          id: 'cat-salsa',
          name: 'Salsa',
          order: 1,
          modalities: [
            {
              id: 'mod-sal-1',
              categoryId: 'cat-salsa',
              name: 'Salsa Parejas',
              order: 1,
              roundType: 'final',
              assignedJudgeIds: ['usr-juez-1', 'usr-juez-2'],
              minScore: 5.0,
              maxScore: 10.0,
            },
          ],
        },
      ],
      criteria: [
        { id: 'crit-1', name: 'Ritmo', order: 1, active: true },
        { id: 'crit-2', name: 'Técnica', order: 2, active: true },
      ],
      dancers: testDancers,
      scores: [],
      podiumVotes: [],
      debateMessages: [],
      version: 1,
    };

    fs.writeFileSync(tempDbPath, JSON.stringify(initialTestState, null, 2), 'utf-8');

    const app = await createApp({ dbPath: tempDbPath });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
      const dir = path.dirname(tempDbPath);
      const base = path.basename(tempDbPath);
      const files = fs.readdirSync(dir);
      for (const f of files) {
        if (f.startsWith(base) || f.startsWith(`test_absence_temp_db_`)) {
          try { fs.unlinkSync(path.join(dir, f)); } catch {}
        }
      }
    } catch {}
  });

  async function loginAndGetCookie(username: string, password: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200, `Login falló para ${username}`);
    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie, 'Debe retornar cookie de sesión');
    return setCookie.split(';')[0];
  }

  // --------------------------------------------------------------------------
  // 1. Reporte individual de juez: observación sin mutación global
  // --------------------------------------------------------------------------
  it('1. Juez asignado reporta inasistencia: se registra en scores pero NO muta dancer.didNotShow global', async () => {
    const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');

    const res = await fetch(`${baseUrl}/api/scores/absent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieJuez1,
      },
      body: JSON.stringify({
        dancerId: 'dan-test-1',
        criteriaIds: ['crit-1', 'crit-2'],
      }),
    });

    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.score.dancerId, 'dan-test-1');
    assert.equal(data.score.judgeId, 'usr-juez-1');
    assert.equal(data.score.didNotShow, true);
    assert.equal(data.score.didNotShowReported, true);
    assert.equal(data.score.finalScore, 0.0);

    // Comprobar estado global en el servidor
    const cookieAdmin = await loginAndGetCookie('admin', 'admin');
    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: cookieAdmin },
    });
    const state = await stateRes.json();
    const dancerInState = state.dancers.find((d: any) => d.id === 'dan-test-1');

    assert.ok(dancerInState, 'El participante debe existir en el estado');
    assert.notEqual(
      dancerInState.didNotShow,
      true,
      'INVARIANTE: El reporte del juez no debe marcar al participante como ausente global'
    );
    assert.equal(
      dancerInState.officialAbsence,
      undefined,
      'No debe existir officialAbsence sin acción de admin'
    );
  });

  // --------------------------------------------------------------------------
  // 2. No exclusión del podio por reporte de un solo juez
  // --------------------------------------------------------------------------
  it('2. Juez 2 evalúa al participante con nota válida: el participante conserva su puntaje y compite por podio', async () => {
    const cookieJuez2 = await loginAndGetCookie('juez2', 'juez2');

    // Juez 2 califica con 8.50
    const resScore = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieJuez2,
      },
      body: JSON.stringify({
        dancerId: 'dan-test-1',
        criteriaScores: { 'crit-1': 8.5, 'crit-2': 8.5 },
        penalty: 0,
      }),
    });

    assert.equal(resScore.status, 200);

    // Comprobar que en la base el participante tiene la evaluación del juez 2
    const cookieAdmin = await loginAndGetCookie('admin', 'admin');
    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: cookieAdmin },
    });
    const state = await stateRes.json();

    const dancerScores = state.scores.filter((s: any) => s.dancerId === 'dan-test-1');
    assert.equal(dancerScores.length, 2, 'Debe haber 2 registros: el reporte de inasistencia y la nota');

    // Evaluar estado oficial de ausencia
    const dancer = state.dancers.find((d: any) => d.id === 'dan-test-1');
    assert.equal(
      isDancerOfficiallyAbsent(dancer),
      false,
      'El participante NO está oficialmente ausente'
    );

    // Las evaluaciones válidas no ausentes determinan su puntaje de competencia
    const validScores = dancerScores.filter((s: any) => !s.didNotShow);
    assert.equal(validScores.length, 1);
    assert.equal(validScores[0].finalScore, 8.5);
  });

  // --------------------------------------------------------------------------
  // 3. Confirmación oficial de ausencia por Admin / SuperAdmin
  // --------------------------------------------------------------------------
  it('3.1 Juez no puede declarar ausencia oficial (403 Forbidden)', async () => {
    const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');
    const res = await fetch(`${baseUrl}/api/dancers/dan-test-2/official-absence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
      body: JSON.stringify({ confirmed: true, reason: 'Intento no autorizado' }),
    });
    assert.equal(res.status, 403);
  });

  it('3.2 Admin debe ingresar motivo obligatorio para confirmar ausencia oficial (400 Bad Request)', async () => {
    const cookieAdmin = await loginAndGetCookie('admin', 'admin');
    const res = await fetch(`${baseUrl}/api/dancers/dan-test-2/official-absence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({ confirmed: true, reason: '' }), // Motivo vacío
    });
    assert.equal(res.status, 400);
    const data = await res.json();
    assert.match(data.error, /motivo.*obligatorio/i);
  });

  it('3.2a Rechaza valores no booleanos en confirmed (strings, numbers, null, undefined) con 400 Bad Request', async () => {
    const cookieAdmin = await loginAndGetCookie('admin', 'admin');

    const invalidConfirmedPayloads = [
      { confirmed: 'true', reason: 'String en confirmed' },
      { confirmed: 'false', reason: 'String en confirmed' },
      { confirmed: 1, reason: 'Número en confirmed' },
      { confirmed: 0, reason: 'Cero en confirmed' },
      { confirmed: null, reason: 'Null en confirmed' },
      { reason: 'Confirmed omitido' },
    ];

    for (const payload of invalidConfirmedPayloads) {
      const res = await fetch(`${baseUrl}/api/dancers/dan-test-2/official-absence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify(payload),
      });
      assert.equal(
        res.status,
        400,
        `Payload ${JSON.stringify(payload)} debió ser rechazado con 400`
      );
      const data = await res.json();
      assert.match(data.error, /booleano/i);
    }
  });

  it('3.2b Rechaza motivo de revocación vacío o con solo espacios con 400 Bad Request', async () => {
    const cookieAdmin = await loginAndGetCookie('admin', 'admin');

    // Intentar revocar con motivo vacío
    const resEmpty = await fetch(`${baseUrl}/api/dancers/dan-test-2/official-absence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({ confirmed: false, reason: '' }),
    });
    assert.equal(resEmpty.status, 400);
    const dataEmpty = await resEmpty.json();
    assert.match(dataEmpty.error, /motivo.*revocación.*obligatorio/i);

    // Intentar revocar con solo espacios
    const resSpaces = await fetch(`${baseUrl}/api/dancers/dan-test-2/official-absence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({ confirmed: false, reason: '    ' }),
    });
    assert.equal(resSpaces.status, 400);
    const dataSpaces = await resSpaces.json();
    assert.match(dataSpaces.error, /motivo.*revocación.*obligatorio/i);
  });

  it('3.3 Admin confirma ausencia oficial con motivo: registra actor, hora y justificación', async () => {
    const cookieAdmin = await loginAndGetCookie('admin', 'admin');
    const res = await fetch(`${baseUrl}/api/dancers/dan-test-2/official-absence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({
        confirmed: true,
        reason: 'Retiro médico por lesión durante el calentamiento',
      }),
    });

    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.dancer.didNotShow, true);
    assert.ok(data.dancer.officialAbsence);
    assert.equal(data.dancer.officialAbsence.confirmed, true);
    assert.equal(data.dancer.officialAbsence.confirmedByUserId, 'usr-admin');
    assert.equal(data.dancer.officialAbsence.reason, 'Retiro médico por lesión durante el calentamiento');
    assert.ok(data.dancer.officialAbsence.confirmedAt);

    // Helper isDancerOfficiallyAbsent devuelve true
    assert.equal(isDancerOfficiallyAbsent(data.dancer), true);
  });

  it('3.4 Admin revoca ausencia oficial con motivo válido: participante es reintegrado a competencia', async () => {
    const cookieAdmin = await loginAndGetCookie('admin', 'admin');
    const res = await fetch(`${baseUrl}/api/dancers/dan-test-2/official-absence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({
        confirmed: false,
        reason: 'Alta médica confirmada, se habilita salida a tarima',
      }),
    });

    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.dancer.didNotShow, false);
    assert.equal(data.dancer.officialAbsence.confirmed, false);
    assert.equal(data.dancer.officialAbsence.reason, 'Alta médica confirmada, se habilita salida a tarima');
    assert.equal(isDancerOfficiallyAbsent(data.dancer), false);
  });

  it('3.5 Historial confirmación -> revocación: conserva evidencia cronológica y no borra confirmación previa', async () => {
    const cookieAdmin = await loginAndGetCookie('admin', 'admin');

    // 1. Confirmar ausencia de dan-test-1 con motivo específico
    const resConfirm = await fetch(`${baseUrl}/api/dancers/dan-test-1/official-absence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({
        confirmed: true,
        reason: 'Falta injustificada al llamado a pista',
      }),
    });
    assert.equal(resConfirm.status, 200);
    const dataConfirm = await resConfirm.json();
    assert.equal(dataConfirm.dancer.officialAbsence.confirmed, true);
    assert.ok(Array.isArray(dataConfirm.dancer.officialAbsence.history));
    assert.equal(dataConfirm.dancer.officialAbsence.history.length, 1);
    assert.equal(dataConfirm.dancer.officialAbsence.history[0].action, 'confirmed');
    assert.equal(dataConfirm.dancer.officialAbsence.history[0].reason, 'Falta injustificada al llamado a pista');

    // 2. Revocar ausencia de dan-test-1 con motivo auditado
    const resRevoke = await fetch(`${baseUrl}/api/dancers/dan-test-1/official-absence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({
        confirmed: false,
        reason: 'Comisario verificó confusión de horario en llamado; se reprograma presentación',
      }),
    });
    assert.equal(resRevoke.status, 200);
    const dataRevoke = await resRevoke.json();
    assert.equal(dataRevoke.dancer.officialAbsence.confirmed, false);

    // INVARIANTE: El historial conserva AMBAS entradas sin haber borrado la confirmación inicial
    const history = dataRevoke.dancer.officialAbsence.history;
    assert.ok(Array.isArray(history));
    assert.equal(history.length, 2, 'El historial debe conservar exactamente 2 entradas (confirmación + revocación)');

    // Entrada 1: Confirmación original
    assert.equal(history[0].action, 'confirmed');
    assert.equal(history[0].reason, 'Falta injustificada al llamado a pista');
    assert.equal(history[0].userId, 'usr-admin');
    assert.ok(history[0].timestamp);

    // Entrada 2: Revocación
    assert.equal(history[1].action, 'revoked');
    assert.equal(history[1].reason, 'Comisario verificó confusión de horario en llamado; se reprograma presentación');
    assert.equal(history[1].userId, 'usr-admin');
    assert.ok(history[1].timestamp);
  });

  // --------------------------------------------------------------------------
  // 4. Compatibilidad con datos históricos
  // --------------------------------------------------------------------------
  it('4.1 Participante con didNotShow: true histórico sin officialAbsence es reconocido como ausente sin conversión destructiva', () => {
    const historicalDancer: Dancer = {
      id: 'dan-old',
      bibNumber: '999',
      name: 'Viejo Ausente',
      categoryId: 'cat-salsa',
      modalityId: 'mod-sal-1',
      didNotShow: true,
    };

    assert.equal(
      isDancerOfficiallyAbsent(historicalDancer),
      true,
      'Bases históricas con didNotShow=true deben seguir considerándose ausentes'
    );
  });

  it('4.2 Participante normal sin didNotShow no es ausente aunque existan notas individuales con didNotShow', () => {
    const activeDancer: Dancer = {
      id: 'dan-active',
      bibNumber: '500',
      name: 'Bailarín Activo',
      categoryId: 'cat-salsa',
      modalityId: 'mod-sal-1',
      didNotShow: false,
    };

    assert.equal(
      isDancerOfficiallyAbsent(activeDancer),
      false,
      'Participante sin confirmación oficial no es ausente'
    );
  });
});
