import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCsvDelimiter,
  parseCsvContentRFC4180,
  detectColumnMapping,
  scoreHeaderRowIndex,
  validateImportBatch,
  sanitizeImportText,
  normalizeTextForComparison,
  MAX_IMPORT_FILE_BYTES,
  assertFileWithinSizeLimit,
} from '../src/utils/importer.ts';
import {
  FIXTURE_MODO_SALSA_TSV,
  FIXTURE_DANCESPORT_CSV,
  FIXTURE_SEMICOLON_CSV,
  FIXTURE_QUOTES_WITH_COMMAS_CSV,
  FIXTURE_DUPLICATES_CSV,
  FIXTURE_INTRA_NAME_DUPLICATES_CSV,
  FIXTURE_BANNER_ROW_CSV,
  FIXTURE_MALICIOUS_INJECTION_CSV,
} from './fixtures/dancer_import_fixtures.ts';
import type { Dancer, Category, CompetitionSettings } from '../src/types/scoring.ts';

test('UX-007 — Unidad: Motor de Parseo, Detección de Delimitadores y RFC 4180', async (t) => {
  await t.test('1. Detección automática de delimitador (coma, punto y coma, tabulador)', () => {
    assert.equal(detectCsvDelimiter(FIXTURE_DANCESPORT_CSV), ',');
    assert.equal(detectCsvDelimiter(FIXTURE_SEMICOLON_CSV), ';');
    assert.equal(detectCsvDelimiter(FIXTURE_MODO_SALSA_TSV), '\t');
  });

  await t.test('2. Parseo RFC 4180 con comas y comillas anidadas', () => {
    const grid = parseCsvContentRFC4180(FIXTURE_QUOTES_WITH_COMMAS_CSV);
    assert.equal(grid.length, 4); // 1 header + 3 rows
    assert.equal(grid[0][0], 'Dorsal');
    assert.equal(grid[0][1], 'Nombre');

    // Fila 1: "Restrepo, Camila" y "Urban Flow, Sede Cali"
    assert.equal(grid[1][0], '301');
    assert.equal(grid[1][1], 'Restrepo, Camila');
    assert.equal(grid[1][4], 'Urban Flow, Sede Cali');
  });

  await t.test('3. Eliminación de UTF-8 BOM inicial', () => {
    const withBom = '\uFEFFDorsal,Nombre,Categoría,Modalidad\n101,Juan Pérez,Salsa,Solista';
    const grid = parseCsvContentRFC4180(withBom);
    assert.equal(grid[0][0], 'Dorsal', 'BOM debe ser removido limpiamente');
    assert.equal(grid[1][1], 'Juan Pérez');
  });

  await t.test('4. Detección de filas de encabezado omitiendo banners de título', () => {
    const grid = parseCsvContentRFC4180(FIXTURE_BANNER_ROW_CSV);
    const headerRowIdx = scoreHeaderRowIndex(grid);
    assert.equal(headerRowIdx, 2, 'Debe identificar la fila 2 como el encabezado real tras los banners');
    assert.equal(grid[headerRowIdx][0], 'Dorsal');
    assert.equal(grid[headerRowIdx][1], 'Nombre del Artista / Grupo');
  });
});

test('UX-007 — Unidad: Mapeo de Columnas y Regla de Dorsal (FOUNDATION-001)', async (t) => {
  await t.test('1. detectColumnMapping con palabras clave y sinónimos de danza', () => {
    const headers = ['Dorsal / No', 'Nombre del Artista / Grupo', 'Categoría', 'Modalidad', 'Academia / Escuela'];
    const mapping = detectColumnMapping(headers);
    assert.equal(mapping.bibKey, 'Dorsal / No');
    assert.equal(mapping.nameKey, 'Nombre del Artista / Grupo');
    assert.equal(mapping.catKey, 'Categoría');
    assert.equal(mapping.modKey, 'Modalidad');
    assert.equal(mapping.studioKey, 'Academia / Escuela');
  });

  await t.test('2. MODO SALSA: Archivo sin dorsal NUNCA debe asociar bibKey ni inventar dorsales', () => {
    const salsaHeaders = ['Nombre', 'Categoría', 'Modalidad', 'Academia'];
    const mapping = detectColumnMapping(salsaHeaders);
    assert.equal(mapping.bibKey, '', 'bibKey debe permanecer estrictamente vacío en archivos sin dorsal');
    assert.equal(mapping.nameKey, 'Nombre');
    assert.equal(mapping.catKey, 'Categoría');
    assert.equal(mapping.modKey, 'Modalidad');
  });

  await t.test('3. Seguridad: Las claves de objeto reservadas son bloqueadas (__proto__, constructor)', () => {
    const maliciousHeaders = ['__proto__', 'constructor', 'prototype', 'Nombre', 'Categoría', 'Modalidad'];
    const mapping = detectColumnMapping(maliciousHeaders);
    assert.notEqual(mapping.bibKey, '__proto__');
    assert.notEqual(mapping.nameKey, 'constructor');
    assert.equal(mapping.nameKey, 'Nombre');
  });
});

