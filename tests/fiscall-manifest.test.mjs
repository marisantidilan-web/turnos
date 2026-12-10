import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';

test('Fiscall serves a complete Android web app manifest and icons', async () => {
  const manifestUrl = new URL('../public/manifest.webmanifest', import.meta.url);
  const appManifest = JSON.parse(await readFile(manifestUrl, 'utf8'));

  assert.equal(appManifest.name, 'Fiscall');
  assert.equal(appManifest.short_name, 'Fiscall');
  assert.equal(appManifest.start_url, '/turnos');
  assert.equal(appManifest.display, 'standalone');
  assert.ok(appManifest.description);
  assert.ok(appManifest.icons.some((icon) => icon.sizes === '192x192'));
  assert.ok(appManifest.icons.some((icon) => icon.sizes === '512x512'));
  assert.ok(appManifest.icons.some((icon) => icon.purpose === 'maskable'));

  await Promise.all(appManifest.icons.map((icon) => (
    access(new URL(`../public${icon.src}`, import.meta.url))
  )));
  await access(new URL('../public/sw.js', import.meta.url));
  await access(new URL('../public/offline.html', import.meta.url));
});
