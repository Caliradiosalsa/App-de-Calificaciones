/**
 * STEP 3G — P1-2: el cliente del JUEZ no se rompe con la frontera GATE-A
 *
 * Contrato: §8.6, AC-3G-23 y ADR-3G-016.
 *
 * Ejecuta en Chromium REAL el MISMO bundle de módulos que usa la aplicación
 * (`api`, `roundResults`, `scoringCalculations`, `roundScope`, `judgePanelEngine`),
 * contra un servidor real con sesión de juez. No se simula la frontera de seguridad:
 * el estado llega por HTTP con el perfil de juez ya aplicado.
 *
 * Demuestra A..H del encargo P1-2:
 *  A. el login del juez funciona;
 *  B. ve la membresía de su panel;
 *  C. NO recibe configuración administrativa;
 *  D. NO recibe `additionalMedalists`;
 *  E. SÍ recibe el valor derivado `medalScope.lastAwardedRank`;
 *  F. el empate sigue siendo accionable (`requiresDebateNotification`);
 *  G. el cálculo funciona sin la configuración oculta;
 *  H. el podio no queda en ceros ni con controles vacíos.
 */

import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';
import * as esbuild from 'esbuild';
import { createApp } from '../../server.ts';
import { hashPassword } from '../../src/server/auth.ts';
import { INITIAL_CRITERIA } from '../../src/types/scoring.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';
const ADDITIONAL_MEDALISTS = 2;
const ROUND_ID = 'round-3gb-final';

function md5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

function resolveChromiumPath(): string {
  const custom = process.env.CHROMIUM_PATH;
  if (custom) {
    if (!fs.existsSync(custom)) {
      throw new Error(`CHROMIUM_NOT_FOUND: CHROMIUM_PATH="${custom}" no existe.`);
    }
    return custom;
  }
  const pwPath = chromium.executablePath();
  if (!pwPath || !fs.existsSync(pwPath)) {
    throw new Error(
      'CHROMIUM_NOT_FOUND: no se encontró Chromium. Instale con ' +
        '`npx playwright-core install chromium` o defina CHROMIUM_PATH.'
    );
  }
  return pwPath;
}

function makeState(): any {
  const cs = Object.fromEntries(INITIAL_CRITERIA.map((c) => [c.id, 8]));
  const score = (id: string, dancerId: string, value: number) => ({
    id,
    dancerId,
    roundId: ROUND_ID,
    judgeId: 'usr-juez-1',
    judgeName: 'Juez',
    criteriaScores: cs,
    penalty: 0,
    totalCriteria: value,
    finalScore: value,
    timestamp: new Date().toISOString(),
    confirmed: true,
    revision: 1,
  });
  return {
    schemaVersion: 3,
    version: 1,
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-juez-1', username: 'juez3gb', name: 'Juez 3GB', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('JuezFuerte1x') },
      { id: 'usr-admin', username: 'admin3gb', name: 'Admin', role: 'admin', passwordHash: hashPassword('AdminFuerte1x') },
    ],
    categories: [
      {
        id: 'cat-3gb',
        name: 'Cat 3GB',
        order: 1,
        additionalMedalists: ADDITIONAL_MEDALISTS,
        modalities: [
          {
            id: 'mod-3gb',
            categoryId: 'cat-3gb',
            name: 'Mod 3GB',
            order: 1,
            roundType: 'final',
            additionalMedalists: ADDITIONAL_MEDALISTS,
            assignedJudgeIds: ['usr-juez-1'],
          },
        ],
      },
    ],
    criteria: INITIAL_CRITERIA,
    dancers: [
      { id: 'e1', name: 'A', categoryId: 'cat-3gb', modalityId: 'mod-3gb' },
      { id: 'e2', name: 'B', categoryId: 'cat-3gb', modalityId: 'mod-3gb' },
      { id: 'e3', name: 'C', categoryId: 'cat-3gb', modalityId: 'mod-3gb' },
      { id: 'e4', name: 'D', categoryId: 'cat-3gb', modalityId: 'mod-3gb' },
      { id: 'e5', name: 'E', categoryId: 'cat-3gb', modalityId: 'mod-3gb' },
    ],
    scores: [
      score('b1', 'e1', 9.5),
      score('b2', 'e2', 9.0),
      score('b3', 'e3', 8.8),
      score('b4', 'e4', 8.5),
      score('b5', 'e5', 8.5),
    ],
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
    rounds: [
      {
        id: ROUND_ID,
        categoryId: 'cat-3gb',
        modalityId: 'mod-3gb',
        name: 'Final',
        type: 'final',
        sequenceOrder: 1,
        status: 'published',
        version: 4,
        rulesetVersionId: 'ruleset-legacy-v1',
        judgePanel: { roundId: ROUND_ID, assignedJudgeIds: ['usr-juez-1'], quorum: { mode: 'minimum_count', minJudgeCount: 1 } },
        qualifyingSlots: 3,
        metadata: { secreto: 'mesa' },
        closedAt: new Date().toISOString(),
        publishedAt: new Date().toISOString(),
      },
    ],
    roundSnapshots: {},
    qualifications: {},
    qualificationHistory: {},
  };
}