test('UX-007 — Unidad: Motor de Validación de Lotes y Taxonomía de Duplicados', async (t) => {
  const existingCategories: Category[] = [
    {
      id: 'cat-salsa',
      name: 'Salsa Parejas',
      order: 1,
      usesBibNumber: false,
      modalities: [
        {
          id: 'mod-on1',
          categoryId: 'cat-salsa',
          name: 'On1 Profesional',
          order: 1,
          usesBibNumber: false,
        },
      ],
    },
    {
      id: 'cat-sport',
      name: 'Danza Deportiva',
      order: 2,
      usesBibNumber: true,
      modalities: [
        {
          id: 'mod-std',
          categoryId: 'cat-sport',
          name: 'Standard Adulto',
          order: 1,
          usesBibNumber: true,
        },
      ],
    },
  ];

  const existingDancers: Dancer[] = [
    {
      id: 'dan-1',
      bibNumber: '101',
      name: 'Julian Gomez & Sofia Mora',
      categoryId: 'cat-sport',
      modalityId: 'mod-std',
      studioOrCountry: 'Bogotá Dance Club',
    },
    {
      id: 'dan-2',
      name: 'Fernando & Diana',
      categoryId: 'cat-salsa',
      modalityId: 'mod-on1',
      studioOrCountry: 'Cali Salsa Original',
    },
  ];

  await t.test('1. Validación exitosa en MODO SALSA (sin dorsal es 100% válido)', () => {
    const rows = [
      {
        bibNumber: '',
        name: 'Carlos & Elena',
        category: 'Salsa Parejas',
        modality: 'On1 Profesional',
        studio: 'Cali Salsa',
        raw: {},
      },
    ];

    const competition: CompetitionSettings = { usesBibNumber: false };
    const res = validateImportBatch(rows, existingDancers, existingCategories, competition);

    assert.equal(res.summary.canProceed, true);
    assert.equal(res.summary.validCount, 1);
    assert.equal(res.summary.invalidCount, 0);
    assert.equal(res.validatedRows[0].status, 'valid');
    assert.equal(res.validatedRows[0].bibNumber, undefined, 'Dorsal debe ser undefined en Modo Salsa');
  });

  await t.test('2. Validación en DanceSport (dorsal requerido y colisión contra base de datos)', () => {
    const rows = [
      {
        bibNumber: '101', // Ya existe en existingDancers
        name: 'Otra Pareja Diferente',
        category: 'Danza Deportiva',
        modality: 'Standard Adulto',
        studio: 'Medellín',
        raw: {},
      },
    ];

    const competition: CompetitionSettings = { usesBibNumber: true };
    const res = validateImportBatch(rows, existingDancers, existingCategories, competition);

    assert.equal(res.summary.canProceed, false);
    assert.equal(res.summary.invalidCount, 1);
    assert.equal(res.validatedRows[0].status, 'invalid');
    const hasBibCollision = res.validatedRows[0].issues.some((i) => i.code === 'BIB_DUPLICATE_DATABASE');
    assert.equal(hasBibCollision, true, 'Debe alertar de colisión de dorsal con la base de datos');
  });

  await t.test('3. Detección de duplicado intra-lote (mismo dorsal en DanceSport)', () => {
    const rows = [
      {
        bibNumber: '201',
        name: 'Pareja A',
        category: 'Danza Deportiva',
        modality: 'Standard Adulto',
        studio: 'Club A',
        raw: {},
      },
      {
        bibNumber: '201', // Duplicado en el mismo lote
        name: 'Pareja B',
        category: 'Danza Deportiva',
        modality: 'Standard Adulto',
        studio: 'Club B',
        raw: {},
      },
    ];

    const competition: CompetitionSettings = { usesBibNumber: true };
    const res = validateImportBatch(rows, existingDancers, existingCategories, competition);

    assert.equal(res.summary.canProceed, false);
    assert.equal(res.summary.invalidCount, 1);
    assert.equal(res.validatedRows[1].status, 'invalid');
    const hasIntraBibCollision = res.validatedRows[1].issues.some((i) => i.code === 'BIB_DUPLICATE_INTRA_FILE');
    assert.equal(hasIntraBibCollision, true, 'Debe detectar colisión intra-lote');
  });

  await t.test('4. Detección de duplicado de participante por nombre (resolución skip vs update vs error)', () => {
    const rows = [
      {
        bibNumber: '',
        name: 'Fernando & Diana', // Mismo nombre ya en DB (dan-2)
        category: 'Salsa Parejas',
        modality: 'On1 Profesional',
        studio: 'Cali Salsa Actualizado',
        raw: {},
      },
    ];

    const resSkip = validateImportBatch(rows, existingDancers, existingCategories, null, {
      duplicateResolution: 'skip',
    });
    assert.equal(resSkip.summary.duplicateCount, 1);
    assert.equal(resSkip.validatedRows[0].status, 'duplicate');
    assert.equal(resSkip.validatedRows[0].duplicateResolution, 'skip');

    const resUpdate = validateImportBatch(rows, existingDancers, existingCategories, null, {
      duplicateResolution: 'update',
    });
    assert.equal(resUpdate.validatedRows[0].status, 'duplicate');
    assert.equal(resUpdate.validatedRows[0].duplicateResolution, 'update');
    assert.equal(resUpdate.validatedRows[0].duplicateOfDancerId, 'dan-2');

    const resError = validateImportBatch(rows, existingDancers, existingCategories, null, {
      duplicateResolution: 'error',
    });
    assert.equal(resError.summary.canProceed, false);
    assert.equal(resError.summary.invalidCount, 1);
    assert.equal(resError.validatedRows[0].status, 'invalid');
    assert.equal(resError.validatedRows[0].issues.some((i) => i.code === 'DUPLICATE_DATABASE' && i.blocking), true);
  });

  await t.test('5. Nombre vacío o demasiado corto es error bloqueante (INVALID)', () => {
    const rows = [
      {
        bibNumber: '999',
        name: ' ', // Vacío
        category: 'Danza Deportiva',
        modality: 'Standard Adulto',
        studio: 'Club',
        raw: {},
      },
      {
        bibNumber: '998',
        name: 'X', // Menos de 2 caracteres
        category: 'Danza Deportiva',
        modality: 'Standard Adulto',
        studio: 'Club',
        raw: {},
      },
    ];

    const res = validateImportBatch(rows, existingDancers, existingCategories, null);
    assert.equal(res.summary.canProceed, false);
    assert.equal(res.summary.invalidCount, 2);
    assert.equal(res.validatedRows[0].status, 'invalid');
    assert.equal(res.validatedRows[1].status, 'invalid');
  });
});

