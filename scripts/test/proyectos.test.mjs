import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { registrarProyecto } from '../lib/proyectos.mjs';
import { readYamlFile } from '../lib/kit.mjs';

test('registrarProyecto suma el proyecto nuevo una sola vez, con id único y ruta relativa', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-reg-'));
  const kit = path.join(base, 'kit');
  fs.mkdirSync(path.join(kit, 'config'), { recursive: true });
  fs.writeFileSync(path.join(kit, 'config', 'proyectos.yaml'), '# comentario\nproyectos:\n  - id: kit\n    nombre: Kit\n    ruta: .\n');
  assert.equal(registrarProyecto(kit, { nombre: 'Mi App', destino: path.join(base, 'mi-app') }), 'mi-app');
  assert.equal(registrarProyecto(kit, { nombre: 'Mi App', destino: path.join(base, 'mi-app') }), null, 'no duplica');
  assert.equal(registrarProyecto(kit, { nombre: 'Mi App', destino: path.join(base, 'otra') }), 'mi-app-2');
  const p = readYamlFile(path.join(kit, 'config', 'proyectos.yaml')).proyectos;
  assert.deepEqual(p.map((x) => [x.id, x.ruta]), [['kit', '.'], ['mi-app', '../mi-app'], ['mi-app-2', '../otra']]);
  assert.match(fs.readFileSync(path.join(kit, 'config', 'proyectos.yaml'), 'utf8'), /^# comentario/);
  fs.rmSync(base, { recursive: true, force: true });
});
