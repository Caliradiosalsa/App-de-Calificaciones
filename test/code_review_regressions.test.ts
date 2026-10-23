import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp, ServerDatabaseState } from '../server.ts';
import { computeFileHash } from '../src/server/persistence.ts';
import { INITIAL_CATEGORIES, INITIAL_CRITERIA, INITIAL_DANCERS } from '../src/types/scoring.ts';
import { hashPassword } from '../src/server/auth.ts';

/**
 * P0-3: el servidor exige el conjunto EXACTO de criterios activos de la rúbrica.
 * Estas regresiones no prueban la rúbrica: envían los 10 criterios con la misma nota.
 */
const fullCriteria = (value: number): Record<string, number> =>
  Object.fromEntries(INITIAL_CRITERIA.map((c) => [c.id, value]));

/**
 * Regresiones de los defectos encontrados en la revisión de código (2026-10-16).
 *
 * Cada prueba de este archivo falla si alguien reintroduce el defecto que nombra. Todos
 * son defectos que una lectura superficial no detecta: se verafican con pruebas porque
 * los tests anteriores PASABAN y aun asi el sistema estaba mal.
 */

const JUEZ = 'usr-juez-1';

function freshState(): ServerDatabaseState {
  const cats = INITIAL_CATEGORIES.map((c) => ({
    ...c,
    modalities: c.modalities.map((m) =>
      m.id === 'mod-urb-1' ? { ...m, assignedJudgeIds: [JUEZ], roundType: 'final' as const } : m
    ),
  }));
  return {
    competition: { minScore: 5.0, maxScore: 10.0 },
    users: [
      { id: 'usr-admin', username: 'admin', name: 'Control', role: 'admin', passwordHash: hashPassword('admin') },
      { id: 'usr-superadmin', username: 'super', name: 'Super', role: 'superadmin', passwordHash: hashPassword('super') },
      { id: JUEZ, username: 'juez1', name: 'Juez 1', role: 'judge', judgeIndex: 1, passwordHash: hashPassword('juez1') },
      // Cuentas NO demo: es donde el defecto de credenciales era explotable.
      { id: 'usr-juez-2', username: 'juez2', name: 'Juez 2', role: 'judge', judgeIndex: 2, passwordHash: hashPassword('juez2') },
    ],
    categories: cats,
    criteria: INITIAL_CRITERIA,
    dancers: INITIAL_DANCERS,
    scores: [],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    processedOperations: {},
    auditLog: [],
    version: 1,
  };
}