describe('STEP 3G — P1-2: cliente del juez (Chromium real)', () => {
  let server: http.Server;
  let baseUrl = '';
  let tempDbPath = '';
  let tempUserDataDir = '';
  let chromiumExecutablePath = '';
  let bundleJs = '';
  let officialBefore = '';

  before(async () => {
    officialBefore = md5(OFFICIAL_DB_PATH);
    chromiumExecutablePath = resolveChromiumPath();

    const built = await esbuild.build({
      stdin: {
        contents: `
          import * as apiModule from './src/services/api.ts';
          import * as roundResults from './src/utils/roundResults.ts';
          import * as scoring from './src/utils/scoringCalculations.ts';
          import * as roundScope from './src/services/roundScope.ts';
          import * as panelEngine from './src/services/judgePanelEngine.ts';
          window.DanzaJudge = {
            api: apiModule.api,
            calculateRoundResults: roundResults.calculateRoundResults,
            detectTies: scoring.detectTies,
            resolveEffectiveRoundPanel: panelEngine.resolveEffectiveRoundPanel,
            roundScope,
          };
        `,
        resolveDir: process.cwd(),
        loader: 'ts',
      },
      bundle: true,
      format: 'iife',
      write: false,
      target: 'es2022',
      define: { 'process.env.NODE_ENV': '"test"' },
    });
    bundleJs = built.outputFiles[0].text;
    assert.ok(bundleJs.length > 1000, 'bundle del cliente compilado');

    tempDbPath = path.join(
      os.tmpdir(),
      `step3g_browser_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
    );
    fs.writeFileSync(tempDbPath, JSON.stringify(makeState(), null, 2), 'utf-8');
    tempUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome_3gb_'));

    const app = createApp({ dbPath: tempDbPath, isProduction: false });
    app.get('/step3g-bundle.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.send(bundleJs);
    });
    app.get('/step3g-harness', (_req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>3G judge</title>
<script src="/step3g-bundle.js"></script></head><body><div id="ok">listo</div></body></html>`);
    });

    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  });

  after(async () => {
    (server as any)?.closeAllConnections?.();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    try {
      if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
      fs.rmSync(tempUserDataDir, { recursive: true, force: true });
    } catch {}
    assert.equal(md5(OFFICIAL_DB_PATH), officialBefore, 'server_db.json intacto');
    assert.equal(officialBefore, EXPECTED_OFFICIAL_MD5, 'MD5 oficial esperado');
  });

  it('A-H: el juez opera sin configuración administrativa', async () => {
    const context = await chromium.launchPersistentContext(tempUserDataDir, {
      executablePath: chromiumExecutablePath,
      headless: true,
    });
    try {
      const page = await context.newPage();
      await page.goto(`${baseUrl}/step3g-harness`, { waitUntil: 'load' });

      const result = await page.evaluate(async (roundId: string) => {
        const D: any = (window as any).DanzaJudge;
        // A. login real del juez
        const login = await D.api.login('juez3gb', 'JuezFuerte1x');
        const state: any = D.api.getState();
        const round = (state.rounds || []).find((r: any) => r.id === roundId);
        const category = (state.categories || []).find((c: any) => c.id === 'cat-3gb');
        const modality = category.modalities[0];

        // B. membresía visible
        const membership = round.judgePanel.assignedJudgeIds;

        // F/G/H. el cliente reproduce lo que hace PodiumView
        const panel = D.resolveEffectiveRoundPanel(roundId, state).panel.assignedJudgeIds;
        const summary = D.calculateRoundResults({
          category,
          modality,
          dancers: state.dancers,
          scores: state.scores,
          competition: state.competition,
          judgePanel: panel,
          roundId,
          roundType: 'final',
          additionalMedalists:
            typeof round.medalScope?.lastAwardedRank === 'number'
              ? Math.max(0, round.medalScope.lastAwardedRank - 3)
              : undefined,
        });

        const tie = summary.tieDetectionResult.ties.find(
          (t: any) => t.participantIds.includes('e4') && t.participantIds.includes('e5')
        );

        return {
          loginOk: Boolean(login && (login.success !== false)),
          membership,
          roundKeys: Object.keys(round),
          modalityKeys: Object.keys(modality),
          hasAdditionalMedalistsRound: 'additionalMedalists' in round,
          hasAdditionalMedalistsModality: 'additionalMedalists' in modality,
          hasQualifyingSlots: 'qualifyingSlots' in round,
          hasVersion: 'version' in round,
          hasMetadata: 'metadata' in round,
          hasQuorum: Boolean(round.judgePanel?.quorum),
          medalScope: round.medalScope ?? null,
          tieRelevant: Boolean(tie && tie.requiresDebateNotification),
          leaderScore: summary.rankedResults[0]?.finalNetScore,
          leaderRank: summary.rankedResults[0]?.rank,
          hasDebateTies: Boolean(summary.tieDetectionResult.hasDebateTies),
        };
      }, ROUND_ID);

      // A
      assert.equal(result.loginOk, true, 'A: el login del juez debe funcionar');
      // B
      assert.deepEqual(result.membership, ['usr-juez-1'], 'B: membresía del panel visible');
      // C
      assert.equal(result.hasVersion, false, 'C: version oculto');
      assert.equal(result.hasMetadata, false, 'C: metadata oculto');
      assert.equal(result.hasQualifyingSlots, false, 'C: qualifyingSlots oculto');
      assert.equal(result.hasQuorum, false, 'C: quórum oculto');
      // D
      assert.equal(result.hasAdditionalMedalistsRound, false, 'D: additionalMedalists oculto (ronda)');
      assert.equal(result.hasAdditionalMedalistsModality, false, 'D: additionalMedalists oculto (modalidad)');
      // E
      assert.equal(result.medalScope?.lastAwardedRank, 3 + ADDITIONAL_MEDALISTS, 'E: derivado presente');
      // F
      assert.equal(result.tieRelevant, true, 'F: el empate 4-5 sigue siendo accionable');
      assert.equal(result.hasDebateTies, true, 'F: hasDebateTies verdadero');
      // H
      assert.ok(
        typeof result.leaderScore === 'number' && result.leaderScore > 0,
        `H: el podio no debe quedar en ceros (recibido ${result.leaderScore})`
      );
      assert.equal(result.leaderRank, 1, 'H: el ranking se calcula');
    } finally {
      await context.close();
    }
  });
});
