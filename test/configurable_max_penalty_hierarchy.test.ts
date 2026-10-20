import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { createApp, ServerDatabaseState } from '../server.ts';
import {
  getEffectiveMaxPenalty,
  getEffectiveMinScore,
  Dancer,
  ScoreSubmission,
} from '../src/types/scoring.ts';
import {
  validatePenalty,
  validatePenaltyWithNet,
  parsePenaltyDecimal,
  validateMaxPenaltyConfig,
  hasMaxTwoDecimals,
  MIN_PENALTY,
} from '../src/utils/numberParser.ts';



describe('Límite Máximo de Penalización Configurable por Jerarquía', () => {
  let server: http.Server;
  let baseUrl: string;
  const tempDbPath = path.join(
    os.tmpdir(),
    `test_max_penalty_temp_db_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
  );

  const testDancers: Dancer[] = [
    {
      id: 'dan-mod-a2',
      bibNumber: '201',
      name: 'Pareja Modality A2 (Max 1.00)',
      categoryId: 'cat-a',
      modalityId: 'mod-a2',
    },
    {
      id: 'dan-mod-a1',
      bibNumber: '202',
      name: 'Pareja Modality A1 (Hereda Cat 2.00)',
      categoryId: 'cat-a',
      modalityId: 'mod-a1',
    },
    {
      id: 'dan-cat-b',
      bibNumber: '203',
      name: 'Pareja Cat B (Hereda Comp 3.00)',
      categoryId: 'cat-b',
      modalityId: 'mod-b1',
    },
  ];

  let adminCookie: string;
  let judge1Cookie: string;

  async function login(user: string, pass: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: user, password: pass }),
    });
    assert.equal(res.status, 200, `Login de ${user} falló`);
    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie, 'set-cookie ausente');
    return setCookie.split(';')[0];
  }

  before(async () => {
    const initialTestState = {
      competition: {
        name: 'Competencia Test Penalizaciones',
        minScore: 5.0,
        maxScore: 10.0,
        maxPenalty: 3.0, // Nivel 3: Competencia = 3.00
      },
      categories: [
        {
          id: 'cat-a',
          name: 'Categoría A (Override 2.00)',
          order: 1,
          maxPenalty: 2.0, // Nivel 2: Categoría = 2.00
          modalities: [
            {
              id: 'mod-a1',
              categoryId: 'cat-a',
              name: 'Modalidad A1 (Sin override, hereda Cat)',
              order: 1,
              assignedJudgeIds: ['usr-juez-1'],
              // Sin maxPenalty -> debe heredar 2.00 de cat-a
            },
            {
              id: 'mod-a2',
              categoryId: 'cat-a',
              name: 'Modalidad A2 (Override 1.00)',
              order: 2,
              assignedJudgeIds: ['usr-juez-1'],
              maxPenalty: 1.0, // Nivel 1: Modalidad = 1.00
            },
          ],
        },
        {
          id: 'cat-b',
          name: 'Categoría B (Sin override, hereda Comp 3.00)',
          order: 2,
          // Sin maxPenalty -> debe heredar 3.00 de competition
          modalities: [
            {
              id: 'mod-b1',
              categoryId: 'cat-b',
              name: 'Modalidad B1 (Hereda Comp)',
              order: 1,
              assignedJudgeIds: ['usr-juez-1'],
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
      auditLog: [],
      processedOperations: {},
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

    adminCookie = await login('admin', 'admin');
    judge1Cookie = await login('juez1', 'juez1');
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (fs.existsSync(tempDbPath)) {
      try {
        fs.unlinkSync(tempDbPath);
      } catch {}
    }
  });

  describe('1. Resolución pura de dominio getEffectiveMaxPenalty', () => {
    it('hereda el valor predeterminado documentado (3.00) cuando no hay nada configurado', () => {
      assert.equal(getEffectiveMaxPenalty(null, null, null), 3.0);
      assert.equal(getEffectiveMaxPenalty({}, {}, {}), 3.0);
      assert.equal(getEffectiveMaxPenalty(undefined, undefined, undefined), 3.0);
    });

    it('adopta el límite configurado a nivel de competencia si categoría y modalidad no lo definen', () => {
      const comp = { maxPenalty: 2.5 };
      assert.equal(getEffectiveMaxPenalty(comp, null, null), 2.5);
      assert.equal(getEffectiveMaxPenalty({ competition: comp }, null, null), 2.5);
    });

    it('el override de categoría prevalece sobre la competencia', () => {
      const comp = { maxPenalty: 3.0 };
      const cat = { maxPenalty: 2.0 };
      assert.equal(getEffectiveMaxPenalty(comp, cat, null), 2.0);
    });

    it('el override de modalidad prevalece sobre categoría y competencia', () => {
      const comp = { maxPenalty: 3.0 };
      const cat = { maxPenalty: 2.0 };
      const mod = { maxPenalty: 1.0 };
      assert.equal(getEffectiveMaxPenalty(comp, cat, mod), 1.0);
    });

    it('acepta 0.00 como límite válido no negativo (deshabilitación de penalizaciones)', () => {
      const comp = { maxPenalty: 3.0 };
      const cat = { maxPenalty: 0.0 };
      assert.equal(getEffectiveMaxPenalty(comp, cat, null), 0.0);

      const modZero = { maxPenalty: 0.0 };
      assert.equal(getEffectiveMaxPenalty(comp, { maxPenalty: 2.0 }, modZero), 0.0);
    });

    it('quitar el override (null o undefined) vuelve a heredar del nivel superior', () => {
      const comp = { maxPenalty: 3.0 };
      const cat = { maxPenalty: 2.0 };
      const modCleared: { maxPenalty?: number | null } = { maxPenalty: undefined };
      assert.equal(getEffectiveMaxPenalty(comp, cat, modCleared), 2.0);

      const catCleared: { maxPenalty?: number | null } = { maxPenalty: null };
      assert.equal(getEffectiveMaxPenalty(comp, catCleared, null), 3.0);
    });
  });

  describe('2. Validadores cliente, parsePenaltyDecimal y validateMaxPenaltyConfig', () => {
    it('parsePenaltyDecimal rechaza 0.345 y más de dos decimales sin redondear a 0.35', () => {
      const resDot = parsePenaltyDecimal('0.345');
      assert.equal(resDot.value, null);
      assert.match(resDot.error!, /más de dos decimales/);

      const resComma = parsePenaltyDecimal('0,345');
      assert.equal(resComma.value, null);
      assert.match(resComma.error!, /más de dos decimales/);

      const resNum = parsePenaltyDecimal(0.345);
      assert.equal(resNum.value, null);
      assert.match(resNum.error!, /más de dos decimales/);
    });

    it('parsePenaltyDecimal acepta coma decimal válida como 0,35 y enteros', () => {
      const commaRes = parsePenaltyDecimal('0,35');
      assert.equal(commaRes.value, 0.35);
      assert.equal(commaRes.error, undefined);

      const dotRes = parsePenaltyDecimal('0.30');
      assert.equal(dotRes.value, 0.3);

      const zeroRes = parsePenaltyDecimal('0,00');
      assert.equal(zeroRes.value, 0);

      const emptyRes = parsePenaltyDecimal('');
      assert.equal(emptyRes.value, null);
      assert.equal(emptyRes.error, undefined);
    });

    it('validateMaxPenaltyConfig acepta 0.00 (deshabilitado) y >= 0.30, rechazando 0.01 a 0.29', () => {
      // 0.00 deshabilitado
      assert.equal(validateMaxPenaltyConfig(0.0).valid, true);

      // >= 0.30 permitido
      assert.equal(validateMaxPenaltyConfig(0.3).valid, true);
      assert.equal(validateMaxPenaltyConfig(2.5).valid, true);

      // 0.01 a 0.29 rechazados como configuración inválida
      const belowMin1 = validateMaxPenaltyConfig(0.01);
      assert.equal(belowMin1.valid, false);
      assert.match(belowMin1.error!, /0\.00 \(deshabilitado\) o al menos 0\.30/);

      const belowMin2 = validateMaxPenaltyConfig(0.2);
      assert.equal(belowMin2.valid, false);
      assert.match(belowMin2.error!, /0\.00 \(deshabilitado\) o al menos 0\.30/);

      const belowMin3 = validateMaxPenaltyConfig(0.29);
      assert.equal(belowMin3.valid, false);
      assert.match(belowMin3.error!, /0\.00 \(deshabilitado\) o al menos 0\.30/);

      // Negativo o más de 2 decimales rechazados
      assert.equal(validateMaxPenaltyConfig(-1.0).valid, false);
      assert.equal(validateMaxPenaltyConfig(0.345).valid, false);

      // null o undefined aceptados (herencia)
      assert.equal(validateMaxPenaltyConfig(null).valid, true);
      assert.equal(validateMaxPenaltyConfig(undefined).valid, true);
    });

    it('validatePenalty valida contra maxPenalty y maneja 0.00 (deshabilitado)', () => {
      assert.equal(validatePenalty(1.0, 1.0).valid, true);
      assert.equal(validatePenalty(1.05, 1.0).valid, false);
      assert.equal(validatePenalty(0, 1.0).valid, true);
      assert.equal(validatePenalty(-0.1, 1.0).valid, false);

      // Con límite 0.00: 0 es válido, notas positivas deshabilitadas
      assert.equal(validatePenalty(0, 0).valid, true);
      const disRes = validatePenalty(0.3, 0);
      assert.equal(disRes.valid, false);
      assert.match(disRes.error!, /deshabilitadas/);

      // Con límite 0.30: 0.30 válido, 0.35 excede, 0.20 inferior al mínimo
      assert.equal(validatePenalty(0.3, 0.3).valid, true);
      const exRes = validatePenalty(0.35, 0.3);
      assert.equal(exRes.valid, false);
      assert.match(exRes.error!, /máxima es 0\.30/);

      const minRes = validatePenalty(0.2, 0.3);
      assert.equal(minRes.valid, false);
      assert.match(minRes.error!, /mínima es 0\.30/);
    });

    it('validatePenaltyWithNet rechaza si excede maxPenalty o reduce nota bajo minScore', () => {
      // Base 7.00, min 5.00, maxPenalty 1.00:
      const ok = validatePenaltyWithNet(1.0, 7.0, 5.0, 1.0);
      assert.equal(ok.valid, true);
      assert.equal(ok.net, 6.0);

      const exceedsMax = validatePenaltyWithNet(1.2, 7.0, 5.0, 1.0);
      assert.equal(exceedsMax.valid, false);
      assert.match(exceedsMax.error!, /máxima es 1.00/);

      // Base 5.50, min 5.00, maxPenalty 2.00, penalty 0.60 -> net 4.90 < 5.00
      const belowMin = validatePenaltyWithNet(0.6, 5.5, 5.0, 2.0);
      assert.equal(belowMin.valid, false);
      assert.match(belowMin.error!, /por debajo del mínimo/);

      // Exactamente igual al mínimo (5.50 - 0.50 = 5.00)
      const exactMin = validatePenaltyWithNet(0.5, 5.5, 5.0, 2.0);
      assert.equal(exactMin.valid, true);
      assert.equal(exactMin.net, 5.0);
    });
  });

  describe('3. Enforzamiento del Servidor en POST /api/scores (Jerarquía Comp 3.00, Cat 2.00, Mod 1.00)', () => {
    it('modalidad A2 con override 1.00: acepta penalización igual a 1.00 respetando nota mínima', async () => {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-mod-a2',
          criteriaScores: { 'crit-1': 8.0, 'crit-2': 8.0 },
          penalty: 1.0,
          penaltyReason: 'Falta técnica',
          totalCriteria: 8.0,
          finalScore: 7.0,
        }),
      });

      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.score.penalty, 1.0);
      assert.equal(data.score.finalScore, 7.0);
    });

    it('modalidad A2 con override 1.00: rechaza con 400 penalización 1.10 (superior al límite)', async () => {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-mod-a2',
          criteriaScores: { 'crit-1': 8.0, 'crit-2': 8.0 },
          penalty: 1.1,
          penaltyReason: 'Falta grave',
          totalCriteria: 8.0,
          finalScore: 6.9,
        }),
      });

      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /supera el límite máximo permitido \(1\.00\)/);
    });

    it('modalidad A1 sin override hereda 2.00 de categoría: acepta 2.00 y rechaza 2.10', async () => {
      // 2.00 aceptada (8.00 - 2.00 = 6.00 >= 5.00):
      const resOk = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-mod-a1',
          criteriaScores: { 'crit-1': 8.0, 'crit-2': 8.0 },
          penalty: 2.0,
          penaltyReason: 'Deducción categoría',
          totalCriteria: 8.0,
          finalScore: 6.0,
        }),
      });
      assert.equal(resOk.status, 200);

      // 2.10 rechazada con 400:
      const resFail = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-mod-a1',
          criteriaScores: { 'crit-1': 8.0, 'crit-2': 8.0 },
          penalty: 2.1,
          penaltyReason: 'Deducción excesiva',
          totalCriteria: 8.0,
          finalScore: 5.9,
        }),
      });
      assert.equal(resFail.status, 400);
      const dataFail = await resFail.json();
      assert.match(dataFail.error, /supera el límite máximo permitido \(2\.00\)/);
    });

    it('categoría B sin override hereda 3.00 de competencia: acepta 3.00 y rechaza 3.10', async () => {
      // 3.00 aceptada (8.50 - 3.00 = 5.50 >= 5.00):
      const resOk = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-cat-b',
          criteriaScores: { 'crit-1': 8.5, 'crit-2': 8.5 },
          penalty: 3.0,
          penaltyReason: 'Penalización competencia',
          totalCriteria: 8.5,
          finalScore: 5.5,
        }),
      });
      assert.equal(resOk.status, 200);

      // 3.10 rechazada con 400:
      const resFail = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-cat-b',
          criteriaScores: { 'crit-1': 8.5, 'crit-2': 8.5 },
          penalty: 3.1,
          penaltyReason: 'Excede límite competencia',
          totalCriteria: 8.5,
          finalScore: 5.4,
        }),
      });
      assert.equal(resFail.status, 400);
      const dataFail = await resFail.json();
      assert.match(dataFail.error, /supera el límite máximo permitido \(3\.00\)/);
    });

    it('rechaza penalización negativa con HTTP 400', async () => {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-cat-b',
          criteriaScores: { 'crit-1': 8.0 },
          penalty: -0.5,
        }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /no puede ser un valor negativo/);
    });

    it('rechaza penalización con más de dos decimales con HTTP 400 sin redondear silenciosamente', async () => {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-cat-b',
          criteriaScores: { 'crit-1': 8.0 },
          penalty: 0.345,
        }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /no puede tener más de dos decimales/);
    });

    it('rechaza penalización positiva inferior a 0.30 con HTTP 400', async () => {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-cat-b',
          criteriaScores: { 'crit-1': 8.0 },
          penalty: 0.2,
        }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /penalización mínima es 0\.30/);
    });

    it('acepta penalización mínima exacta de 0.30 con HTTP 200', async () => {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-cat-b',
          criteriaScores: { 'crit-1': 8.0, 'crit-2': 8.0 },
          penalty: 0.3,
          penaltyReason: 'Tiempo leve',
        }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.score.penalty, 0.3);
      assert.equal(data.score.finalScore, 7.7);
    });

    it('conserva la regla de nota mínima: acepta si nota neta es exactamente igual al mínimo', async () => {
      // Criterio 6.00, penalización 1.00 (máximo de mod-a2), nota neta 5.00 === minScore 5.00:
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-mod-a2',
          criteriaScores: { 'crit-1': 6.0, 'crit-2': 6.0 },
          penalty: 1.0,
          penaltyReason: 'Exacto al mínimo',
          totalCriteria: 6.0,
          finalScore: 5.0,
        }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.score.finalScore, 5.0);
    });

    it('conserva la regla de nota mínima: rechaza con 400 si nota neta queda por debajo del mínimo', async () => {
      // Criterio 5.50, penalización 0.60 (permitida por mod-a2 que tiene límite 1.00),
      // pero neta 4.90 < 5.00 -> rechazada con 400:
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-mod-a2',
          criteriaScores: { 'crit-1': 5.5, 'crit-2': 5.5 },
          penalty: 0.6,
          penaltyReason: 'Reduce bajo mínimo',
          totalCriteria: 5.5,
          finalScore: 4.9,
        }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /reduce la nota por debajo del mínimo configurado/);
    });
  });

  describe('4. Quitar override y volver a heredar del nivel superior', () => {
    it('quitar el override en modalidad A2 permite que herede el límite de categoría (2.00)', async () => {
      // Obtener categorías actuales
      const stateRes = await fetch(`${baseUrl}/api/state`, {
        headers: { Cookie: adminCookie },
      });
      const state = await stateRes.json();
      const updatedCats = state.categories.map((c: any) => {
        if (c.id === 'cat-a') {
          return {
            ...c,
            modalities: c.modalities.map((m: any) => {
              if (m.id === 'mod-a2') {
                const { maxPenalty, ...rest } = m;
                return rest; // Override eliminado
              }
              return m;
            }),
          };
        }
        return c;
      });

      // Actualizar via PUT /api/categories
      const putRes = await fetch(`${baseUrl}/api/categories`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ categories: updatedCats }),
      });
      assert.equal(putRes.status, 200);

      // Ahora modalidad A2 debe permitir 1.50 (antes fallaba porque el límite era 1.00, ahora hereda 2.00)
      const scoreRes = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-mod-a2',
          criteriaScores: { 'crit-1': 8.0, 'crit-2': 8.0 },
          penalty: 1.5,
          penaltyReason: 'Aceptado por herencia de categoría 2.00',
          totalCriteria: 8.0,
          finalScore: 6.5,
        }),
      });
      assert.equal(scoreRes.status, 200);
      const scoreData = await scoreRes.json();
      assert.equal(scoreData.score.penalty, 1.5);
    });
  });

  describe('5. Endpoints Administrativos y PUT /api/scores/:id', () => {
    it('corrección administrativa rechaza penalizaciones que excedan el límite efectivo', async () => {
      // Intentar corrección administrativa con penalización 2.50 para dan-mod-a1 (límite 2.00)
      const res = await fetch(`${baseUrl}/api/scores/administrative-correction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          dancerId: 'dan-mod-a1',
          judgeId: 'usr-juez-1',
          criteriaScores: { 'crit-1': 8.0 },
          penalty: 2.5,
          reason: 'Corrección con penalización excesiva',
        }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /supera el límite máximo permitido \(2\.00\)/);
    });

    it('PUT /api/scores/:id rechaza penalización que exceda el límite efectivo', async () => {
      // Buscar la nota existente de dan-cat-b (límite 3.00)
      const stateRes = await fetch(`${baseUrl}/api/state`, {
        headers: { Cookie: adminCookie },
      });
      const state = await stateRes.json();
      const existingScore = state.scores.find((s: any) => s.dancerId === 'dan-cat-b');
      assert.ok(existingScore);

      const res = await fetch(`${baseUrl}/api/scores/${existingScore.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          penalty: 3.5, // Excede 3.00
          reason: 'Ajuste excesivo',
        }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /supera el límite máximo permitido \(3\.00\)/);
    });
  });

  describe('6. Validación en Configuración de Competencia y Categorías', () => {
    it('PUT /api/competition rechaza maxPenalty negativo o con más de 2 decimales', async () => {
      const resNeg = await fetch(`${baseUrl}/api/competition`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ maxPenalty: -1.0 }),
      });
      assert.equal(resNeg.status, 400);

      const resDec = await fetch(`${baseUrl}/api/competition`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ maxPenalty: 0.345 }),
      });
      assert.equal(resDec.status, 400);
      const decData = await resDec.json();
      assert.match(decData.error, /más de dos decimales/);
    });

    it('PUT /api/competition rechaza valores entre 0.01 y 0.29, y acepta 0.00 y 0.30', async () => {
      // Rechaza 0.20 (entre 0.01 y 0.29)
      const resInvalid = await fetch(`${baseUrl}/api/competition`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ maxPenalty: 0.2 }),
      });
      assert.equal(resInvalid.status, 400);
      const invData = await resInvalid.json();
      assert.match(invData.error, /0\.00 \(deshabilitado\) o al menos 0\.30/);

      // Acepta 0.00 (deshabilitar penalizaciones)
      const resZero = await fetch(`${baseUrl}/api/competition`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ maxPenalty: 0.0 }),
      });
      assert.equal(resZero.status, 200);

      // Acepta 0.30 (penalización mínima)
      const resMin = await fetch(`${baseUrl}/api/competition`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ maxPenalty: 0.3 }),
      });
      assert.equal(resMin.status, 200);

      // Restaurar a 3.00
      await fetch(`${baseUrl}/api/competition`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ maxPenalty: 3.0 }),
      });
    });

    it('PUT /api/categories rechaza maxPenalty no numérico, negativo, entre 0.01 y 0.29 o > 2 decimales', async () => {
      const stateRes = await fetch(`${baseUrl}/api/state`, {
        headers: { Cookie: adminCookie },
      });
      const state = await stateRes.json();

      // Negativo en categoría
      const invalidCatsNeg = JSON.parse(JSON.stringify(state.categories));
      invalidCatsNeg[0].maxPenalty = -0.5;
      const resNeg = await fetch(`${baseUrl}/api/categories`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ categories: invalidCatsNeg }),
      });
      assert.equal(resNeg.status, 400);
      const dataNeg = await resNeg.json();
      assert.match(dataNeg.error, /negativo/);

      // Entre 0.01 y 0.29 en categoría (0.15)
      const invalidCatsRange = JSON.parse(JSON.stringify(state.categories));
      invalidCatsRange[0].maxPenalty = 0.15;
      const resRange = await fetch(`${baseUrl}/api/categories`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ categories: invalidCatsRange }),
      });
      assert.equal(resRange.status, 400);
      const dataRange = await resRange.json();
      assert.match(dataRange.error, /0\.00 \(deshabilitado\) o al menos 0\.30/);

      // Entre 0.01 y 0.29 en modalidad (0.25)
      const invalidModsRange = JSON.parse(JSON.stringify(state.categories));
      invalidModsRange[0].modalities[0].maxPenalty = 0.25;
      const resModRange = await fetch(`${baseUrl}/api/categories`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ categories: invalidModsRange }),
      });
      assert.equal(resModRange.status, 400);
      const dataModRange = await resModRange.json();
      assert.match(dataModRange.error, /0\.00 \(deshabilitado\) o al menos 0\.30/);

      // Más de 2 decimales en modalidad (0.345)
      const invalidModsDec = JSON.parse(JSON.stringify(state.categories));
      invalidModsDec[0].modalities[0].maxPenalty = 0.345;
      const resModDec = await fetch(`${baseUrl}/api/categories`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ categories: invalidModsDec }),
      });
      assert.equal(resModDec.status, 400);
      const dataModDec = await resModDec.json();
      assert.match(dataModDec.error, /más de dos decimales/);
    });
  });

  describe('7. Efecto de límite 0.00 (deshabilitado) y 0.30 en calificaciones reales', () => {
    it('modalidad con maxPenalty 0.00 acepta penalización 0.00 y rechaza cualquier positiva', async () => {
      const stateRes = await fetch(`${baseUrl}/api/state`, {
        headers: { Cookie: adminCookie },
      });
      const state = await stateRes.json();

      // Configurar mod-a2 con maxPenalty 0.00
      const cats = JSON.parse(JSON.stringify(state.categories));
      cats[0].modalities[1].maxPenalty = 0.0;
      const updateRes = await fetch(`${baseUrl}/api/categories`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ categories: cats }),
      });
      assert.equal(updateRes.status, 200);

      // Penalización 0.00 es aceptada
      const resOk = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-mod-a2',
          criteriaScores: { 'crit-1': 8.0, 'crit-2': 8.0 },
          penalty: 0.0,
          totalCriteria: 8.0,
          finalScore: 8.0,
        }),
      });
      assert.equal(resOk.status, 200);

      // Penalización positiva (0.30) es rechazada porque las penalizaciones están deshabilitadas
      const resFail = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: judge1Cookie },
        body: JSON.stringify({
          dancerId: 'dan-mod-a2',
          criteriaScores: { 'crit-1': 8.0, 'crit-2': 8.0 },
          penalty: 0.3,
          totalCriteria: 8.0,
          finalScore: 7.7,
        }),
      });
      assert.equal(resFail.status, 400);
      const failData = await resFail.json();
      assert.match(failData.error, /deshabilitadas/);
    });
  });
});
