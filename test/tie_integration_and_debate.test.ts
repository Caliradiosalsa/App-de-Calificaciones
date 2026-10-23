import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import { INITIAL_CRITERIA } from '../src/types/scoring.ts';
import {
  detectTies,
  detectProvisionalTies,
  shouldNotifyJudgeOfConvocation,
} from '../src/utils/scoringCalculations.ts';
import type { TieResolutionRecord, Modality } from '../src/types/scoring.ts';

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

describe('Integración de detectTies, Vista de Podio y Flujo de Debate', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDbPath: string;
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;

  before(async () => {
    initialOfficialDbHash = getFileHash(officialDbPath);

    tempDbPath = path.join(
      os.tmpdir(),
      `danza_tie_test_db_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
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

    // Verificar que server_db.json NO fue modificado bajo ninguna circunstancia
    const finalOfficialDbHash = getFileHash(officialDbPath);
    assert.equal(
      finalOfficialDbHash,
      initialOfficialDbHash,
      'CRÍTICO: server_db.json no debe ser modificado por las pruebas.'
    );
  });

  async function loginAndGetCookie(username: string, password: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200, `Login falló para ${username}`);
    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie);
    return setCookie.split(';')[0];
  }

  // ==========================================================================
  // 1. Reglas de Detección de Empates: Premiados vs No Premiados / No Finales
  // ==========================================================================
  describe('Criterios de alerta de empate: Ronda Final y Puestos Premiados', () => {
    it('empate en podio de ronda final genera aviso de debate sin resolver el empate', () => {
      const scores = [
        { participantId: 'd-1', finalScore: 9.80 },
        { participantId: 'd-2', finalScore: 9.80 }, // Empate en 1.º lugar
        { participantId: 'd-3', finalScore: 9.10 },
      ];

      const res = detectTies(scores, { roundType: 'final', additionalMedalists: 0 });
      assert.equal(res.hasTies, true);
      assert.equal(res.hasDebateTies, true);
      assert.equal(res.ties[0].requiresDebateNotification, true);
      assert.equal(res.ties[0].scope, 'podium');

      // Regla inviolable: ambos conservan rango 1 y bandera isTied
      const p1 = res.rankedParticipants.find((p) => p.participantId === 'd-1');
      const p2 = res.rankedParticipants.find((p) => p.participantId === 'd-2');
      assert.equal(p1?.rank, 1);
      assert.equal(p2?.rank, 1);
      assert.equal(p1?.isTied, true);
      assert.equal(p2?.isTied, true);
    });

    it('empate entre medallistas adicionales configurados genera aviso de debate', () => {
      // 2 adicionales -> puestos premiados del 1 al 5
      const scores = [
        { participantId: 'd-1', finalScore: 9.90 },
        { participantId: 'd-2', finalScore: 9.60 },
        { participantId: 'd-3', finalScore: 9.30 },
        { participantId: 'd-4', finalScore: 8.85 }, // 4.° lugar empatado
        { participantId: 'd-5', finalScore: 8.85 }, // 5.° lugar empatado
        { participantId: 'd-6', finalScore: 7.50 },
      ];

      const res = detectTies(scores, { roundType: 'final', additionalMedalists: 2 });
      assert.equal(res.hasDebateTies, true);
      assert.equal(res.ties[0].isAdditionalMedalistTie, true);
      assert.equal(res.ties[0].requiresDebateNotification, true);
    });

    it('empate completamente posterior al límite premiado NO genera aviso de debate', () => {
      // Con 0 adicionales, los puestos premiados son 1, 2, 3.
      // Empate en puestos 4 y 5 queda fuera de premiación
      const scores = [
        { participantId: 'd-1', finalScore: 9.80 },
        { participantId: 'd-2', finalScore: 9.50 },
        { participantId: 'd-3', finalScore: 9.20 },
        { participantId: 'd-4', finalScore: 8.00 }, // Empate en puestos 4 y 5
        { participantId: 'd-5', finalScore: 8.00 },
      ];

      const res = detectTies(scores, { roundType: 'final', additionalMedalists: 0 });
      assert.equal(res.hasTies, true);
      assert.equal(res.hasDebateTies, false); // No activa alerta de debate
      assert.equal(res.ties[0].requiresDebateNotification, false);
      assert.equal(res.ties[0].scope, 'outside_awarded');
    });

    it('empate en ronda clasificatoria (preliminar/semifinal) NO genera aviso de debate', () => {
      const scores = [
        { participantId: 'd-1', finalScore: 9.80 },
        { participantId: 'd-2', finalScore: 9.80 },
      ];

      const resPrelim = detectTies(scores, { roundType: 'preliminary' });
      assert.equal(resPrelim.hasTies, true);
      assert.equal(resPrelim.hasDebateTies, false);
      assert.equal(resPrelim.ties[0].requiresDebateNotification, false);
      assert.equal(resPrelim.ties[0].scope, 'non_final_round');
    });

    it('si falta la configuración de tipo de ronda, NO asume ronda final y NO genera aviso de debate', () => {
      const scores = [
        { participantId: 'd-1', finalScore: 9.80 },
        { participantId: 'd-2', finalScore: 9.80 },
      ];

      const resUnset = detectTies(scores);
      assert.equal(resUnset.isFinalRound, false);
      assert.equal(resUnset.hasDebateTies, false);
      assert.equal(resUnset.ties[0].requiresDebateNotification, false);
      assert.equal(resUnset.ties[0].scope, 'non_final_round');
    });
  });

  // ==========================================================================
  // 2. Alerta Temprana Provisional durante las Presentaciones
  // ==========================================================================
  describe('Alerta Temprana Provisional durante las Presentaciones', () => {
    it('detecta empate provisional en presentaciones acumuladas cuando afecta puestos premiados en ronda final', () => {
      const scoredDancers = [
        { participantId: 'd-1', participantName: 'Artista 1', finalScore: 9.60 },
        { participantId: 'd-2', participantName: 'Artista 2', finalScore: 9.60 },
      ];

      const alerts = detectProvisionalTies(scoredDancers, {
        roundType: 'final',
        additionalMedalists: 0,
        roundKey: 'cat-test_mod-test',
        categoryName: 'Salsa',
        modalityName: 'Solista Final',
      });

      assert.equal(alerts.length, 1);
      const alert = alerts[0];
      assert.equal(alert.isProvisional, true);
      assert.equal(alert.requiresDebateNotification, false);
      assert.deepEqual(alert.ranks, [1, 2]);
      assert.equal(alert.tiedScore, 9.60);
      assert.deepEqual(alert.participantNames, ['Artista 1', 'Artista 2']);
      assert.match(alert.disclaimer, /provisional/i);
      assert.match(alert.disclaimer, /NO inicia debate ni decide puestos/i);
    });

    it('retira automáticamente la alerta temprana provisional cuando cambian las calificaciones', () => {
      // Estado inicial con empate
      const scoredInitial = [
        { participantId: 'd-1', participantName: 'Artista 1', finalScore: 9.60 },
        { participantId: 'd-2', participantName: 'Artista 2', finalScore: 9.60 },
      ];
      const initialAlerts = detectProvisionalTies(scoredInitial, { roundType: 'final' });
      assert.equal(initialAlerts.length, 1);

      // Cambian las calificaciones en vivo (recalificación o nuevo juez rompe el empate)
      const scoredUpdated = [
        { participantId: 'd-1', participantName: 'Artista 1', finalScore: 9.60 },
        { participantId: 'd-2', participantName: 'Artista 2', finalScore: 9.75 },
      ];
      const updatedAlerts = detectProvisionalTies(scoredUpdated, { roundType: 'final' });
      assert.equal(updatedAlerts.length, 0, 'La alerta provisional debe retirarse automáticamente al romperse el empate');
    });

    it('en rondas no finales (preliminares/semifinales) NO genera alertas tempranas provisionales', () => {
      const scoredPrelim = [
        { participantId: 'd-1', participantName: 'Artista 1', finalScore: 9.60 },
        { participantId: 'd-2', participantName: 'Artista 2', finalScore: 9.60 },
      ];
      const alerts = detectProvisionalTies(scoredPrelim, { roundType: 'preliminary' });
      assert.equal(alerts.length, 0);
    });

    it('menos de 2 artistas con notas acumuladas no genera alerta provisional', () => {
      const singleDancer = [
        { participantId: 'd-1', participantName: 'Artista 1', finalScore: 9.60 },
      ];
      const alerts = detectProvisionalTies(singleDancer, { roundType: 'final' });
      assert.equal(alerts.length, 0);
    });

    it('muestra en cada alerta temprana provisional cuántos jueces han calificado a cada artista empatado y cuántos están asignados', () => {
      const scoredDancers = [
        {
          participantId: 'd-1',
          participantName: 'Solista A',
          finalScore: 9.60,
          scoredJudgeCount: 2,
          assignedJudgeCount: 3,
        },
        {
          participantId: 'd-2',
          participantName: 'Solista B',
          finalScore: 9.60,
          scoredJudgeCount: 3,
          assignedJudgeCount: 3,
        },
      ];

      const alerts = detectProvisionalTies(scoredDancers, {
        roundType: 'final',
        additionalMedalists: 0,
        roundKey: 'cat-test_mod-test',
        assignedJudgeCount: 3,
      });

      assert.equal(alerts.length, 1);
      const alert = alerts[0];
      assert.equal(alert.isProvisional, true);
      assert.equal(alert.participantProgress.length, 2);

      const p1 = alert.participantProgress.find((p) => p.participantId === 'd-1');
      assert.ok(p1);
      assert.equal(p1.participantName, 'Solista A');
      assert.equal(p1.scoredJudgeCount, 2);
      assert.equal(p1.assignedJudgeCount, 3);

      const p2 = alert.participantProgress.find((p) => p.participantId === 'd-2');
      assert.ok(p2);
      assert.equal(p2.participantName, 'Solista B');
      assert.equal(p2.scoredJudgeCount, 3);
      assert.equal(p2.assignedJudgeCount, 3);

      // Regla inviolable: la alerta sigue siendo provisional y no inicia debate
      assert.equal(alert.requiresDebateNotification, false);
    });
  });

  // ==========================================================================
  // 3. Convocatoria de Debate por Juez Asignado sin Alterar Votos Formales
  // ==========================================================================
  describe('Convocatoria de Debate y Notificación al Panel Asignado', () => {
    it('cualquier juez asignado puede convocar el debate y notificar al panel mediante mensaje formal', async () => {
      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');
      const roundKey = 'cat-salsa_mod-sal-3';

      // Juez 1 emite mensaje formal de convocatoria para alertar al resto del panel
      const msgRes = await fetch(`${baseUrl}/api/debate/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieJuez1,
        },
        body: JSON.stringify({
          roundKey,
          message: '🚨 Convocatoria formal de debate: El Juez 1 - Técnica convoca al panel asignado para deliberar sobre el empate detectado en puestos 1 y 2.',
        }),
      });
      assert.equal(msgRes.status, 200);
      const msgData = await msgRes.json();
      assert.equal(msgData.success, true);
      assert.match(msgData.message.message, /Convocatoria formal de debate/);

      // Otro juez (Juez 2) ve la convocatoria en el estado compartido
      const cookieJuez2 = await loginAndGetCookie('juez2', 'juez2');
      const stateRes = await fetch(`${baseUrl}/api/state`, {
        headers: { Cookie: cookieJuez2 },
      });
      assert.equal(stateRes.status, 200);
      const state = await stateRes.json();

      const roundMessages = state.debateMessages.filter((m: any) => m.roundKey === roundKey);
      assert.ok(roundMessages.some((m: any) => m.message.includes('Convocatoria formal de debate')));
    });

    it('REGLA INVIOLABLE: convocar mesa de debate NO crea ni modifica votos formales (PodiumVote)', async () => {
      const cookieJuez2 = await loginAndGetCookie('juez2', 'juez2');
      const roundKey = 'cat-salsa_mod-sal-3';

      // Verificar que NO hay votos formales creados a causa de la convocatoria previa
      const stateRes = await fetch(`${baseUrl}/api/state`, {
        headers: { Cookie: cookieJuez2 },
      });
      const state = await stateRes.json();
      const roundVotes = state.podiumVotes.filter((v: any) => v.roundKey === roundKey);
      assert.equal(
        roundVotes.length,
        0,
        'CRÍTICO: La convocatoria de debate NO debe crear ni modificar votos formales en podiumVotes'
      );
    });

    it('la alerta automática informa del empate pero no inicia ni resuelve el debate por sí sola', () => {
      const scores = [
        { participantId: 'pareja-a', finalScore: 9.75 },
        { participantId: 'pareja-b', finalScore: 9.75 },
      ];

      const tieResult = detectTies(scores, { roundType: 'final' });
      assert.equal(tieResult.hasDebateTies, true);

      // El resultado es meramente informativo:
      // No existe ningún voto automático emitido
      // No se declara ganador a ninguno
      assert.equal(tieResult.rankedParticipants[0].rank, tieResult.rankedParticipants[1].rank);
      assert.equal(tieResult.rankedParticipants[0].isTied, true);
      assert.equal(tieResult.rankedParticipants[1].isTied, true);
    });

    it('notifica exclusivamente a las sesiones abiertas de los demás jueces del panel asignado y NO a jueces fuera del panel ni al convocante', async () => {
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');
      const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
      const state = await stateRes.json();

      // Configurar panel asignado explícito: usr-juez-1, usr-juez-2, usr-juez-3 en mod-sal-3
      // Excluye a usr-juez-4 y usr-juez-5
      const updatedCategories = state.categories.map((c: any) => {
        if (c.id === 'cat-salsa') {
          return {
            ...c,
            modalities: c.modalities.map((m: any) => {
              if (m.id === 'mod-sal-3') {
                return {
                  ...m,
                  roundType: 'final',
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

      // Juez 1 emite mensaje formal de convocatoria con isConvocation: true
      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');
      const convRes = await fetch(`${baseUrl}/api/debate/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieJuez1,
        },
        body: JSON.stringify({
          roundKey: 'cat-salsa_mod-sal-3',
          message: '🚨 Convocatoria formal de debate: Juez 1 convoca al panel asignado para deliberar sobre empate en podio.',
          isConvocation: true,
        }),
      });
      assert.equal(convRes.status, 200);
      const convData = await convRes.json();
      assert.equal(convData.success, true);
      assert.equal(convData.message.isConvocation, true);
      const convMsg = convData.message;

      // Obtener estado sincronizado
      const syncRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
      const syncState = await syncRes.json();

      // 1. Juez 2 (asignado, no convocante): RECIBE la alerta al sincronizar
      const judge2 = { id: 'usr-juez-2', role: 'judge' };
      const notifyJudge2 = shouldNotifyJudgeOfConvocation(convMsg, judge2, syncState.categories, { rounds: syncState.rounds, roundSnapshots: syncState.roundSnapshots });
      assert.equal(notifyJudge2, true, 'El Juez 2 (asignado al panel) debe recibir la alerta de convocatoria');

      // 2. Juez 3 (asignado, no convocante): RECIBE la alerta al sincronizar
      const judge3 = { id: 'usr-juez-3', role: 'judge' };
      const notifyJudge3 = shouldNotifyJudgeOfConvocation(convMsg, judge3, syncState.categories, { rounds: syncState.rounds, roundSnapshots: syncState.roundSnapshots });
      assert.equal(notifyJudge3, true, 'El Juez 3 (asignado al panel) debe recibir la alerta de convocatoria');

      // 3. Juez 1 (convocante): NO recibe alerta dirigida a sí mismo
      const judge1 = { id: 'usr-juez-1', role: 'judge' };
      const notifyJudge1 = shouldNotifyJudgeOfConvocation(convMsg, judge1, syncState.categories, { rounds: syncState.rounds, roundSnapshots: syncState.roundSnapshots });
      assert.equal(notifyJudge1, false, 'El Juez 1 (convocante) no debe ser alertado de su propia acción');

      // 4. Juez 4 (NO asignado al panel de mod-sal-3): NO recibe alerta
      const judge4 = { id: 'usr-juez-4', role: 'judge' };
      const notifyJudge4 = shouldNotifyJudgeOfConvocation(convMsg, judge4, syncState.categories, { rounds: syncState.rounds, roundSnapshots: syncState.roundSnapshots });
      assert.equal(notifyJudge4, false, 'Jueces no asignados al panel no deben recibir la notificación');

      // 5. Admin / Superadmin: NO reciben la alerta dirigida al panel
      const adminUser = { id: 'usr-admin', role: 'admin' };
      const notifyAdmin = shouldNotifyJudgeOfConvocation(convMsg, adminUser, syncState.categories, { rounds: syncState.rounds, roundSnapshots: syncState.roundSnapshots });
      assert.equal(notifyAdmin, false, 'Usuarios administradores no reciben la alerta directa de panel');

      // 6. El mensaje de convocatoria se mantiene en el historial (chat) como registro oficial
      const roundMessages = syncState.debateMessages.filter((m: any) => m.roundKey === 'cat-salsa_mod-sal-3');
      const foundInHistory = roundMessages.find((m: any) => m.id === convMsg.id);
      assert.ok(foundInHistory, 'El mensaje de convocatoria debe quedar registrado en el chat de la ronda');
      assert.equal(foundInHistory.isConvocation, true);

      // 7. REGLA INVIOLABLE: La convocatoria NO crea ni altera votos formales (PodiumVote)
      const votes = syncState.podiumVotes.filter((v: any) => v.roundKey === 'cat-salsa_mod-sal-3');
      assert.equal(votes.length, 0, 'La convocatoria no debe crear ni modificar votos formales');
    });
  });

  // ==========================================================================
  // 4. Protección y Permisos de POST /api/podium/tie-resolution
  // ==========================================================================
  describe('Protección y Permisos de POST /api/podium/tie-resolution', () => {
    const roundKey = 'cat-salsa_mod-sal-3';

    before(async () => {
      // 1. Configurar la modalidad como ronda final con panel asignado de 3 jueces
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
                  roundType: 'final',
                  assignedJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
                  additionalMedalists: 0,
                };
              }
              return m;
            }),
          };
        }
        return c;
      });

      const putRes = await fetch(`${baseUrl}/api/categories`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({ categories: updatedCategories }),
      });
      assert.equal(putRes.status, 200);

      // 2. Registrar calificaciones que generan un empate en 1.º lugar entre dan-12 y dan-13
      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');
      const scoreRes1 = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({
          dancerId: 'dan-12',
          judgeId: 'usr-juez-1',
          judgeName: 'Juez 1 - Técnica',
          criteriaScores: withFullRubric({ crit1: 9.80 }),
          penalty: 0,
          totalCriteria: 9.80,
          finalScore: 9.80,
          confirmed: true,
        }),
      });
      assert.equal(scoreRes1.status, 200);

      const scoreRes2 = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({
          dancerId: 'dan-13',
          judgeId: 'usr-juez-1',
          judgeName: 'Juez 1 - Técnica',
          criteriaScores: withFullRubric({ crit1: 9.80 }),
          penalty: 0,
          totalCriteria: 9.80,
          finalScore: 9.80,
          confirmed: true,
        }),
      });
      assert.equal(scoreRes2.status, 200);
    });

    it('admin y superadmin NO pueden registrar la resolución del jurado (responde 403)', async () => {
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');
      const cookieSuperadmin = await loginAndGetCookie('superadmin', 'super');

      const payload = {
        method: 'jury_deliberation',
        participatingJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
        resolvedRanking: [
          { participantId: 'dan-12', assignedRank: 1 },
          { participantId: 'dan-13', assignedRank: 2 },
        ],
        justificationNotes: 'Intento de resolución indebida por administrador',
      };

      // Admin
      const resAdmin = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
        body: JSON.stringify({ roundKey, resolution: payload }),
      });
      assert.equal(resAdmin.status, 403);
      const dataAdmin = await resAdmin.json();
      assert.match(dataAdmin.error, /Solo los jueces asignados a la ronda pueden registrar la resolución/i);

      // SuperAdmin
      const resSuper = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieSuperadmin },
        body: JSON.stringify({ roundKey, resolution: payload }),
      });
      assert.equal(resSuper.status, 403);
    });

    it('un juez no asignado al panel de la ronda NO puede registrar la resolución (responde 403)', async () => {
      const cookieJuez4 = await loginAndGetCookie('juez4', 'juez4'); // usr-juez-4 NO está en assignedJudgeIds

      const payload = {
        method: 'jury_deliberation',
        participatingJudgeIds: ['usr-juez-1', 'usr-juez-2'],
        resolvedRanking: [
          { participantId: 'dan-12', assignedRank: 1 },
          { participantId: 'dan-13', assignedRank: 2 },
        ],
        justificationNotes: 'Intento por juez externo al panel',
      };

      const res = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez4 },
        body: JSON.stringify({ roundKey, resolution: payload }),
      });
      assert.equal(res.status, 403);
      const data = await res.json();
      assert.match(data.error, /El juez autenticado no pertenece al panel asignado/i);
    });

    it('rechaza la resolución si la ronda no tiene tipo configurado o no es final (responde 400 sin asumir valores)', async () => {
      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');

      // mod-sal-1 no tiene roundType configurado
      const unconfiguredKey = 'cat-salsa_mod-sal-1';
      const payload = {
        method: 'jury_deliberation',
        participatingJudgeIds: ['usr-juez-1'],
        resolvedRanking: [{ participantId: 'dan-12', assignedRank: 1 }],
        justificationNotes: 'Prueba en ronda no configurada',
      };

      const res = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({ roundKey: unconfiguredKey, resolution: payload }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /Tipo de ronda no configurado/i);
    });

    it('rechaza la resolución si la ronda no tiene panel de jueces asignado (responde 400 sin asumir valores)', async () => {
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');
      const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
      const state = await stateRes.json();

      const updatedCategories = state.categories.map((c: any) => {
        if (c.id === 'cat-salsa') {
          return {
            ...c,
            modalities: c.modalities.map((m: any) => {
              if (m.id === 'mod-sal-2') {
                return {
                  ...m,
                  roundType: 'final',
                  assignedJudgeIds: undefined, // Sin panel asignado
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

      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');
      const res = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({
          roundKey: 'cat-salsa_mod-sal-2',
          resolution: {
            method: 'jury_deliberation',
            participatingJudgeIds: ['usr-juez-1'],
            resolvedRanking: [{ participantId: 'dan-12', assignedRank: 1 }],
            justificationNotes: 'Prueba en ronda sin panel asignado',
          },
        }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /Panel de jueces no configurado/i);
    });

    it('rechaza la resolución si los jueces participantes incluyen a alguien fuera del panel asignado (responde 400)', async () => {
      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');

      const payload = {
        method: 'jury_deliberation',
        participatingJudgeIds: ['usr-juez-1', 'usr-juez-4'], // usr-juez-4 NO pertenece al panel
        resolvedRanking: [
          { participantId: 'dan-12', assignedRank: 1 },
          { participantId: 'dan-13', assignedRank: 2 },
        ],
        justificationNotes: 'Deliberación con jurado no acreditado',
      };

      const res = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({ roundKey, resolution: payload }),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /Todos los jueces participantes deben pertenecer al panel asignado/i);
    });

    it('rechaza la resolución si los participantes o puestos no corresponden al empate detectado (responde 400)', async () => {
      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');

      // Intentar resolver dan-14 (que no empató en podio)
      const payloadWrongParticipant = {
        method: 'jury_deliberation',
        participatingJudgeIds: ['usr-juez-1', 'usr-juez-2'],
        resolvedRanking: [
          { participantId: 'dan-12', assignedRank: 1 },
          { participantId: 'dan-14', assignedRank: 2 }, // dan-14 no forma parte del empate
        ],
        justificationNotes: 'Intento con participante equivocado',
      };

      const res1 = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({ roundKey, resolution: payloadWrongParticipant }),
      });
      assert.equal(res1.status, 400);
      const data1 = await res1.json();
      assert.match(data1.error, /Los participantes resueltos no corresponden a los artistas involucrados/i);

      // Intentar resolver con puestos ajenos al empate detectado (ej. puesto 5)
      const payloadWrongRank = {
        method: 'jury_deliberation',
        participatingJudgeIds: ['usr-juez-1', 'usr-juez-2'],
        resolvedRanking: [
          { participantId: 'dan-12', assignedRank: 1 },
          { participantId: 'dan-13', assignedRank: 5 }, // 5 no pertenece a los puestos del empate (1, 2)
        ],
        justificationNotes: 'Intento con puesto inválido',
      };

      const res2 = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({ roundKey, resolution: payloadWrongRank }),
      });
      assert.equal(res2.status, 400);
      const data2 = await res2.json();
      assert.match(data2.error, /Los puestos resueltos no corresponden a los puestos afectados/i);
    });

    it('un juez asignado registra exitosamente la resolución humana con justificación y panel válido (responde 200)', async () => {
      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');

      const resolutionPayload: Omit<TieResolutionRecord, 'resolvedAt' | 'recordedByUserId'> = {
        method: 'jury_deliberation',
        participatingJudgeIds: ['usr-juez-1', 'usr-juez-2', 'usr-juez-3'],
        resolvedRanking: [
          { participantId: 'dan-12', assignedRank: 1, notes: 'Mayor precisión rítmica y acople técnico en tarima' },
          { participantId: 'dan-13', assignedRank: 2, notes: 'Segundo puesto según deliberación unánime del jurado' },
        ],
        justificationNotes: 'Deliberación técnica en mesa de jurados asignados según lo observado en tarima.',
      };

      const res = await fetch(`${baseUrl}/api/podium/tie-resolution`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieJuez1,
        },
        body: JSON.stringify({
          roundKey,
          resolution: resolutionPayload,
        }),
      });

      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.ok(data.resolution);
      assert.equal(data.resolution.method, 'jury_deliberation');
      assert.deepEqual(data.resolution.participatingJudgeIds, ['usr-juez-1', 'usr-juez-2', 'usr-juez-3']);
      assert.equal(data.resolution.resolvedRanking.length, 2);
      assert.equal(data.resolution.recordedByUserId, 'usr-juez-1');
      assert.ok(data.resolution.resolvedAt);

      // Comprobar que GET /api/state refleja la resolución registrada
      const stateRes = await fetch(`${baseUrl}/api/state`, {
        headers: { Cookie: cookieJuez1 },
      });
      const state = await stateRes.json();
      assert.ok(state.tieResolutions);
      assert.ok(state.tieResolutions[roundKey]);
      assert.equal(
        state.tieResolutions[roundKey].justificationNotes,
        resolutionPayload.justificationNotes
      );
    });
  });

  // ==========================================================================
  // 5. Aislamiento del Descarte de Alertas
  // ==========================================================================
  describe('Aislamiento del Descarte de Alertas', () => {
    it('el descarte de una alerta no modifica votos de jueces ni afecta la resolución', async () => {
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');
      const roundKey = 'cat-salsa_mod-sal-3';

      // Administrador descarta alertas visuales
      const clearRes = await fetch(`${baseUrl}/api/podium/clear-alerts`, {
        method: 'POST',
        headers: { Cookie: cookieAdmin },
      });
      assert.equal(clearRes.status, 200);

      // Comprobar que la resolución oficial se conserva intacta
      const stateRes = await fetch(`${baseUrl}/api/state`, {
        headers: { Cookie: cookieAdmin },
      });
      const state = await stateRes.json();
      assert.ok(state.tieResolutions[roundKey], 'La resolución oficial debe conservarse intacta');
    });
  });

  // ==========================================================================
  // 6. Validación de Panel Asignado en Calificaciones, Alertas y Corrección Administrativa
  // ==========================================================================
  describe('Validación de Panel Asignado en Calificaciones, Alertas y Operaciones Administrativas', () => {
    it('panel configurado: juez asignado califica exitosamente (POST /api/scores responde 200)', async () => {
      // mod-sal-3 tiene asignados usr-juez-1, usr-juez-2, usr-juez-3
      const cookieJuez2 = await loginAndGetCookie('juez2', 'juez2');
      const scoreRes = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez2 },
        body: JSON.stringify({
          dancerId: 'dan-12',
          criteriaScores: withFullRubric({ crit1: 9.60 }),
          penalty: 0,
          totalCriteria: 9.60,
          finalScore: 9.60,
          confirmed: true,
        }),
      });

      assert.equal(scoreRes.status, 200);
      const data = await scoreRes.json();
      assert.equal(data.success, true);
      assert.equal(data.score.judgeId, 'usr-juez-2');
    });

    it('juez no asignado: POST /api/scores rechaza la calificación con 403 Forbidden', async () => {
      // usr-juez-4 NO está asignado al panel de mod-sal-3 (asignados: juez 1, 2, 3)
      const cookieJuez4 = await loginAndGetCookie('juez4', 'juez4');
      const scoreRes = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez4 },
        body: JSON.stringify({
          dancerId: 'dan-12',
          criteriaScores: withFullRubric({ crit1: 9.90 }),
          penalty: 0,
          totalCriteria: 9.90,
          finalScore: 9.90,
          confirmed: true,
        }),
      });

      assert.equal(scoreRes.status, 403);
      const err = await scoreRes.json();
      assert.match(err.error, /no está asignado al panel/i);

      // Comprobar que no se guardó la calificación del juez no asignado
      const cookieAdmin = await loginAndGetCookie('admin', 'admin');
      const stateRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieAdmin } });
      const state = await stateRes.json();
      const unauthorizedScore = state.scores.find(
        (s: any) => s.dancerId === 'dan-12' && s.judgeId === 'usr-juez-4'
      );
      assert.equal(unauthorizedScore, undefined, 'Calificaciones de jueces no asignados no deben guardarse');
    });

    it('panel ausente: rechaza calificaciones en POST /api/scores (400 Bad Request) y no genera alertas', async () => {
      // mod-sal-1 no tiene panel configurado (assignedJudgeIds ausente o vacío)
      const cookieJuez1 = await loginAndGetCookie('juez1', 'juez1');
      // dan-7 pertenece a mod-sal-1
      const scoreRes = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieJuez1 },
        body: JSON.stringify({
          dancerId: 'dan-7',
          criteriaScores: withFullRubric({ crit1: 9.50 }),
          penalty: 0,
          totalCriteria: 9.50,
          finalScore: 9.50,
          confirmed: true,
        }),
      });

      assert.equal(scoreRes.status, 400);
      const err = await scoreRes.json();
      assert.match(err.error, /no tiene un panel de jueces configurado/i);

      // Comprobar que detectProvisionalTies con panel ausente o vacío no genera alertas ni inventa jueces
      const scoredMock = [
        { participantId: 'd-a', participantName: 'Artista A', finalScore: 9.70 },
        { participantId: 'd-b', participantName: 'Artista B', finalScore: 9.70 },
      ];
      const alertsNoPanel = detectProvisionalTies(scoredMock, {
        roundType: 'final',
        additionalMedalists: 0,
        roundKey: 'cat-salsa_mod-sal-1',
        assignedJudgeCount: 0, // Panel ausente: total 0
      });
      assert.equal(alertsNoPanel.length, 0, 'Sin panel configurado no debe generarse alerta provisional');
    });

    it('operación administrativa de corrección se mantiene separada de las calificaciones del panel', async () => {
      const cookieSuper = await loginAndGetCookie('superadmin', 'super');
      const statePreRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieSuper } });
      const statePre = await statePreRes.json();

      // Tomar una calificación existente de un juez asignado en mod-sal-3
      const existingScore = statePre.scores.find(
        (s: any) => s.dancerId === 'dan-12' && s.judgeId === 'usr-juez-1'
      );
      assert.ok(existingScore, 'Debe existir calificación previa para dan-12 por usr-juez-1');

      // SuperAdmin ejecuta corrección administrativa de la nota
      const updateRes = await fetch(`${baseUrl}/api/scores/${existingScore.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookieSuper },
        body: JSON.stringify({
          penalty: 0.3,
          penaltyReason: 'Corrección administrativa oficial: deducción reglamentaria por tiempo',
        }),
      });

      assert.equal(updateRes.status, 200);
      const updateData = await updateRes.json();
      assert.equal(updateData.success, true);
      assert.equal(updateData.score.isAdministrativeCorrection, true);
      assert.equal(updateData.score.administrativeCorrectionByUserId, 'usr-superadmin');
      assert.ok(updateData.score.administrativeCorrectionAt);

      // REGLA CLAVE: La identidad del juez del panel asignado se preserva intacta
      assert.equal(updateData.score.judgeId, 'usr-juez-1');
      assert.equal(updateData.score.judgeName, 'Juez 1 - Técnica');
    });
  });
});
