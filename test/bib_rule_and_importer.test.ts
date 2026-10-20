import test from 'node:test';
import assert from 'node:assert/strict';
import { isBibNumberEnabled } from '../src/types/scoring.ts';
import { detectColumnMapping, parsePastedTableText } from '../src/utils/importer.ts';
import { sanitizeCsvCell, escapeCsv, sanitizeFilename, formatExportScore } from '../src/utils/exportFormatter.ts';

test('FOUNDATION-001: Regla de Dorsal, MODO SALSA y Detección de Columnas', async (t) => {
  await t.test('1. Jerarquía de configuración isBibNumberEnabled', () => {
    // 1A. Por defecto es true
    assert.equal(isBibNumberEnabled(), true);
    assert.equal(isBibNumberEnabled(null, null, null), true);

    // 1B. Configuración a nivel de competencia
    assert.equal(isBibNumberEnabled({ usesBibNumber: false }), false);
    assert.equal(isBibNumberEnabled({ competition: { usesBibNumber: false } }), false);
    assert.equal(isBibNumberEnabled({ usesBibNumber: true }), true);

    // 1C. Override a nivel de categoría
    assert.equal(
      isBibNumberEnabled({ usesBibNumber: true }, { usesBibNumber: false }, null),
      false,
      'Category override debe tener precedencia sobre Competition'
    );

    // 1D. Override a nivel de modalidad (máxima prioridad)
    assert.equal(
      isBibNumberEnabled(
        { usesBibNumber: true },
        { usesBibNumber: true },
        { usesBibNumber: false }
      ),
      false,
      'Modality override debe tener precedencia sobre Category y Competition'
    );

    assert.equal(
      isBibNumberEnabled(
        { usesBibNumber: false },
        { usesBibNumber: false },
        { usesBibNumber: true }
      ),
      true,
      'Modality con dorsal activo en competencia sin dorsal debe ser respetada'
    );
  });

  await t.test('2. detectColumnMapping: Mapeo preciso de la plantilla oficial descargable', () => {
    const officialHeaders = [
      'Dorsal / No',
      'Nombre del Artista / Grupo',
      'Categoría',
      'Modalidad',
      'Academia / Escuela',
    ];

    const mapping = detectColumnMapping(officialHeaders);

    // Verificación contra el defecto histórico donde "no" en "Nombre" o "id" en "Modalidad" capturaban bibKey
    assert.equal(mapping.bibKey, 'Dorsal / No', 'Dorsal / No debe asignarse a bibKey');
    assert.equal(mapping.nameKey, 'Nombre del Artista / Grupo', 'Nombre no debe ser pisado por la regex de dorsal');
    assert.equal(mapping.catKey, 'Categoría');
    assert.equal(mapping.modKey, 'Modalidad', 'Modalidad no debe ser capturada por la regex de dorsal');
    assert.equal(mapping.studioKey, 'Academia / Escuela');
  });

  await t.test('3. detectColumnMapping: Archivo sin columna de dorsal (MODO SALSA)', () => {
    const salsaHeaders = [
      'Nombre del Bailarín',
      'Categoría',
      'Modalidad',
      'Academia / Ciudad',
    ];

    const mapping = detectColumnMapping(salsaHeaders);

    assert.equal(mapping.bibKey, '', 'Si no hay columna de dorsal, bibKey DEBE ser cadena vacía');
    assert.equal(mapping.nameKey, 'Nombre del Bailarín');
    assert.equal(mapping.catKey, 'Categoría');
    assert.equal(mapping.modKey, 'Modalidad');
    assert.equal(mapping.studioKey, 'Academia / Ciudad');
  });

  await t.test('4. parsePastedTableText: NUNCA inventa dorsales cuando no existen en la fuente', () => {
    // Tabla TSV copiada de Google Sheets sin columna de dorsal
    const tsvData = [
      'Artista\tCategoría\tModalidad\tAcademia',
      'Camilo y Valeria\tSalsa Parejas\tOn1 Profesional\tCali Salsa Club',
      'Andrés Solista\tSalsa Solistas\tMasculino Élite\tBailarines del Valle',
    ].join('\n');

    const result = parsePastedTableText(tsvData);

    assert.equal(result.rows.length, 2);

    const r1 = result.rows[0];
    assert.equal(r1.name, 'Camilo y Valeria');
    assert.equal(r1.category, 'Salsa Parejas');
    assert.equal(r1.modality, 'On1 Profesional');
    assert.equal(r1.studio, 'Cali Salsa Club');
    // Verificación crítica: NUNCA '1', NUNCA 'Camilo y Valeria', NUNCA (idx + 1)
    assert.equal(r1.bibNumber, '', 'El dorsal debe ser vacío si la disciplina/fuente no usa dorsal');

    const r2 = result.rows[1];
    assert.equal(r2.name, 'Andrés Solista');
    assert.equal(r2.bibNumber, '', 'El dorsal debe ser vacío para el segundo participante');
  });

  await t.test('5. parsePastedTableText: Extrae dorsales legítimos cuando la columna existe', () => {
    const tsvData = [
      'Dorsal\tArtista\tCategoría\tModalidad\tAcademia',
      '201\tCamilo y Valeria\tDanza Deportiva\tParejas\tClub Bogotá',
      '202\tAndrés Solista\tDanza Deportiva\tSolistas\tClub Medellín',
    ].join('\n');

    const result = parsePastedTableText(tsvData);

    assert.equal(result.rows.length, 2);
    assert.equal(result.rows[0].bibNumber, '201');
    assert.equal(result.rows[0].name, 'Camilo y Valeria');
    assert.equal(result.rows[1].bibNumber, '202');
    assert.equal(result.rows[1].name, 'Andrés Solista');
  });

  await t.test('6. Protección de Inyección de Fórmulas CSV (CWE-1236)', () => {
    // Fórmulas hostiles comunes en Excel/LibreOffice
    assert.equal(sanitizeCsvCell('=SUM(1,2)'), "'=SUM(1,2)");
    assert.equal(sanitizeCsvCell('+cmd|/C calc'), "'+cmd|/C calc");
    assert.equal(sanitizeCsvCell('-2+3+cmd|/C calc'), "'-2+3+cmd|/C calc");
    assert.equal(sanitizeCsvCell('@HYPERLINK("http://attacker.com")'), "'@HYPERLINK(\"http://attacker.com\")");
    assert.equal(sanitizeCsvCell('\tTabInjected'), "'\tTabInjected");

    // Valores seguros
    assert.equal(sanitizeCsvCell('Laura Solista'), 'Laura Solista');
    assert.equal(sanitizeCsvCell(8.50), '8.5');
    assert.equal(sanitizeCsvCell('8.50'), '8.50');
    assert.equal(sanitizeCsvCell('-0.50'), '-0.50', 'Números negativos puros se conservan');
    assert.equal(sanitizeCsvCell(null), '');
    assert.equal(sanitizeCsvCell(undefined), '');
  });

  await t.test('7. Sanitización de Nombres de Archivo para Descargas', () => {
    assert.equal(
      sanitizeFilename('Danza Urbana / Hip Hop'),
      'Danza_Urbana___Hip_Hop',
      'Barras inclinadas deben reemplazarse para no romper descargas en el SO'
    );
    assert.equal(sanitizeFilename('Solista: Especial?'), 'Solista__Especial_');
    assert.equal(sanitizeFilename(''), 'export');
  });

  await t.test('8. Formateo de puntuación de exportación', () => {
    assert.equal(formatExportScore(9.854), '9.85');
    assert.equal(formatExportScore(null), '0.00');
    assert.equal(formatExportScore(NaN), '0.00');
    assert.equal(formatExportScore(Infinity), '0.00');
  });
});
