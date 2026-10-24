/**
 * STEP 3F — MIGRACIÓN V2→V3: idempotencia y cuádruplo legacy intacto
 *
 * Contrato: §16 (Persistence / Migration) y §20 (Backward Compatibility) de
 * `docs/PHASE 3 — STEP 3F — ARCHITECTURE CONTRACT.md`.
 *
 * Invariantes que demuestra este archivo:
 *
 * 1. `migrateStateV2ToV3` es IDEMPOTENTE: una base ya en V3 se devuelve tal cual
 *    (no se reescribe ni se muta).
 * 2. Fija `schemaVersion: 3`.
 * 3. Crea `qualifications: {}` si falta y conserva las existentes.
 * 4. Añade `version: 0` a las rondas que no lo tienen, sin pisar el token vigente.
 * 5. NO reescribe el CUÁDRUPLO LEGACY de una ronda migrada:
 *    `(id = round-${cat}-${mod}, legacyRoundKey = ${cat}_${mod},
 *      rulesetVersionId = 'ruleset-legacy-v1', sin snapshot)`.
 *    Tras la migración, `isLegacyDefaultRound` sigue devolviendo `true`.
 * 6. Datos malformados (`rounds` no-array, `qualifications` como array): la
 *    migración NO revienta y deja un estado coherente.
 *
 * El archivo NO toca `server_db.json`: todo es motor puro, en memoria.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { migrateStateV1ToV2, migrateStateV2ToV3 } from '../src/server/persistence.ts';
import { isLegacyDefaultRound } from '../src/services/roundScope.ts';
import type { Round } from '../src/types/domain.ts';

const OFFICIAL_DB_PATH = path.resolve(process.cwd(), 'server_db.json');
const EXPECTED_OFFICIAL_MD5 = '7ea3a9cd4e475ad9a17a9b0c6e80c4f0';

function computeMd5(filePath: string): string {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

/** Forma mínima del estado tras la migración (evita `any` implícito). */
interface MigratedState {
  schemaVersion?: number;
  qualifications?: Record<string, unknown>;
  rounds?: Round[];
  [key: string]: unknown;
}

const LEGACY_CATEGORY_ID = 'cat-salsa';
const LEGACY_MODALITY_ID = 'mod-on1';
const LEGACY_ROUND_ID = `round-${LEGACY_CATEGORY_ID}-${LEGACY_MODALITY_ID}`;
const LEGACY_ROUND_KEY = `${LEGACY_CATEGORY_ID}_${LEGACY_MODALITY_ID}`;

/**
 * Ronda legacy canónica: la que sintetiza `migrateStateV1ToV2`.
 * NO tiene `snapshot` (esa es la cuarta pata del cuádruplo protegido).
 */
function buildLegacyRound(): Round {
  return {
    id: LEGACY_ROUND_ID,
    categoryId: LEGACY_CATEGORY_ID,
    modalityId: LEGACY_MODALITY_ID,
    name: 'Salsa - Pareja On1 / On2',
    type: 'final',
    sequenceOrder: 1,
    status: 'draft',
    rulesetVersionId: 'ruleset-legacy-v1',
    legacyRoundKey: LEGACY_ROUND_KEY,
    isPanelLocked: false,
    judgePanel: {
      roundId: LEGACY_ROUND_ID,
      assignedJudgeIds: ['usr-juez-1'],
      quorum: { mode: 'minimum_count', minJudgeCount: 1 },
    },
  };
}

function buildV2State(): Record<string, unknown> {
  return {
    version: 7,
    schemaVersion: 2,
    competition: { minScore: 5, maxScore: 10 },
    criteria: [{ id: 'crit-tecnica', name: 'Técnica', order: 1, active: true }],
    categories: [
      {
        id: LEGACY_CATEGORY_ID,
        name: 'Salsa',
        order: 1,
        modalities: [
          {
            id: LEGACY_MODALITY_ID,
            categoryId: LEGACY_CATEGORY_ID,
            name: 'Pareja On1 / On2',
            rulesetVersionId: 'ruleset-legacy-v1',
            assignedJudgeIds: ['usr-juez-1'],
          },
        ],
      },
    ],
    rounds: [buildLegacyRound()],
    roundSnapshots: {},
    scores: [],
    auditLog: [],
  };
}