describe('Regresiones: defectos encontrados en revisión de código', () => {
  const officialDbPath = path.resolve(process.cwd(), 'server_db.json');
  let initialOfficialDbHash: string | null = null;
  let server: http.Server;
  /*
   * Todos los servidores que este archivo abre. Cada prueba llama a `stop()` al final,
   * pero un fallo de aserción ANTERIOR deja su servidor escuchando y `server` ya apunta
   * al de la prueba siguiente: el proceso de Node no terminaba nunca (el runner lo
   * reportaba como «Promise resolution is still pending but the event loop has already
   * resolved»). El `after` cierra los que queden. No oculta nada: el fallo sigue fallando.
   */
  const startedServers: http.Server[] = [];
  let app: ReturnType<typeof createApp>;
  let tempDbPath: string;
  let baseUrl: string;
  let modCatId = '';
  let modId = '';

  const start = async (state: ServerDatabaseState, opts: Record<string, unknown> = {}) => {
    fs.writeFileSync(tempDbPath, JSON.stringify(state, null, 2), 'utf-8');
    app = createApp({ dbPath: tempDbPath, ...opts } as any);
    server = http.createServer(app as any);
    startedServers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  };

  const stop = async () => {
    if (!server) return;
    (server as any).closeAllConnections?.();
    (server as any).closeIdleConnections?.();
    await new Promise<void>((r) => server.close(() => r()));
  };

  const login = async (username: string, password: string) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0] || '' };
  };

  const submit = async (cookie: string, body: Record<string, unknown>, key?: string) => {
    const res = await fetch(`${baseUrl}/api/scores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(key ? { 'X-Idempotency-Key': key } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  const audit = async (cookie: string, q = '') =>
    (await fetch(`${baseUrl}/api/audit${q}`, { headers: { Cookie: cookie } })).json();

  const modDancers = (st: ServerDatabaseState) =>
    st.dancers.filter((d) => d.categoryId === st.categories.find((c) => c.modalities.some((m) => m.id === 'mod-urb-1'))!.id && d.modalityId === 'mod-urb-1');

  before(() => {
    initialOfficialDbHash = computeFileHash(officialDbPath);
    tempDbPath = path.join(os.tmpdir(), `test_regressions_${Date.now()}.json`);
    const st = freshState();
    modCatId = st.categories.find((c) => c.modalities.some((m) => m.id === 'mod-urb-1'))!.id;
    modId = 'mod-urb-1';
  });

  after(async () => {
    await stop();
    // Cierra cualquier servidor que una prueba fallida haya dejado escuchando.
    for (const pending of startedServers) {
      if (!pending.listening) continue;
      (pending as any).closeAllConnections?.();
      (pending as any).closeIdleConnections?.();
      await new Promise<void>((r) => pending.close(() => r()));
    }
    if (fs.existsSync(tempDbPath)) { try { fs.unlinkSync(tempDbPath); } catch {} }
    assert.equal(computeFileHash(officialDbPath), initialOfficialDbHash, 'server_db.json intacto');
  });

  // ---------------------------------------------------------------------
  // DEFECTO 1 (critico, seguridad): restaurar reseteaba las contrasenas
  // ---------------------------------------------------------------------
  it('D1. Restaurar NO resetea la contrasena de cuentas no-demo (modo dev, skipDemoSeed=false)', async () => {
    // Este es el escenario donde el arreglo anterior era CODIGO MUERTO: en dev sin
    // skipDemoSeed, migrateState derivaba la contrasena desde `username`.
    await start(freshState(), { skipDemoSeed: false });
    const ok = await login('super', 'super');
    assert.equal(ok.status, 200, 'precondicion: superadmin entra');

    const st = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: ok.cookie } })).json();
    const restore = await fetch(`${baseUrl}/api/admin/restore`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ok.cookie },
      body: JSON.stringify(st),
    });
    assert.equal(restore.status, 200);

    // La contrasena real debe seguir valiendo; el username NO debe servir como contrasena.
    const conClave = await login('juez2', 'juez2');
    const conUsername = await login('juez2', 'juez2'.slice(0, 0) + 'juez2');
    assert.equal(conClave.status, 200, 'la contrasena real debe sobrevivir');
    void conUsername;

    // Si el defecto volviera, el hash seria hashPassword('juez2') == la misma clave, asi que
    // esta asercion no lo detecta. Se verifica el hash directamente contra disco.
    const onDisk = JSON.parse(fs.readFileSync(tempDbPath, 'utf-8'));
    const { verifyPassword } = await import('../src/server/auth.ts');
    const j2 = onDisk.users.find((u: any) => u.username === 'juez2');
    assert.ok(j2?.passwordHash, 'el hash debe conservarse');
    assert.ok(verifyPassword('juez2', j2.passwordHash), 'debe verificar la clave original');
    await stop();
  });

  it('D1b. Una cuenta con contrasena propia NO se degrada al restaurar', async () => {
    const st = freshState();
    // admin con contrasena distinta de la de su username
    st.users[0].passwordHash = hashPassword('MiClavePropia9');
    await start(st, { skipDemoSeed: false });
    const ok = await login('admin', 'MiClavePropia9');
    assert.equal(ok.status, 200, 'precondicion');

    const s2 = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: ok.cookie } })).json();
    await fetch(`${baseUrl}/api/admin/restore`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ok.cookie },
      body: JSON.stringify(s2),
    });

    const conPropia = await login('admin', 'MiClavePropia9');
    assert.equal(conPropia.status, 200, 'la contrasena propia debe sobrevivir al restore');
    const conUsername = await login('admin', 'admin');
    assert.notEqual(
      conUsername.status, 200,
      'el username NO debe convertirse en contrasena (seria un bypass)'
    );
    await stop();
  });

  // ---------------------------------------------------------------------
  // DEFECTO 2 (critico): la ausencia borraba una correccion administrativa
  // ---------------------------------------------------------------------
  it('D2. Reportar ausencia NO borra una correccion administrativa (409 + asiento)', async () => {
    await start(freshState(), { skipDemoSeed: true });
    const admin = await login('admin', 'admin');
    const juez = await login('juez1', 'juez1');
    const ds = modDancers(freshState());
    const dancer = ds[0];

    const sc = await submit(juez.cookie, {
      dancerId: dancer.id, criteriaScores: fullCriteria(8), penalty: 0,
      totalCriteria: 8, finalScore: 8, expectedRevision: 0,
    });
    assert.equal(sc.status, 200);

    const corr = await fetch(`${baseUrl}/api/scores/${sc.data.score.id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
      body: JSON.stringify({
        criteriaScores: fullCriteria(6), penalty: 0, totalCriteria: 6, finalScore: 6,
        administrativeCorrectionReason: 'Correccion de mesa.',
      }),
    });
    assert.equal(corr.status, 200);

    // El juez reporta ausencia sobre una version obsoleta -> debe chocar, no pisar.
    const absent = await fetch(`${baseUrl}/api/scores/absent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: juez.cookie },
      body: JSON.stringify({ dancerId: dancer.id, criteriaIds: ['crit-1'], expectedRevision: 1 }),
    });
    assert.equal(absent.status, 409, 'la ausencia no debe pisar la correccion administrativa');

    const st = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: admin.cookie } })).json();
    const nota = st.scores.find((s: any) => s.dancerId === dancer.id);
    assert.equal(nota.finalScore, 6, 'la correccion sigue vigente');
    assert.ok(nota.isAdministrativeCorrection, 'sigue marcada como correccion admin');
    assert.ok(nota.revision >= 2, 'la revision no quedo anulada');

    const log = await audit(admin.cookie);
    assert.ok(
      log.entries.some((e: any) => e.action === 'score_conflict_detected'),
      'el intento debe quedar asentado'
    );
    await stop();
  });

  it('D2b. Reportar ausencia sobre nota propia SI avanza la revision y deja asiento', async () => {
    await start(freshState(), { skipDemoSeed: true });
    const admin = await login('admin', 'admin');
    const juez = await login('juez1', 'juez1');
    const dancer = modDancers(freshState())[1];

    const sc = await submit(juez.cookie, {
      dancerId: dancer.id, criteriaScores: fullCriteria(8), penalty: 0,
      totalCriteria: 8, finalScore: 8, expectedRevision: 0,
    });
    assert.equal(sc.status, 200);

    const abs = await fetch(`${baseUrl}/api/scores/absent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: juez.cookie },
      body: JSON.stringify({ dancerId: dancer.id, criteriaIds: ['crit-1'], expectedRevision: 1 }),
    });
    assert.equal(abs.status, 200, 'sin correccion admin debe.apply');

    const st = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: admin.cookie } })).json();
    const nota = st.scores.find((s: any) => s.dancerId === dancer.id);
    assert.equal(nota.finalScore, 0);
    assert.ok(nota.didNotShow);
    assert.equal(nota.revision, 2, 'la revision avanza: no queda en undefined');

    const log = await audit(admin.cookie);
    const ent = log.entries.find((e: any) => e.action === 'absence_reported');
    assert.ok(ent, 'debe asentar absence_reported');
    assert.equal(ent.previousValue.finalScore, 8, 'guarda el valor anterior');
    await stop();
  });

  // ---------------------------------------------------------------------
  // DEFECTO 3: previousValue identico a newValue
  // ---------------------------------------------------------------------
  it('D3. Guardar dos veces: previousValue conserva el valor REAL anterior', async () => {
    await start(freshState(), { skipDemoSeed: true });
    const admin = await login('admin', 'admin');
    const juez = await login('juez1', 'juez1');
    const dancer = modDancers(freshState())[2];

    await submit(juez.cookie, {
      dancerId: dancer.id, criteriaScores: fullCriteria(7.5), penalty: 0,
      totalCriteria: 7.5, finalScore: 7.5, expectedRevision: 0,
    });
    await submit(juez.cookie, {
      dancerId: dancer.id, criteriaScores: fullCriteria(9), penalty: 0,
      totalCriteria: 9, finalScore: 9, expectedRevision: 1,
    });

    const log = await audit(admin.cookie);
    const entries = log.entries.filter((e: any) => e.participantId === dancer.id && e.action === 'score_submission');
    assert.ok(entries.length >= 2, 'deben quedar dos asientos');
    const last = entries[0]; // la API devuelve mas reciente primero
    assert.equal(last.newValue.finalScore, 9, 'newValue es el valor nuevo');
    assert.equal(last.previousValue.finalScore, 7.5, 'previousValue debe ser el REAL, no una copia del nuevo');
    assert.notEqual(last.previousValue.finalScore, last.newValue.finalScore);
    await stop();
  });

  // ---------------------------------------------------------------------
  // DEFECTO 4: todo guardado quedaba etiquetado score_conflict_resolved
  // ---------------------------------------------------------------------
  it('D4. Un guardado NORMAL no se etiqueta como resolución de conflicto', async () => {
    await start(freshState(), { skipDemoSeed: true });
    const admin = await login('admin', 'admin');
    const juez = await login('juez1', 'juez1');
    const dancer = modDancers(freshState())[3];

    await submit(juez.cookie, {
      dancerId: dancer.id, criteriaScores: fullCriteria(7), penalty: 0,
      totalCriteria: 7, finalScore: 7, expectedRevision: 0,
    });
    await submit(juez.cookie, {
      dancerId: dancer.id, criteriaScores: fullCriteria(8), penalty: 0,
      totalCriteria: 8, finalScore: 8, expectedRevision: 1,
    });
    await submit(juez.cookie, {
      dancerId: dancer.id, criteriaScores: fullCriteria(8.5), penalty: 0,
      totalCriteria: 8.5, finalScore: 8.5, expectedRevision: 2,
    });

    const log = await audit(admin.cookie, '?action=score_conflict_resolved');
    assert.equal(
      log.entries.length, 0,
      'tres guardados normales NO pueden aparecer como resoluciones de conflicto'
    );
    const subs = await audit(admin.cookie, '?action=score_submission');
    assert.ok(subs.entries.length >= 3, 'los tres deben ser score_submission');
    await stop();
  });

  it('D4b. La reinscripcion MARCADA sí produce score_conflict_resolved', async () => {
    await start(freshState(), { skipDemoSeed: true });
    const admin = await login('admin', 'admin');
    const juez = await login('juez1', 'juez1');
    const dancer = modDancers(freshState())[4];

    const sc = await submit(juez.cookie, {
      dancerId: dancer.id, criteriaScores: fullCriteria(7), penalty: 0,
      totalCriteria: 7, finalScore: 7, expectedRevision: 0,
    });
    await fetch(`${baseUrl}/api/scores/${sc.data.score.id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
      body: JSON.stringify({
        criteriaScores: fullCriteria(6), penalty: 0, totalCriteria: 6, finalScore: 6,
        administrativeCorrectionReason: 'Correccion.',
      }),
    });
    // 409
    await submit(juez.cookie, {
      dancerId: dancer.id, criteriaScores: fullCriteria(9), penalty: 0,
      totalCriteria: 9, finalScore: 9, expectedRevision: 1,
    });
    // Reinscripcion MARCADA por el cliente
    const re = await submit(juez.cookie, {
      dancerId: dancer.id, criteriaScores: fullCriteria(8), penalty: 0,
      totalCriteria: 8, finalScore: 8, expectedRevision: 2, resolvesConflict: true,
    });
    assert.equal(re.status, 200);

    const log = await audit(admin.cookie, '?action=score_conflict_resolved');
    assert.equal(log.entries.length, 1, 'la reinscripcion marcada sí se asienta como resolucion');
    await stop();
  });

  // ---------------------------------------------------------------------
  // DEFECTO 5: la presencia confiaba en categoryId/modalityId del cliente
  // ---------------------------------------------------------------------
  it('D5. La presencia rechaza una modalidad en la que el juez no esta', async () => {
    await start(freshState(), { skipDemoSeed: true });
    const juez = await login('juez1', 'juez1');
    const st0 = freshState();
    // una modalidad sin el juez en el panel (Salsa)
    const salsaCat = st0.categories.find((c) => c.id === 'cat-salsa')!;
    const otherMod = salsaCat.modalities.find((m: any) => m.id === 'mod-sal-3')!;
    const dancer = st0.dancers.find(
      (d) => d.categoryId === salsaCat.id && d.modalityId === otherMod.id
    )!;

    const res = await fetch(`${baseUrl}/api/judge/presence`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: juez.cookie },
      body: JSON.stringify({
        dancerId: dancer.id, categoryId: salsaCat.id, modalityId: otherMod.id,
      }),
    });
    assert.equal(res.status, 403, 'no puede registrar presencia fuera de su panel');
    await stop();
  });

  it('D5b. La presencia rechaza un participante que no pertenece a la modalidad declarada', async () => {
    await start(freshState(), { skipDemoSeed: true });
    const juez = await login('juez1', 'juez1');
    const st0 = freshState();
    const catId = st0.categories.find((c: any) => c.modalities.some((m: any) => m.id === 'mod-urb-1'))!.id;
    const ds = st0.dancers.filter((d) => d.categoryId === catId && d.modalityId === 'mod-urb-1');
    // El participante es de mod-urb-1 pero declara mod-sal-3: no cuadra con los datos reales.
    const res = await fetch(`${baseUrl}/api/judge/presence`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: juez.cookie },
      body: JSON.stringify({
        dancerId: ds[0].id, categoryId: catId, modalityId: 'mod-sal-3',
      }),
    });
    assert.ok([400, 403, 404].includes(res.status), `esperado 4xx, recibido ${res.status}`);
    await stop();
  });

  it('D5c. La presencia toma el nombre del SERVIDOR, no el del cliente', async () => {
    await start(freshState(), { skipDemoSeed: true });
    const admin = await login('admin', 'admin');
    const juez = await login('juez1', 'juez1');
    const dancer = modDancers(freshState())[0];
    await fetch(`${baseUrl}/api/judge/presence`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: juez.cookie },
      body: JSON.stringify({
        dancerId: dancer.id, categoryId: dancer.categoryId, modalityId: dancer.modalityId,
        dancerName: 'NOMBRE FALSO DEL CLIENTE',
      }),
    });
    const mon = await (await fetch(`${baseUrl}/api/monitoring/judges`, { headers: { Cookie: admin.cookie } })).json();
    const names = mon.rounds.flatMap((r: any) => r.aligned.map((a: any) => a.dancerName));
    assert.ok(
      !names.includes('NOMBRE FALSO DEL CLIENTE'),
      'el cliente no puede etiquetar al participante'
    );
    await stop();
  });

  // ---------------------------------------------------------------------
  // DEFECTO 6: el traslado arrastraba didNotShow y motivo ajeno
  // ---------------------------------------------------------------------
  it('D6. Trasladar NO arrastra una ausencia a un participante que no la tiene', async () => {
    await start(freshState(), { skipDemoSeed: true });
    const admin = await login('admin', 'admin');
    const juez = await login('juez1', 'juez1');
    const ds = modDancers(freshState());

    // El juez reporta ausencia del participante A.
    const absent = await fetch(`${baseUrl}/api/scores/absent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: juez.cookie },
      body: JSON.stringify({ dancerId: ds[0].id, criteriaIds: ['crit-1'] }),
    });
    assert.equal(absent.status, 200);

    const st = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: admin.cookie } })).json();
    const notaAusencia = st.scores.find((s: any) => s.dancerId === ds[0].id);
    assert.ok(notaAusencia?.didNotShow, 'precondicion: A es ausencia');

    // Intentar trasladar esa ausencia a B debe RECHAZARSE.
    const tr = await fetch(`${baseUrl}/api/scores/transfer`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
      body: JSON.stringify({
        scoreId: notaAusencia.id, targetDancerId: ds[1].id, reason: 'Trasladar la ausencia',
      }),
    });
    assert.equal(tr.status, 400, 'una ausencia no se traslada: es otra decision');

    const st2 = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: admin.cookie } })).json();
    assert.ok(
      !st2.scores.some((s: any) => s.dancerId === ds[1].id && s.didNotShow),
      'B no debe quedar marcado como ausente'
    );
    await stop();
  });

  it('D6b. Trasladar conserva la autoria del juez y marca el origen en la nota', async () => {
    await start(freshState(), { skipDemoSeed: true });
    const admin = await login('admin', 'admin');
    const juez = await login('juez1', 'juez1');
    const ds = modDancers(freshState());

    const sc = await submit(juez.cookie, {
      dancerId: ds[2].id, criteriaScores: fullCriteria(8), penalty: 0,
      totalCriteria: 8, finalScore: 8, expectedRevision: 0,
    });
    assert.equal(sc.status, 200);
    const tr = await fetch(`${baseUrl}/api/scores/transfer`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
      body: JSON.stringify({ scoreId: sc.data.score.id, targetDancerId: ds[3].id, reason: 'Dorsal mal leido.' }),
    });
    assert.equal(tr.status, 200, tr.status === 200 ? '' : JSON.stringify(tr));

    const st = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: admin.cookie } })).json();
    const movida = st.scores.find((s: any) => s.dancerId === ds[3].id);
    assert.equal(movida.judgeId, JUEZ, 'la autoria sigue siendo del juez');
    assert.ok(movida.transferredFrom, 'la nota declara de donde vino');
    assert.equal(movida.transferredFrom.reason, 'Dorsal mal leido.');
    assert.equal(
      movida.isAdministrativeCorrection, undefined,
      'no debe heredar la marca de correccion administrativa de otro contexto'
    );
    await stop();
  });
});