test('UX-007 — Unidad: Seguridad, Límite de Tamaño y Sanitización', async (t) => {
  await t.test('1. Límite de tamaño de archivo (5 MB)', () => {
    assert.equal(MAX_IMPORT_FILE_BYTES, 5 * 1024 * 1024);

    const fakeSmallFile = { size: 2 * 1024 * 1024 } as File;
    assert.doesNotThrow(() => assertFileWithinSizeLimit(fakeSmallFile));

    const fakeOversizedFile = { size: 6 * 1024 * 1024 } as File;
    assert.throws(
      () => assertFileWithinSizeLimit(fakeOversizedFile),
      /demasiado grande/i
    );
  });

  await t.test('2. Sanitización de caracteres de control y bidi overrides', () => {
    const rawWithControl = 'Laura\x00\x08Pérez\u202E';
    const sanitized = sanitizeImportText(rawWithControl);
    assert.equal(sanitized, 'LauraPérez');
  });

  await t.test('3. Normalización insensible a mayúsculas y acentos para deduplicación', () => {
    assert.equal(
      normalizeTextForComparison('José Ángel Restrepo Peña'),
      'jose angel restrepo pena'
    );
    assert.equal(
      normalizeTextForComparison('  JOSÉ   ÁNGEL   RESTREPO PEÑA  '),
      'jose angel restrepo pena'
    );
  });
});