describe('STEP 3F — MIGRACIÓN V2→V3: idempotencia y cuádruplo legacy intacto', () => {
  test('la base oficial server_db.json no se toca durante estas pruebas', () => {
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'server_db.json debe permanecer intacto'
    );
  });

  test('una base ya en V3 se devuelve sin cambios (idempotencia)', () => {
    const alreadyV3 = {
      version: 11,
      schemaVersion: 3,
      qualifications: { 'round-x': { roundId: 'round-x', qualifiedCount: 1 } },
      rounds: [{ ...buildLegacyRound(), version: 4 }],
      roundSnapshots: {},
      scores: [],
      auditLog: [],
    };
    const snapshotBefore = JSON.parse(JSON.stringify(alreadyV3));

    const migrated = migrateStateV2ToV3(alreadyV3) as MigratedState;

    assert.deepEqual(migrated, snapshotBefore, 'Una base V3 debe volver idéntica.');
    assert.equal(migrated.schemaVersion, 3);
    assert.equal(migrated.qualifications?.['round-x'] !== undefined, true);
    assert.equal(migrated.rounds?.[0].version, 4, 'El token de versión no se reinicia.');
  });

  test('aplicar la migración dos veces produce el mismo resultado que aplicarla una vez', () => {
    const v2 = buildV2State();

    const once = migrateStateV2ToV3(v2) as MigratedState;
    const twice = migrateStateV2ToV3(migrateStateV2ToV3(v2)) as MigratedState;

    assert.deepEqual(twice, once, 'La segunda pasada no debe cambiar nada.');
    assert.equal(twice.schemaVersion, 3);
  });

  test('la migración fija schemaVersion 3 en una base V2', () => {
    const v2 = buildV2State();
    assert.equal(v2.schemaVersion, 2);

    const migrated = migrateStateV2ToV3(v2) as MigratedState;

    assert.equal(migrated.schemaVersion, 3);
  });

  test('la migración crea la colección qualifications vacía cuando falta', () => {
    const v2 = buildV2State();
    assert.equal('qualifications' in v2, false);

    const migrated = migrateStateV2ToV3(v2) as MigratedState;

    assert.deepEqual(migrated.qualifications, {});
    assert.equal(Array.isArray(migrated.qualifications), false);
  });

  test('la migración conserva las cualificaciones ya existentes', () => {
    const v2 = buildV2State();
    (v2 as Record<string, unknown>).qualifications = {
      'round-ya-publicada': { roundId: 'round-ya-publicada', qualifiedCount: 2 },
    };

    const migrated = migrateStateV2ToV3(v2) as MigratedState;

    assert.equal(migrated.qualifications?.['round-ya-publicada'] !== undefined, true);
    assert.deepEqual(
      (migrated.qualifications?.['round-ya-publicada'] as { qualifiedCount: number }).qualifiedCount,
      2
    );
  });

  test('la migración añade version 0 a las rondas que no lo tienen y respeta el token vigente', () => {
    const v2 = buildV2State();
    const modern = {
      id: 'round-moderna',
      categoryId: LEGACY_CATEGORY_ID,
      modalityId: LEGACY_MODALITY_ID,
      name: 'Ronda moderna',
      type: 'preliminary',
      sequenceOrder: 2,
      status: 'draft',
      rulesetVersionId: 'ruleset-mundial-v1',
      judgePanel: {
        roundId: 'round-moderna',
        assignedJudgeIds: ['usr-juez-2'],
        quorum: { mode: 'minimum_count', minJudgeCount: 1 },
      },
    };
    const withToken = { ...modern, id: 'round-con-token', version: 9 };
    (v2 as Record<string, unknown>).rounds = [buildLegacyRound(), modern, withToken];

    const migrated = migrateStateV2ToV3(v2) as MigratedState;
    const rounds = migrated.rounds ?? [];

    assert.equal(rounds.length, 3);
    assert.equal(rounds[0].version, 0, 'La ronda legacy sin token recibe version 0.');
    assert.equal(rounds[1].version, 0, 'La ronda moderna sin token recibe version 0.');
    assert.equal(rounds[2].version, 9, 'El token vigente NO se pisa.');
  });

  test('el cuádruplo legacy sobrevive intacto y sigue siendo legacy (isLegacyDefaultRound = true)', () => {
    const v2 = buildV2State();

    const migrated = migrateStateV2ToV3(v2) as MigratedState;
    const round = (migrated.rounds ?? []).find((r) => r.id === LEGACY_ROUND_ID);

    assert.ok(round, 'La ronda legacy debe seguir existiendo tras la migración.');
    assert.equal(round.id, LEGACY_ROUND_ID);
    assert.equal(round.legacyRoundKey, LEGACY_ROUND_KEY);
    assert.equal(round.rulesetVersionId, 'ruleset-legacy-v1');
    assert.equal(round.snapshot, undefined, 'La migración NO debe crear un snapshot.');

    assert.equal(
      isLegacyDefaultRound(round, migrated.rounds),
      true,
      'La ronda migrada debe seguir reconociéndose como ronda legacy por defecto.'
    );
  });

  test('la migración NO auto-promueve la ronda legacy ni altera su panel', () => {
    const v2 = buildV2State();
    const original = buildLegacyRound();

    const migrated = migrateStateV2ToV3(v2) as MigratedState;
    const round = (migrated.rounds ?? []).find((r) => r.id === LEGACY_ROUND_ID)!;

    assert.equal(round.status, original.status, 'C6: la ronda legacy no se auto-promueve.');
    assert.notEqual(round.status, 'ready');
    assert.notEqual(round.status, 'open');
    assert.deepEqual(round.judgePanel.assignedJudgeIds, original.judgePanel.assignedJudgeIds);
    assert.deepEqual(round.judgePanel.quorum, original.judgePanel.quorum);
    assert.equal(round.isPanelLocked, original.isPanelLocked);
  });

  test('encadenar V1→V2→V3 conserva el cuádruplo legacy sintetizado', () => {
    const v1 = {
      version: 1,
      competition: { minScore: 5, maxScore: 10 },
      criteria: [{ id: 'crit-tecnica', name: 'Técnica', order: 1, active: true }],
      categories: [
        {
          id: LEGACY_CATEGORY_ID,
          name: 'Salsa',
          order: 1,
          modalities: [
            {
              id: LEGACY_MODALITY_ID,
              categoryId: LEGACY_CATEGORY_ID,
              name: 'Pareja On1 / On2',
              rulesetVersionId: 'ruleset-legacy-v1',
              assignedJudgeIds: ['usr-juez-1'],
            },
          ],
        },
      ],
      scores: [],
      auditLog: [],
    };

    const v2 = migrateStateV1ToV2(v1) as MigratedState;
    const v3 = migrateStateV2ToV3(v2) as MigratedState;
    const round = (v3.rounds ?? []).find((r) => r.id === LEGACY_ROUND_ID);

    assert.ok(round, 'La ronda legacy sintetizada debe existir.');
    assert.equal(round.legacyRoundKey, LEGACY_ROUND_KEY);
    assert.equal(round.rulesetVersionId, 'ruleset-legacy-v1');
    assert.equal(round.snapshot, undefined);
    assert.equal(round.version, 0, 'Solo se AGREGA el token de versión.');
    assert.equal(isLegacyDefaultRound(round, v3.rounds), true);
    assert.equal(v3.schemaVersion, 3);
    assert.deepEqual(v3.qualifications, {});
  });

  test('datos malformados: rounds no es un arreglo → la migración no revienta y deja un estado coherente', () => {
    const malformed = {
      version: 3,
      schemaVersion: 2,
      rounds: { no: 'es un arreglo' },
      scores: [],
    };

    let migrated: MigratedState | undefined;
    assert.doesNotThrow(() => {
      migrated = migrateStateV2ToV3(malformed) as MigratedState;
    });

    assert.ok(migrated);
    assert.equal(migrated.schemaVersion, 3);
    assert.deepEqual(migrated.qualifications, {});
    assert.deepEqual(migrated.rounds, { no: 'es un arreglo' }, 'No se debe inventar un arreglo de rondas.');
  });

  test('datos malformados: qualifications es un arreglo → la migración no revienta y normaliza la colección', () => {
    const malformed = {
      version: 3,
      schemaVersion: 2,
      qualifications: ['no', 'es', 'un', 'mapa'],
      rounds: [buildLegacyRound()],
    };

    let migrated: MigratedState | undefined;
    assert.doesNotThrow(() => {
      migrated = migrateStateV2ToV3(malformed) as MigratedState;
    });

    assert.ok(migrated);
    assert.equal(migrated.schemaVersion, 3);
    assert.deepEqual(migrated.qualifications, {}, 'Un array de cualificaciones no puede perdurar.');
    assert.equal(Array.isArray(migrated.qualifications), false);
    assert.equal(migrated.rounds?.[0].version, 0);
    assert.equal(isLegacyDefaultRound(migrated.rounds?.[0], migrated.rounds), true);
  });

  test('la migración NO muta el estado de entrada', () => {
    const v2 = buildV2State();

    migrateStateV2ToV3(v2);

    assert.equal(v2.schemaVersion, 2, 'La entrada no debe quedar marcada como V3.');
    assert.equal('qualifications' in v2, false, 'La entrada no debe recibir la colección nueva.');
    assert.equal((v2.rounds as Round[])[0].version, undefined, 'La entrada no debe recibir tokens.');
  });

  test('la base oficial server_db.json sigue intacta al terminar', () => {
    assert.equal(
      computeMd5(OFFICIAL_DB_PATH),
      EXPECTED_OFFICIAL_MD5,
      'CRÍTICO: server_db.json no debe ser modificado por estas pruebas'
    );
  });
});
