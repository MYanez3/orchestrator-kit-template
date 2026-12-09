// scaffold.mjs: un proyecto nuevo arranca con el mapa del producto vacío (la plantilla), no con el mapa del kit (T-034).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('scaffold: docs/producto.md del proyecto nuevo sale de la plantilla, sin las líneas del mapa del kit', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-scaffold-'));
  try {
    const destino = path.join(base, 'nuevo');
    const r = spawnSync(process.execPath, [path.join(KIT, 'scripts', 'scaffold.mjs'), destino, '--nombre', 'Nuevo', '--sin-git', '--sin-panel'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const plantilla = fs.readFileSync(path.join(KIT, 'docs', '_plantilla-producto.md'), 'utf8');
    const producto = fs.readFileSync(path.join(destino, 'docs', 'producto.md'), 'utf8');
    assert.equal(producto, plantilla, 'el producto.md del proyecto es la plantilla');
    assert.doesNotMatch(producto, /Continuidad del contexto|Evidencia visual|T-027|T-032|\[\[recorrer\]\]|\[\[contexto-compactar\]\]/);
    assert.match(producto, /^# Mapa del producto/);
    assert.ok(fs.existsSync(path.join(destino, 'docs', '_plantilla-producto.md')), 'la plantilla viaja con el kit, como tasks/_plantilla.md');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
