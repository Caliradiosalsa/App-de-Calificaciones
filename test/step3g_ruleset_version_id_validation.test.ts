/**
 * STEP 3G — WS-H: validación determinista de `rulesetVersionId` (ADR-3G-011)
 *
 * Contrato: §15 y AC-3G-13 de `docs/PHASE 3 — STEP 3G — ARCHITECTURE CONTRACT.md`.
 *
 * Cadena determinista: payload → category.editionId → edition.activeRulesetVersionId →
 * rulesetVersions.find(isLocked). Un `rulesetVersionId` declarado desconocido NO se
 * sintetiza en silencio. La base es temporal; `server_db.json` no se toca.
 */

import { test, describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.ts';
import { hashPassword } from '../src/server/auth.ts';
import { INITIAL_CRITERIA } from '../src/types/scoring.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

function md5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

interface Scenario {
  versions?: any[];
  editions?: any[];
  competitions?: any[];
  rubrics?: any[];
  categoryEditionId?: string;
}

function makeState(scenario: Scenario): any {
  return {
    schemaVersion: 3,
    version: 1,
    competition: { minScore: 5, maxScore: 10 },
    users: [
      { id: 'usr-admin', username: 'admin3gr', name: 'Admin', role: 'admin', passwordHash: hashPassword('AdminFuerte1x') },
      { id: 'usr-juez-1', username: 'juez3gr', name: 'Juez', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('JuezFuerte1x') },
    ],
    competitions: scenario.competitions ?? [],
    editions: scenario.editions ?? [],
    rubrics: scenario.rubrics ?? [],
    rulesetVersions: scenario.versions ?? [],
    rulesets: [],
    penaltyDefinitions: [],
    categories: [
      {
        id: 'cat-3gr',
        name: 'Categoría 3GR',
        order: 1,
        ...(scenario.categoryEditionId ? { editionId: scenario.categoryEditionId } : {}),
        modalities: [
          {
            id: 'mod-3gr',
            categoryId: 'cat-3gr',
            name: 'Modalidad 3GR',
            order: 1,
            roundType: 'final',
            assignedJudgeIds: ['usr-juez-1'],
          },
        ],
      },
    ],
    criteria: INITIAL_CRITERIA,
    dancers: [
      { id: 'dan-3gr-1', name: 'Participante', categoryId: 'cat-3gr', modalityId: 'mod-3gr' },
    ],
    scores: [],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    qualifications: {},
    qualificationHistory: {},
    roundSnapshots: {},
    rounds: [],
    processedOperations: {},
    auditLog: [],
    scoreReviewRequests: [],
  };
}

describe('STEP 3G — WS-H: validación determinista de rulesetVersionId', () => {
  let tempDbPath = '';
  let server: http.Server | null = null;
  let baseUrl = '';
  let officialBefore = '';

  const start = async (state: any) => {
    if (server) await stop();
    fs.writeFileSync(tempDbPath, JSON.stringify(state, null, 2), 'utf-8');
    const app = createApp({ dbPath: tempDbPath, isProduction: false });
    server = http.createServer(app as any);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server!.address() as any).port}`;
  };

  const stop = async () => {
    if (!server) return;
    (server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  };

  const login = async (username: string, password: string) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie')?.split(';')[0] || '';
  };

  const createRound = async (cookie: string, body: any) => {
    const res = await fetch(`${baseUrl}/api/rounds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ categoryId: 'cat-3gr', modalityId: 'mod-3gr', name: 'Ronda', type: 'final', ...body }),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  before(() => {
    officialBefore = md5(OFFICIAL_DB_PATH);
    tempDbPath = path.join(
      os.tmpdir(),
      `step3g_ruleset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
    );
  });

  after(async () => {
    await stop();
    try {
      if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
    } catch {}
    assert.equal(md5(OFFICIAL_DB_PATH), officialBefore, 'server_db.json intacto');
    assert.equal(officialBefore, EXPECTED_OFFICIAL_MD5, 'MD5 oficial esperado');
  });

  it('R-01: versión declarada inexistente → 422 ruleset_version_not_found (sin sintetizar)', async () => {
    await start(
      makeState({
        versions: [{ id: 'rv-real', rulesetId: 'rs-1', status: 'active', name: 'v1', versionNumber: 1 }],
      })
    );
    const admin = await login('admin3gr', 'AdminFuerte1x');
    const res = await createRound(admin, { rulesetVersionId: 'rv-inexistente' });
    assert.equal(res.status, 422, JSON.stringify(res.data));
    assert.equal(res.data.code, 'ruleset_version_not_found', JSON.stringify(res.data));
  });

  it('R-02: versión declarada en estado no utilizable → 409 ruleset_version_not_usable', async () => {
    await start(
      makeState({
        versions: [
          { id: 'rv-draft', rulesetId: 'rs-1', status: 'draft', name: 'borrador', versionNumber: 1 },
          { id: 'rv-arch', rulesetId: 'rs-1', status: 'archived', name: 'archivado', versionNumber: 2 },
        ],
      })
    );
    const admin = await login('admin3gr', 'AdminFuerte1x');
    const draft = await createRound(admin, { rulesetVersionId: 'rv-draft' });
    assert.equal(draft.status, 409, JSON.stringify(draft.data));
    assert.equal(draft.data.code, 'ruleset_version_not_usable');
    const archived = await createRound(admin, { rulesetVersionId: 'rv-arch' });
    assert.equal(archived.status, 409);
    assert.equal(archived.data.code, 'ruleset_version_not_usable');
  });

  it('R-03: versión declarada activa → 201 y la ronda la conserva', async () => {
    await start(
      makeState({
        versions: [{ id: 'rv-ok', rulesetId: 'rs-1', status: 'active', name: 'activo', versionNumber: 1 }],
      })
    );
    const admin = await login('admin3gr', 'AdminFuerte1x');
    const res = await createRound(admin, { rulesetVersionId: 'rv-ok' });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(res.data.round.rulesetVersionId, 'rv-ok');
  });

  it('R-04: sin declarar y sin referencia resoluble → 422 ruleset_version_required', async () => {
    await start(
      makeState({
        // Hay versiones, pero ninguna bloqueada ni ligada a la edición de la categoría.
        versions: [{ id: 'rv-suelto', rulesetId: 'rs-1', status: 'active', name: 'suelto', versionNumber: 1 }],
      })
    );
    const admin = await login('admin3gr', 'AdminFuerte1x');
    const res = await createRound(admin, {});
    assert.equal(res.status, 422, JSON.stringify(res.data));
    assert.equal(res.data.code, 'ruleset_version_required', JSON.stringify(res.data));
  });

  it('R-05: estado sin versiones → fallback explícito legacy, 201', async () => {
    await start(makeState({ versions: [] }));
    const admin = await login('admin3gr', 'AdminFuerte1x');
    const res = await createRound(admin, {});
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(res.data.round.rulesetVersionId, 'ruleset-legacy-v1');
  });

  it('R-06: legacy declarado en estado versionado que no lo contiene → 422', async () => {
    await start(
      makeState({
        versions: [{ id: 'rv-x', rulesetId: 'rs-1', status: 'active', name: 'x', versionNumber: 1 }],
      })
    );
    const admin = await login('admin3gr', 'AdminFuerte1x');
    const res = await createRound(admin, { rulesetVersionId: 'ruleset-legacy-v1' });
    assert.equal(res.status, 422, JSON.stringify(res.data));
    assert.equal(res.data.code, 'ruleset_version_not_found');
  });

  it('R-07: resuelve por edition.activeRulesetVersionId (cadena determinista)', async () => {
    await start(
      makeState({
        versions: [
          { id: 'rv-ed', rulesetId: 'rs-1', status: 'active', name: 'ed', versionNumber: 1 },
        ],
        competitions: [{ id: 'comp-1', name: 'Comp', activeEditionId: 'ed-1' }],
        editions: [{ id: 'ed-1', competitionId: 'comp-1', activeRulesetVersionId: 'rv-ed', name: 'Ed' }],
        categoryEditionId: 'ed-1',
      })
    );
    const admin = await login('admin3gr', 'AdminFuerte1x');
    const res = await createRound(admin, {});
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(res.data.round.rulesetVersionId, 'rv-ed');
  });

  it('R-08: referencia inferida colgante → 422 not_found (no se cae a required)', async () => {
    await start(
      makeState({
        versions: [{ id: 'rv-real', rulesetId: 'rs-1', status: 'active', name: 'v', versionNumber: 1 }],
        competitions: [{ id: 'comp-1', name: 'Comp', activeEditionId: 'ed-1' }],
        editions: [{ id: 'ed-1', competitionId: 'comp-1', activeRulesetVersionId: 'rv-fantasma', name: 'Ed' }],
        categoryEditionId: 'ed-1',
      })
    );
    const admin = await login('admin3gr', 'AdminFuerte1x');
    const res = await createRound(admin, {});
    assert.equal(res.status, 422, JSON.stringify(res.data));
    assert.equal(res.data.code, 'ruleset_version_not_found', JSON.stringify(res.data));
  });
});
