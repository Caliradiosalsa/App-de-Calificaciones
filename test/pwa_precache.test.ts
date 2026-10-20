import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('FOUNDATION-001: PWA Precache y Aislamiento de Librerías Pesadas', async (t) => {
  const swPath = path.resolve(process.cwd(), 'dist/sw.js');

  await t.test('1. dist/sw.js existe tras build de producción', () => {
    assert.ok(fs.existsSync(swPath), 'dist/sw.js debe existir para validar la configuración de la PWA');
  });

  await t.test('2. XLSX está estrictamente EXCLUIDO del precache inicial (precacheAndRoute)', () => {
    const swContent = fs.readFileSync(swPath, 'utf8');

    // Extraer array pasado a precacheAndRoute
    const precacheMatch = swContent.match(/precacheAndRoute\(\[([\s\S]*?)\]/);
    assert.ok(precacheMatch, 'dist/sw.js debe contener la llamada a precacheAndRoute');

    const precacheEntries = precacheMatch[1];

    // Comprobar que ninguna entrada contenga "xlsx"
    assert.equal(
      precacheEntries.includes('xlsx'),
      false,
      'FALLO CRÍTICO: El chunk de XLSX (SheetJS ~424 KB) está presente en precacheAndRoute. Los jueces no deben descargarlo en su precaché inicial.'
    );
  });

  await t.test('3. El app shell esencial (HTML, JS, CSS, iconos) SÍ está precacheado para uso offline', () => {
    const swContent = fs.readFileSync(swPath, 'utf8');
    const precacheMatch = swContent.match(/precacheAndRoute\(\[([\s\S]*?)\]/);
    assert.ok(precacheMatch);

    const precacheEntries = precacheMatch[1];

    assert.ok(precacheEntries.includes('index.html'), 'index.html debe estar en el precache');
    assert.ok(precacheEntries.includes('index-'), 'El bundle principal de la aplicación debe estar en el precache');
    assert.ok(precacheEntries.includes('manifest.webmanifest'), 'El manifiesto PWA debe estar en el precache');
  });

  await t.test('4. Las rutas de API (/api/*) NUNCA se sirven desde caché (navigateFallbackDenylist & NetworkOnly)', () => {
    const swContent = fs.readFileSync(swPath, 'utf8');

    // Denylist de navegación
    assert.ok(
      swContent.includes('/^\\/api\\//') || swContent.includes('/api/'),
      'La ruta /api/ debe estar excluida de la navegación fallback del Service Worker'
    );

    // Handler NetworkOnly para /api/
    assert.ok(
      swContent.includes('NetworkOnly'),
      'Debe existir una regla NetworkOnly explícita para solicitudes de datos'
    );
  });
});
