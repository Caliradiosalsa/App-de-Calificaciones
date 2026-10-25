/**
 * STEP 3G — WS-G: autoridad de la documentación de persistencia (AC-3G-15)
 *
 * Contrato: §14 y AC-3G-15.
 *
 * La documentación operativa ya no debe afirmar que la verificación de conteo omite
 * colecciones modernas ni que la exportación reusa `.map()` sin diagnóstico: Step 3G
 * cerró esos riesgos. La migración sobre datos reales SIGUE sin ejecutarse.
 */

import { test, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const roadmap = fs.readFileSync(path.join(root, 'docs/ROADMAP.md'), 'utf-8');
const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf-8');

describe('STEP 3G — WS-G: autoridad documental', () => {
  it('D-01: ROADMAP no repite la afirmación falsa de conteo omitido', () => {
    assert.ok(
      !/la verificaci[oó]n de conteo omite/i.test(roadmap),
      'ROADMAP no debe afirmar que el conteo omite colecciones'
    );
  });

  it('D-02: AGENTS.md no repite la afirmación falsa de conteo omitido', () => {
    assert.ok(
      !/la verificaci[oó]n de conteo omite/i.test(agents),
      'AGENTS.md no debe afirmar que el conteo omite colecciones'
    );
  });

  it('D-03: la documentación conserva que la migración real NO se ha ejecutado', () => {
    assert.ok(
      /NO se ha ejecutado sobre datos reales/i.test(roadmap) ||
        /sigue sin ejecutarse sobre `server_db.json`/i.test(agents),
      'debe quedar registrado que la migración real sigue pendiente'
    );
  });

  it('D-04: la documentación declara el cierre de los riesgos históricos en Step 3G', () => {
    assert.ok(
      /quedaron\s+\*\*cerrados en Step 3G\*\*/i.test(roadmap) ||
        /quedaron cerrados en Step 3G/i.test(agents),
      'debe constar que los 3 riesgos históricos se cerraron en Step 3G'
    );
  });
});
