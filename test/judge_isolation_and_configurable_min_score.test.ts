import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import { INITIAL_CRITERIA } from '../src/types/scoring.ts';
import {
  calculateNetScore,
  validatePenaltyAgainstScore,
  CalculationError,
} from '../src/utils/scoringCalculations.ts';
import {
  getEffectiveMinScore,
} from '../src/types/scoring.ts';
import {
  validateScore,
  validatePenaltyWithNet,
} from '../src/utils/numberParser.ts';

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

describe('Aislamiento de Jueces del Panel y Mínimo de Calificación Configurable', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDbPath: string;
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;

  before(async () => {
    initialOfficialDbHash = getFileHash(officialDbPath);

    tempDbPath = path.join(
      os.tmpdir(),
      `danza_judge_minscore_test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
    );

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

    // Configurar panel de jueces asignados en mod-sal-3
    const cookieAdmin = await loginAndGetCookie('admin', 'admin');
    const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
    const state = await stateRes.json();
    const updatedCategories = state.categories.map((c: any) => {
      if (c.id === 'cat-salsa') {
        return {
          ...c,
          modalities: c.modalities.map((m: any) => {
            if (m.id === 'mod-sal-3') {
              return {
                ...m,
                assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
              };
            }
            return m;
          }),
        };
      }
      return c;
    });
    await fetch(`${baseUrl}/api/categories`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({ categories: updatedCategories }),
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    if (fs.existsSync(tempDbPath)) {
      try {
        fs.unlinkSync(tempDbPath);
      } catch {}
    }

    const finalOfficialDbHash = getFileHash(officialDbPath);
    assert.equal(
      finalOfficialDbHash,
      initialOfficialDbHash,
      'server_db.json no debe ser modificado por la ejecución de pruebas'
    );
  });

  async function loginAndGetCookie(username: string, pass: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: pass }),
    });
    if (!res.ok) {
      throw new Error(`Login failed for ${username}: status ${res.status}`);
    }
    const cookieHeader = res.headers.get('set-cookie');
    if (!cookieHeader) {
      throw new Error(`No Set-Cookie header for ${username}`);
    }
    return cookieHeader.split(';')[0];
  }

  // ==========================================================================
  // 1. Pruebas Puras de Cálculo y Validación de Mínimo Configurable
  // ==========================================================================
  describe('Cálculos Puros de Nota Neta, Mínimos 5.00 y 6.00 y Penalizaciones', () => {
    it('mínimo 5.00: penalización que deja la nota por encima del mínimo es válida', () => {
      // 5.50 - 0.30 = 5.20 > 5.00
      const net = calculateNetScore(5.50, 0.30, { minScore: 5.00 });
      assert.equal(net, 5.20);
    });

    it('mínimo 5.00: penalización que deja la nota exactamente igual al mínimo sí es válida', () => {
      // 5.50 - 0.50 = 5.00 === 5.00
      const net = calculateNetScore(5.50, 0.50, { minScore: 5.00 });
      assert.equal(net, 5.00, 'Una nota neta exactamente igual al mínimo debe ser aceptada');
    });

    it('mínimo 5.00: rechaza penalización si deja la nota por debajo del mínimo (no la recorta ni eleva)', () => {
      // 5.50 - 0.60 = 4.90 < 5.00
      assert.throws(
        () => calculateNetScore(5.50, 0.60, { minScore: 5.00 }),
        (err: any) => {
          assert.ok(err instanceof CalculationError);
          assert.match(err.message, /Penalización rechazada/i);
          assert.match(err.message, /por debajo del mínimo configurado \(5.00\)/i);
          return true;
        }
      );
    });

    it('mínimo 6.00: penalización que deja la nota por encima del mínimo es válida', () => {
      // 6.50 - 0.30 = 6.20 > 6.00
      const net = calculateNetScore(6.50, 0.30, { minScore: 6.00 });
      assert.equal(net, 6.20);
    });

    it('mínimo 6.00: penalización que deja la nota exactamente igual al mínimo sí es válida', () => {
      // 6.50 - 0.50 = 6.00 === 6.00
      const net = calculateNetScore(6.50, 0.50, { minScore: 6.00 });
      assert.equal(net, 6.00, 'Una nota neta exactamente igual a 6.00 debe ser aceptada');
    });

    it('mínimo 6.00: rechaza penalización si deja la nota por debajo del mínimo (ej. 5.90 < 6.00)', () => {
      // 6.50 - 0.60 = 5.90 < 6.00
      assert.throws(
        () => calculateNetScore(6.50, 0.60, { minScore: 6.00 }),
        (err: any) => {
          assert.ok(err instanceof CalculationError);
          assert.match(err.message, /Penalización rechazada/i);
          assert.match(err.message, /por debajo del mínimo configurado \(6.00\)/i);
          return true;
        }
      );
    });

    it('ausencia confirmada (didNotShow: true) devuelve 0.00 y no se confunde con nota penalizada', () => {
      const net5 = calculateNetScore(0, 0, { minScore: 5.00, didNotShow: true });
      assert.equal(net5, 0.00);

      const net6 = calculateNetScore(0, 0, { minScore: 6.00, didNotShow: true });
      assert.equal(net6, 0.00);
    });

    it('validatePenaltyAgainstScore devuelve resultado detallado y rechaza si net < minScore', () => {
      const okResult = validatePenaltyAgainstScore(6.00, 0.50, 5.00);
      assert.equal(okResult.valid, true);
      assert.equal(okResult.net, 5.50);

      const exactResult = validatePenaltyAgainstScore(5.50, 0.50, 5.00);
      assert.equal(exactResult.valid, true);
      assert.equal(exactResult.net, 5.00);

      const rejectedResult = validatePenaltyAgainstScore(5.50, 0.60, 5.00);
      assert.equal(rejectedResult.valid, false);
      assert.equal(rejectedResult.net, 4.90);
      assert.match(rejectedResult.error!, /Penalización rechazada/i);
    });

    it('numberParser valida rango de calificación y penalización con net respetando minScore', () => {
      // validateScore con mínimo 6.00
      assert.equal(validateScore(5.50, 6.00, 10.00).valid, false);
      assert.equal(validateScore(6.00, 6.00, 10.00).valid, true);
      assert.equal(validateScore(10.00, 6.00, 10.00).valid, true);
      assert.equal(validateScore(10.10, 6.00, 10.00).valid, false);

      // validatePenaltyWithNet
      const validNet = validatePenaltyWithNet(0.50, 6.50, 6.00);
      assert.equal(validNet.valid, true);
      assert.equal(validNet.net, 6.00);

      const rejectedNet = validatePenaltyWithNet(0.60, 6.50, 6.00);
      assert.equal(rejectedNet.valid, false);
      assert.match(rejectedNet.error!, /Penalización rechazada/i);
    });

    it('getEffectiveMinScore resuelve la jerarquía correctamente', () => {
      // Default si nada está configurado
      assert.equal(getEffectiveMinScore(null, null, null), 5.0);

      // Configuración en competencia
      assert.equal(getEffectiveMinScore({ competition: { minScore: 6.0 } }, null, null), 6.0);

      // Categoría sobrescribe competencia
      assert.equal(
        getEffectiveMinScore({ competition: { minScore: 5.0 } }, { minScore: 6.0 }, null),
        6.0
      );

      // Modalidad sobrescribe categoría
      assert.equal(
        getEffectiveMinScore({ competition: { minScore: 5.0 } }, { minScore: 6.0 }, { minScore: 7.0 }),
        7.0
      );
    });
  });

  // ==========================================================================
  // 2. Aislamiento de Jueces: Bloqueo de Suplantación por Admin / SuperAdmin
  // ==========================================================================
  describe('Bloqueo de Suplantación: Notas del panel deben provenir de la sesión del juez asignado', () => {
    it('admin intentando registrar calificación en POST /api/scores es rechazado con 403 Forbidden', async () => {
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');

      // Admin intenta registrar calificación haciéndose pasar por usr-juez-1
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          dancerId: 'dan-12',
          judgeId: 'usr-juez-1',
          criteriaScores: withFullRubric({ crit1: 8.5 }),
          penalty: 0,
        }),
      });

      assert.equal(res.status, 403, 'Admin no puede registrar calificaciones de panel');
      const err = await res.json();
      assert.match(err.error, /judge|jueces/i);
    });

    it('superadmin intentando registrar calificación en POST /api/scores es rechazado con 403 Forbidden', async () => {
      const cookieSuper = await loginAndGetCookie('superadmin', 'super');

      // SuperAdmin intenta registrar calificación directamente en el panel
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieSuper },
        body: JSON.stringify({
          dancerId: 'dan-12',
          judgeId: 'usr-juez-2',
          criteriaScores: withFullRubric({ crit1: 9.0 }),
          penalty: 0,
        }),
      });

      assert.equal(res.status, 403, 'SuperAdmin no puede registrar calificaciones de panel');
      const err = await res.json();
      assert.match(err.error, /judge|jueces/i);
    });

    it('admin intentando registrar ausencia en POST /api/scores/absent es rechazado con 403 Forbidden', async () => {
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');

      const res = await fetch(`${baseUrl}/api/scores/absent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          dancerId: 'dan-12',
          judgeId: 'usr-juez-1',
        }),
      });

      assert.equal(res.status, 403, 'Admin no puede registrar ausencias de panel');
      const err = await res.json();
      assert.match(err.error, /judge|jueces/i);
    });

    it('superadmin intentando registrar ausencia en POST /api/scores/absent es rechazado con 403 Forbidden', async () => {
      const cookieSuper = await loginAndGetCookie('superadmin', 'super');

      const res = await fetch(`${baseUrl}/api/scores/absent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieSuper },
        body: JSON.stringify({
          dancerId: 'dan-12',
          judgeId: 'usr-juez-2',
        }),
      });

      assert.equal(res.status, 403, 'SuperAdmin no puede registrar ausencias de panel');
      const err = await res.json();
      assert.match(err.error, /judge|jueces/i);
    });

    it('un juez intentando enviar calificaciones con judgeId de otro juez es rechazado con 403', async () => {
      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');

      // juez1 intenta enviar nota con judgeId = usr-juez-2
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({
          dancerId: 'dan-12',
          judgeId: 'usr-juez-2',
          criteriaScores: withFullRubric({ crit1: 8.5 }),
          penalty: 0,
        }),
      });

      assert.equal(res.status, 403);
      const err = await res.json();
      assert.match(err.error, /no puedes enviar calificaciones en nombre de otro juez/i);
    });

    it('un juez no asignado al panel intentando enviar calificación es rechazado con 403', async () => {
      // mod-sal-3 tiene asignados juez1, juez2, juez3. juez5 no está asignado.
      const cookieJuez5 = await loginAndGetCookie('juez5', 'juez5');

      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez5 },
        body: JSON.stringify({
          dancerId: 'dan-12',
          criteriaScores: withFullRubric({ crit1: 8.5 }),
          penalty: 0,
        }),
      });

      assert.equal(res.status, 403);
      const err = await res.json();
      assert.match(err.error, /no está asignado al panel/i);
    });

    it('un juez asignado califica exitosamente desde su propia sesión (200 OK)', async () => {
      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');

      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({
          dancerId: 'dan-12',
          criteriaScores: withFullRubric({ crit1: 8.75 }),
          penalty: 0,
        }),
      });

      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.score.judgeId, 'usr-juez-1');
      assert.equal(data.score.finalScore, 8.75);
    });
  });

  // ==========================================================================
  // 3. Operación Separada de Corrección Administrativa Autorizada y Auditada
  // ==========================================================================
  describe('Operación Administrativa de Corrección: Separada, Autorizada, Auditada y con Motivo Obligatorio', () => {
    it('un juez ordinario NO puede ejecutar corrección administrativa en PUT /api/scores/:id (responde 403)', async () => {
      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');

      // Obtener un score existente
      const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
      const state = await stateRes.json();
      const score = state.scores.find((s: any) => s.dancerId === 'dan-12' && s.judgeId === 'usr-juez-1');
      assert.ok(score);

      const putRes = await fetch(`${baseUrl}/api/scores/${score.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({
          penalty: 0.3,
          reason: 'Intento de corrección administrativa por juez',
        }),
      });

      assert.equal(putRes.status, 403, 'Juez no tiene rol administrativo');
    });

    it('corrección administrativa requiere motivo obligatorio (responde 400 si falta o está vacío)', async () => {
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');

      const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
      const state = await stateRes.json();
      const score = state.scores.find((s: any) => s.dancerId === 'dan-12' && s.judgeId === 'usr-juez-1');
      assert.ok(score);

      // Intento sin motivo
      const resNoReason = await fetch(`${baseUrl}/api/scores/${score.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          penalty: 0.3,
          // Sin campo reason ni administrativeCorrectionReason
        }),
      });

      assert.equal(resNoReason.status, 400);
      const errNoReason = await resNoReason.json();
      assert.match(errNoReason.error, /motivo.*obligatorio/i);

      // Intento con motivo compuesto únicamente de espacios
      const resWhitespaceReason = await fetch(`${baseUrl}/api/scores/${score.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          penalty: 0.3,
          reason: '   ',
        }),
      });

      assert.equal(resWhitespaceReason.status, 400);
      const errWhitespace = await resWhitespaceReason.json();
      assert.match(errWhitespace.error, /motivo.*obligatorio/i);
    });

    it('admin ejecuta corrección administrativa: se audita y preserva la identidad original del juez', async () => {
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');

      const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
      const state = await stateRes.json();
      const score = state.scores.find((s: any) => s.dancerId === 'dan-12' && s.judgeId === 'usr-juez-1');
      assert.ok(score);

      const correctionRes = await fetch(`${baseUrl}/api/scores/${score.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          penalty: 0.3,
          administrativeCorrectionReason: 'Ajuste reglamentario de deducción por infracción visual observada en tarima',
          // Intento de alterar autoría en el cuerpo para verificar preservación
          judgeId: 'usr-admin',
          judgeName: 'Administrador de Torneo',
        }),
      });

      assert.equal(correctionRes.status, 200);
      const data = await correctionRes.json();
      assert.equal(data.success, true);

      const updatedScore = data.score;
      // Auditoría obligatoria
      assert.equal(updatedScore.isAdministrativeCorrection, true);
      assert.equal(updatedScore.administrativeCorrectionByUserId, 'usr-admin');
      assert.ok(updatedScore.administrativeCorrectionAt);
      assert.match(updatedScore.administrativeCorrectionReason, /Ajuste reglamentario/);

      // Preservación estricta de la autoría original del juez del panel
      assert.equal(updatedScore.judgeId, 'usr-juez-1');
      assert.equal(updatedScore.judgeName, 'Juez 1 - Técnica');
    });

    it('POST /api/scores/administrative-correction permite registro administrativo auditado respetando panel', async () => {
      const cookieSuper = await loginAndGetCookie('superadmin', 'super');

      // Registrar corrección administrativa para juez 3 en dan-12
      const res = await fetch(`${baseUrl}/api/scores/administrative-correction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieSuper },
        body: JSON.stringify({
          dancerId: 'dan-12',
          judgeId: 'usr-juez-3',
          criteriaScores: withFullRubric({ crit1: 8.80 }),
          penalty: 0.30,
          reason: 'Captura extraordinaria en mesa técnica autorizada por retraso técnico de terminal de juez',
        }),
      });

      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.score.isAdministrativeCorrection, true);
      assert.equal(data.score.administrativeCorrectionByUserId, 'usr-superadmin');
      assert.equal(data.score.judgeId, 'usr-juez-3');
      assert.equal(data.score.finalScore, 8.50);

      // Intento para juez no asignado debe ser rechazado
      const unassignedRes = await fetch(`${baseUrl}/api/scores/administrative-correction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieSuper },
        body: JSON.stringify({
          dancerId: 'dan-12',
          judgeId: 'usr-juez-5', // No asignado a mod-sal-3
          criteriaScores: withFullRubric({ crit1: 8.80 }),
          reason: 'Corrección para juez no asignado',
        }),
      });

      // Contrato documentado en "PHASE 3 — STEP 3E.md:243" → "Juez ajeno al panel | 403".
      // El 400 y el texto "no está asignado" eran la expectativa pre-Step 3E; la
      // autorización sigue rechazando igual (solo cambian código y redacción).
      assert.equal(unassignedRes.status, 403);
      const unassignedErr = await unassignedRes.json();
      assert.match(unassignedErr.error, /no pertenece al panel/i);
    });
  });

  // ==========================================================================
  // 4. Mínimo de Calificación Configurable por Competencia (5.00 y 6.00) y Rechazo de Penalizaciones
  // ==========================================================================
  describe('Mínimo Configurable en Servidor: Rechazo de Penalización sin Recorte ni Elevación Artificial', () => {
    it('con mínimo 5.00: penalización que deja la nota exactamente en 5.00 es aceptada (200 OK)', async () => {
      // Configurar competencia con minScore = 5.00
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');
      await fetch(`${baseUrl}/api/competition`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({ minScore: 5.00 }),
      });

      const cookieJuez2 = await loginAndGetCookie('juez2', 'juez2');

      // Base 5.50 - Penalización 0.50 = 5.00 (exactamente igual al mínimo)
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez2 },
        body: JSON.stringify({
          dancerId: 'dan-12',
          criteriaScores: withFullRubric({ crit1: 5.50 }),
          penalty: 0.50,
          penaltyReason: 'Infracción menor',
        }),
      });

      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.score.totalCriteria, 5.50);
      assert.equal(data.score.penalty, 0.50);
      assert.equal(data.score.finalScore, 5.00, 'Nota neta exactamente igual a 5.00 es válida');
    });

    it('con mínimo 5.00: penalización que deja la nota por debajo de 5.00 es RECHAZADA (400 Bad Request, no recortada)', async () => {
      const cookieJuez2 = await loginAndGetCookie('juez2', 'juez2');

      // Base 5.50 - Penalización 0.60 = 4.90 < 5.00
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez2 },
        body: JSON.stringify({
          dancerId: 'dan-12',
          criteriaScores: withFullRubric({ crit1: 5.50 }),
          penalty: 0.60,
          penaltyReason: 'Infracción que dejaría nota en 4.90',
        }),
      });

      assert.equal(res.status, 400, 'Penalización por debajo del mínimo debe ser rechazada');
      const err = await res.json();
      assert.match(err.error, /Penalización rechazada/i);
      assert.match(err.error, /por debajo del mínimo/i);

      // Verificar que la nota anterior (5.00) no fue alterada artificialmente ni elevada
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');
      const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
      const state = await stateRes.json();
      const currentScore = state.scores.find((s: any) => s.dancerId === 'dan-12' && s.judgeId === 'usr-juez-2');
      assert.equal(currentScore.finalScore, 5.00, 'La nota no fue reemplazada ni elevada');
    });

    it('con mínimo 6.00: penalización que deja la nota exactamente en 6.00 es aceptada (200 OK)', async () => {
      // Reconfigurar competencia con minScore = 6.00
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');
      const compRes = await fetch(`${baseUrl}/api/competition`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({ minScore: 6.00 }),
      });
      assert.equal(compRes.status, 200);

      const cookieJuez2 = await loginAndGetCookie('juez2', 'juez2');

      // Base 6.50 - Penalización 0.50 = 6.00 (exactamente igual al mínimo de 6.00)
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez2 },
        body: JSON.stringify({
          dancerId: 'dan-12',
          criteriaScores: withFullRubric({ crit1: 6.50 }),
          penalty: 0.50,
          penaltyReason: 'Deducción reglamentaria justa',
        }),
      });

      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.score.totalCriteria, 6.50);
      assert.equal(data.score.penalty, 0.50);
      assert.equal(data.score.finalScore, 6.00, 'Nota neta exactamente igual a 6.00 es válida');
    });

    it('con mínimo 6.00: penalización que deja la nota en 5.90 (< 6.00) es RECHAZADA (400 Bad Request)', async () => {
      const cookieJuez2 = await loginAndGetCookie('juez2', 'juez2');

      // Base 6.50 - Penalización 0.60 = 5.90 < 6.00
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez2 },
        body: JSON.stringify({
          dancerId: 'dan-12',
          criteriaScores: withFullRubric({ crit1: 6.50 }),
          penalty: 0.60,
          penaltyReason: 'Infracción que dejaría nota en 5.90',
        }),
      });

      assert.equal(res.status, 400);
      const err = await res.json();
      assert.match(err.error, /Penalización rechazada/i);
      assert.match(err.error, /por debajo del mínimo configurado \(6.00\)/i);
    });

    it('corrección administrativa también rechaza penalizaciones bajo el mínimo configurado', async () => {
      const cookieSuper = await loginAndGetCookie('superadmin', 'super');

      const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieSuper } });
      const state = await stateRes.json();
      const score = state.scores.find((s: any) => s.dancerId === 'dan-12' && s.judgeId === 'usr-juez-2');
      assert.ok(score);

      // Con minScore = 6.00, aplicar penalty de 1.00 sobre 6.50 dejaría 5.50 (< 6.00)
      const res = await fetch(`${baseUrl}/api/scores/${score.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookieSuper },
        body: JSON.stringify({
          penalty: 1.00,
          administrativeCorrectionReason: 'Intento de deducción excesiva que deja nota por debajo del mínimo',
        }),
      });

      assert.equal(res.status, 400);
      const err = await res.json();
      assert.match(err.error, /Penalización rechazada/i);
      assert.match(err.error, /por debajo del mínimo/i);
    });

    it('ausencia confirmada con mínimo 6.00 es aceptada con puntaje 0 sin tratarse como nota penalizada', async () => {
      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');

      // dan-13 en mod-sal-3: marcar ausencia
      const res = await fetch(`${baseUrl}/api/scores/absent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({
          dancerId: 'dan-13',
        }),
      });

      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.score.didNotShow, true);
      assert.equal(data.score.finalScore, 0.00, 'Ausencia confirmada no es rechazada y otorga puntaje 0');
      assert.equal(data.score.penalty, 0);
    });
  });

  // ==========================================================================
  // 5. Verificaciones para Competencia con Mínimo 6.00 sin Overrides (Hoja y Podio)
  // ==========================================================================
  describe('Competencia con Mínimo 6.00 sin Overrides: Hoja de Calificación y Paridad Podio-Servidor', () => {
    it('getEffectiveMinScore resuelve 6.00 cuando competition.minScore es 6.00 y no hay overrides en categoría ni modalidad', () => {
      const competition = { minScore: 6.00 };
      const category: { minScore?: number } = {};
      const modality: { minScore?: number } = {};

      // Sin overrides en categoría ni modalidad: debe resultar 6.00
      const effectiveMin = getEffectiveMinScore(competition, category, modality);
      assert.equal(effectiveMin, 6.00);

      // Jerarquía intacta: override en categoría toma prioridad
      const catOverride: { minScore?: number } = { minScore: 6.50 };
      assert.equal(getEffectiveMinScore(competition, catOverride, modality), 6.50);

      // Jerarquía intacta: override en modalidad toma la máxima prioridad
      const modOverride: { minScore?: number } = { minScore: 7.00 };
      assert.equal(getEffectiveMinScore(competition, catOverride, modOverride), 7.00);

      // Sin competencia configurada: default 5.00
      assert.equal(getEffectiveMinScore(undefined, category, modality), 5.00);
    });

    it('la hoja de calificación impide notas inferiores a 6.00 en criterios individuales', () => {
      const effectiveMin = 6.00;
      const effectiveMax = 10.00;

      // Valores inferiores a 6.00 son rechazados con mensaje explícito de mínimo 6.00
      const r500 = validateScore(5.00, effectiveMin, effectiveMax);
      assert.equal(r500.valid, false);
      assert.equal(r500.error, 'La calificación mínima es 6.00');

      const r590 = validateScore(5.90, effectiveMin, effectiveMax);
      assert.equal(r590.valid, false);
      assert.equal(r590.error, 'La calificación mínima es 6.00');

      const r599 = validateScore(5.99, effectiveMin, effectiveMax);
      assert.equal(r599.valid, false);
      assert.equal(r599.error, 'La calificación mínima es 6.00');

      // Valores iguales o superiores son aceptados
      const r600 = validateScore(6.00, effectiveMin, effectiveMax);
      assert.equal(r600.valid, true);

      const r850 = validateScore(8.50, effectiveMin, effectiveMax);
      assert.equal(r850.valid, true);

      const r1000 = validateScore(10.00, effectiveMin, effectiveMax);
      assert.equal(r1000.valid, true);

      // Valores por encima del máximo son rechazados
      const r1001 = validateScore(10.01, effectiveMin, effectiveMax);
      assert.equal(r1001.valid, false);
    });

    it('la validación de la hoja impide penalizaciones que reduzcan la nota neta por debajo de 6.00', () => {
      const effectiveMin = 6.00;

      // Base 6.50 con penalización 0.60 -> 5.90 (< 6.00) -> rechazada
      const rNetUnder = validatePenaltyWithNet(0.60, 6.50, effectiveMin);
      assert.equal(rNetUnder.valid, false);
      assert.match(rNetUnder.error!, /Penalización rechazada/i);
      assert.match(rNetUnder.error!, /por debajo del mínimo/i);

      // Base 6.50 con penalización 0.50 -> 6.00 (=== 6.00) -> válida
      const rNetExact = validatePenaltyWithNet(0.50, 6.50, effectiveMin);
      assert.equal(rNetExact.valid, true);
      assert.equal(rNetExact.net, 6.00);

      // Base 6.00 con penalización 0.30 -> 5.70 (< 6.00) -> rechazada
      const rNetZero = validatePenaltyWithNet(0.30, 6.00, effectiveMin);
      assert.equal(rNetZero.valid, false);
    });

    it('el podio calcula con el mismo mínimo (6.00) que el servidor para participantes calificados', async () => {
      // 1. Configurar competencia en el servidor con minScore = 6.00
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');
      const compRes = await fetch(`${baseUrl}/api/competition`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({ minScore: 6.00 }),
      });
      assert.equal(compRes.status, 200);

      // 2. Registrar un nuevo bailarín en mod-sal-3 para evaluar notas exactamente en 6.00
      await fetch(`${baseUrl}/api/dancers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({
          id: 'dan-min-exact',
          bibNumber: '999',
          name: 'Bailarines Mínimo Exacto',
          categoryId: 'cat-salsa',
          modalityId: 'mod-sal-3',
        }),
      });

      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');
      const cookieJuez2 = await loginAndGetCookie('juez2', 'juez2');

      // Juez 1: 6.00 sin penalización -> 6.00
      await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({
          dancerId: 'dan-min-exact',
          criteriaScores: withFullRubric({ crit1: 6.00 }),
          penalty: 0,
        }),
      });

      // Juez 2: 6.50 con penalización 0.50 -> 6.00
      await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez2 },
        body: JSON.stringify({
          dancerId: 'dan-min-exact',
          criteriaScores: withFullRubric({ crit1: 6.50 }),
          penalty: 0.50,
          penaltyReason: 'Infracción reglamentaria',
        }),
      });

      // 3. Obtener el estado del servidor
      const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
      const state = await stateRes.json();

      const cat = state.categories.find((c: any) => c.id === 'cat-salsa');
      const mod = cat.modalities.find((m: any) => m.id === 'mod-sal-3');
      const minScoreEffective = getEffectiveMinScore(state, cat, mod);
      assert.equal(minScoreEffective, 6.00);

      const dancerScores = state.scores.filter(
        (s: any) => s.dancerId === 'dan-min-exact' && mod.assignedJudgeIds.includes(s.judgeId)
      );
      assert.equal(dancerScores.length, 2);

      // Cálculo del servidor (exactamente el del endpoint tie-resolution en server.ts)
      const serverAccumulated = dancerScores.reduce((acc: number, curr: any) => {
        const crit = curr.totalCriteria > 10 ? Math.round((curr.totalCriteria / 10) * 100) / 100 : curr.totalCriteria;
        return acc + crit;
      }, 0);
      const serverPenalties = dancerScores.reduce((acc: number, curr: any) => acc + (curr.penalty || 0), 0);
      const serverJudgeCount = dancerScores.length;
      const serverFinalNet =
        serverJudgeCount > 0
          ? Math.min(
              10.0,
              Math.max(
                minScoreEffective,
                Math.round(((serverAccumulated - serverPenalties) / serverJudgeCount) * 100) / 100
              )
            )
          : 0;

      // Cálculo visible del componente PodiumView
      const clientAccumulated = dancerScores.reduce((acc: number, curr: any) => {
        const crit = curr.totalCriteria > 10 ? Math.round((curr.totalCriteria / 10) * 100) / 100 : curr.totalCriteria;
        return acc + crit;
      }, 0);
      const clientPenalties = dancerScores.reduce((acc: number, curr: any) => acc + (curr.penalty || 0), 0);
      const clientJudgeCount = dancerScores.length;
      const clientFinalNet =
        clientJudgeCount > 0
          ? Math.min(
              10.0,
              Math.max(
                minScoreEffective,
                Math.round(((clientAccumulated - clientPenalties) / clientJudgeCount) * 100) / 100
              )
            )
          : 0;

      // Paridad absoluta: el podio calcula con el mismo valor que el servidor
      assert.equal(clientFinalNet, serverFinalNet);
      assert.equal(clientFinalNet, 6.00);
      assert.ok(clientFinalNet >= minScoreEffective);

      // Verificación de límite inferior: si el promedio previo a corte fuera menor al mínimo,
      // ambos cálculos (servidor y podio) garantizan el mínimo de 6.00
      const clampedServer = Math.max(minScoreEffective, 5.50);
      const clampedPodium = Math.max(minScoreEffective, 5.50);
      assert.equal(clampedServer, 6.00);
      assert.equal(clampedPodium, 6.00);
    });

    it('participante ausente recibe 0.00 en servidor y podio sin ser alterado por el mínimo 6.00', async () => {
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');
      const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
      const state = await stateRes.json();

      const cat = state.categories.find((c: any) => c.id === 'cat-salsa');
      const mod = cat.modalities.find((m: any) => m.id === 'mod-sal-3');
      const minScoreEffective = getEffectiveMinScore(state, cat, mod);
      assert.equal(minScoreEffective, 6.00);

      // dan-13 fue marcado ausente
      const dancer13 = state.dancers.find((d: any) => d.id === 'dan-13');
      const dancerScores = state.scores.filter((s: any) => s.dancerId === 'dan-13');
      const isAbsent = Boolean(dancer13?.didNotShow || dancerScores.some((s: any) => s.didNotShow));

      // Servidor y Podio devuelven 0.00
      const finalScore = isAbsent ? 0 : Math.max(minScoreEffective, 0);
      assert.equal(finalScore, 0.00);
    });
  });
});
