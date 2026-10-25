/**
 * STEP 3G — WS-F: vocabulario de auditoría (ADR-3G-009, AC-3G-14)
 *
 * Contrato: §13 y AC-3G-14.
 *
 * - `round_finalized` y `round_quorum_failed` quedan RETIRADOS (eran inertes).
 * - `official_absence_confirmed` existe y se emite con actor y sello de tiempo.
 * - El registro sigue siendo append-only.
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

describe('STEP 3G — WS-F: vocabulario de auditoría', () => {
  it('A-01: las acciones inertes ya no están declaradas', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/types/domain.ts'),
      'utf-8'
    );
    assert.ok(!source.includes("'round_finalized'"), 'round_finalized debe estar retirada');
    assert.ok(!source.includes("'round_quorum_failed'"), 'round_quorum_failed debe estar retirada');
    assert.ok(
      source.includes("'official_absence_confirmed'"),
      'official_absence_confirmed debe existir en el vocabulario'
    );
  });

  describe('emisión en POST /api/dancers/:id/official-absence', () => {
    let tempDbPath = '';
    let server: http.Server | null = null;
    let baseUrl = '';
    let officialBefore = '';

    const start = async () => {
      const state = {
        schemaVersion: 3,
        version: 1,
        competition: { minScore: 5, maxScore: 10 },
        users: [
          { id: 'usr-admin', username: 'admin3ga', name: 'Admin', role: 'admin', passwordHash: hashPassword('AdminFuerte1x') },
        ],
        categories: [
          {
            id: 'cat-3ga',
            name: 'Cat',
            order: 1,
            modalities: [{ id: 'mod-3ga', categoryId: 'cat-3ga', name: 'Mod', order: 1, assignedJudgeIds: [] }],
          },
        ],
        criteria: INITIAL_CRITERIA,
        dancers: [{ id: 'dan-3ga-1', name: 'P', categoryId: 'cat-3ga', modalityId: 'mod-3ga' }],
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        judgeActiveDancers: {},
        dismissedDebateVoteIds: [],
        tieResolutions: {},
        qualify: undefined,
        qualifications: {},
        qualificationHistory: {},
        roundSnapshots: {},
        rounds: [],
        processedOperations: {},
        auditLog: [],
        scoreReviewRequests: [],
        competitions: [],
        editions: [],
        rulesets: [],
        rulesetVersions: [],
        rubrics: [],
        penaltyDefinitions: [],
      };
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

    before(async () => {
      officialBefore = md5(OFFICIAL_DB_PATH);
      tempDbPath = path.join(
        os.tmpdir(),
        `step3g_audit_vocab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
      );
      await start();
    });

    after(async () => {
      await stop();
      try {
        if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
      } catch {}
      assert.equal(md5(OFFICIAL_DB_PATH), officialBefore, 'server_db.json intacto');
      assert.equal(officialBefore, EXPECTED_OFFICIAL_MD5, 'MD5 oficial esperado');
    });

    it('A-02: confirmar ausencia oficial emite official_absence_confirmed con actor', async () => {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin3ga', password: 'AdminFuerte1x' }),
      });
      assert.equal(loginRes.status, 200);
      const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';

      const absence = await fetch(`${baseUrl}/api/dancers/dan-3ga-1/official-absence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ confirmed: true, reason: 'No se presentó a tarima' }),
      });
      assert.equal(absence.status, 200, JSON.stringify(await absence.clone().json().catch(() => null)));

      const auditRes = await fetch(`${baseUrl}/api/audit`, { headers: { Cookie: cookie } });
      assert.equal(auditRes.status, 200);
      const auditBody = await auditRes.json();
      const entries: any[] = auditBody.entries || auditBody.auditLog || auditBody;
      const entry = entries.find((e: any) => e.action === 'official_absence_confirmed');
      assert.ok(entry, 'debe existir la entrada official_absence_confirmed');
      assert.equal(entry.userId, 'usr-admin');
      assert.ok(typeof entry.timestamp === 'string' && entry.timestamp.length > 0);
    });
  });
});
