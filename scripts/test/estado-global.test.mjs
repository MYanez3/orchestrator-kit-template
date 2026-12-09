import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { auditarTextoPublicable } from '../build-web.mjs';
import { auditarEstadoGlobal, estadoGlobal } from '../estado-global.mjs';

const WORKTREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = path.join(WORKTREE, 'scripts', 'estado-global.mjs');

function fixture(extraProyectos = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-global-'));
  for (const d of ['tasks', 'handoffs', 'config']) fs.mkdirSync(path.join(dir, d));
  fs.copyFileSync(path.join(WORKTREE, 'tasks', '_plantilla.md'), path.join(dir, 'tasks', '_plantilla.md'));
  fs.copyFileSync(path.join(WORKTREE, 'handoffs', '_plantilla.md'), path.join(dir, 'handoffs', '_plantilla.md'));
  fs.writeFileSync(
    path.join(dir, 'config', 'ai-budget.yaml'),
    `umbrales:
  aviso_pct: 70
  critico_pct: 90
herramientas:
  cursor:
    plan: Pro
    limites_confirmados: false
    ventanas: []
`,
  );
  fs.writeFileSync(
    path.join(dir, 'config', 'proyectos.yaml'),
    `proyectos:
  - id: kit
    nombre: Kit de prueba
    ruta: .
${extraProyectos}`,
  );
  return dir;
}

test('estadoGlobal: presupuesto único y buildState por proyecto', () => {
  const dir = fixture(`  - id: otro
    nombre: Inexistente
    ruta: ../proyecto-que-no-existe-okit`);
  const json = estadoGlobal(dir, {
    tokensDeProyecto: () => ({ total: 3, nuevos: 1, por_ia: {} }),
  });

  assert.equal(json.version, 1);
  assert.ok(json.presupuesto);
  assert.equal(json.proyectos.length, 2);

  const kit = json.proyectos.find((p) => p.id === 'kit');
  assert.ok(kit.estado);
  assert.equal(kit.estado.presupuesto, undefined);
  assert.equal(kit.tokens.total, 3);

  const otro = json.proyectos.find((p) => p.id === 'otro');
  assert.equal(otro.estado, null);
  assert.match(otro.error, /ruta relativa/);
  assert.equal(otro.tokens.total, 0);

  assert.deepEqual(auditarEstadoGlobal(json), []);
});

// Estos dos miran el registro real de proyectos: solo existe en el kit, no en los proyectos creados con el scaffold.
const soloEnElKit = fs.existsSync(path.join(WORKTREE, 'config', 'proyectos.yaml')) ? false : 'sin config/proyectos.yaml: no es el kit';

test('estado global del kit real pasa auditoría de rutas', { skip: soloEnElKit }, () => {
  const json = estadoGlobal(WORKTREE, { tokensOpts: { cache: false } });
  assert.ok(json.proyectos.some((p) => p.id === 'kit'));
  assert.deepEqual(auditarEstadoGlobal(json), []);
  const text = JSON.stringify(json);
  assert.ok(!auditarTextoPublicable(text, 'estado global', { rutasAbsolutas: true }).length);
});

test('CLI imprime JSON y --salida guarda archivo', () => {
  const dir = fixture();
  const out = path.join(dir, 'global.json');
  const printed = execFileSync(process.execPath, [SCRIPT, '--root', dir, '--salida', out], { encoding: 'utf8' });
  assert.equal(printed, '');
  const json = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(json.proyectos[0].id, 'kit');

  const stdout = execFileSync(process.execPath, [SCRIPT, '--root', dir], {
    encoding: 'utf8',
  });
  assert.equal(JSON.parse(stdout).version, 1);
});

test('config/proyectos.yaml registra el kit y cada proyecto con id y ruta', { skip: soloEnElKit }, () => {
  const data = fs.readFileSync(path.join(WORKTREE, 'config', 'proyectos.yaml'), 'utf8');
  assert.match(data, /ruta:\s*\.\s*$/m);
  const ids = [...data.matchAll(/- id:\s*(\S+)/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'ids repetidos');
  assert.equal([...data.matchAll(/^\s+ruta:/gm)].length, ids.length, 'cada proyecto tiene ruta');
});

test('estado global apunta a API cuando hay HTML, incluso sin graph.json; null cuando falta', (t) => {
  const dir = fixture();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const deps = { tokensDeProyecto: () => ({ total: 0 }) };
  assert.equal(estadoGlobal(dir, deps).proyectos[0].estado.codigo.html, null);
  fs.mkdirSync(path.join(dir, 'graphify-out'));
  fs.writeFileSync(path.join(dir, 'graphify-out', 'graph.html'), '<head></head>');
  assert.equal(estadoGlobal(dir, deps).proyectos[0].estado.codigo.html, 'api/grafo/kit');
});
