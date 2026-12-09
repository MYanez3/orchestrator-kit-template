// K-008: una dependencia está lista cuando está "hecha" Y su trabajo entró a main. La IA marca "hecha" desde su
// worktree antes de que el despachador corra los tests y haga el merge; en ese rato no hay que lanzar las dependientes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildState } from '../build-state.mjs';

const salteo = process.env.ORQ_AGENTE ? 'adentro de un agente: la corre el despachador al integrar' : false;
const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
};
const tarea = (id, estado, depende = '[]') =>
  `---\nid: ${id}\ntitulo: ${id}\nestado: ${estado}\ndueño: codex\ncomplejidad: rutina\nmodelo: gpt-6.1-sol\ndepende_de: ${depende}\n---\n\n## Criterios de aceptación\n\n- [x] a\n`;

function armar() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-dep-'));
  fs.mkdirSync(path.join(root, 'tasks'));
  fs.writeFileSync(path.join(root, 'tasks', 'T-001-a.md'), tarea('T-001', 'hecha'));
  fs.writeFileSync(path.join(root, 'tasks', 'T-002-b.md'), tarea('T-002', 'pendiente', '[T-001]'));
  return root;
}
const t2 = (root) => buildState(root).tareas.find((t) => t.id === 'T-002');

test('dependencias: "hecha" con su rama orq/ sin entrar a main no alcanza; mergeada o borrada, sí', { skip: salteo }, () => {
  const root = armar();
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'test');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'inicial');
  assert.equal(t2(root).dependencias_listas, true, 'sin rama (hecha a mano): lista');

  // El despachador trabajó T-001 en su rama y la IA ya la marcó hecha, pero el merge todavía no pasó.
  git(root, 'checkout', '-q', '-b', 'orq/T-001');
  fs.writeFileSync(path.join(root, 'trabajo.txt'), 'de T-001\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'T-001: trabajo');
  git(root, 'checkout', '-q', 'main');
  let s = buildState(root);
  assert.equal(s.tareas.find((t) => t.id === 'T-002').dependencias_listas, false);
  assert.equal(s.tareas.find((t) => t.id === 'T-001').sin_integrar, true);
  assert.ok(s.alertas.some((a) => /T-001/.test(a.texto) && /main/.test(a.texto)), JSON.stringify(s.alertas));

  // Integrada a mano con un merge: la rama todavía existe, pero ya está en main.
  git(root, 'merge', '-q', '--no-ff', '-m', 'T-001 integrada', 'orq/T-001');
  s = buildState(root);
  assert.equal(s.tareas.find((t) => t.id === 'T-002').dependencias_listas, true);
  assert.equal(s.tareas.find((t) => t.id === 'T-001').sin_integrar, false);

  // Como la deja el despachador: rama borrada después del merge.
  git(root, 'branch', '-q', '-d', 'orq/T-001');
  assert.equal(t2(root).dependencias_listas, true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('dependencias: en una carpeta sin git (fixtures, panel) alcanza con "hecha"', () => {
  const root = armar();
  assert.equal(t2(root).dependencias_listas, true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('dependencias: --una espera solo mientras la dependencia está hecha y sin integrar', async () => {
  const { esperandoIntegracion } = await import('../despachar.mjs');
  const estado = (t1, t2 = 'pendiente', sinIntegrar = true) => ({
    tareas: [
      { id: 'T-001', estado: t1, depende_de: [], sin_integrar: t1 === 'hecha' && sinIntegrar },
      { id: 'T-002', estado: t2, depende_de: ['T-001'] },
    ],
  });
  assert.deepEqual(esperandoIntegracion(estado('hecha'), 'T-002'), ['T-001'], 'hecha y todavía sin merge: espera');
  assert.deepEqual(esperandoIntegracion(estado('hecha', 'pendiente', false), 'T-002'), [], 'ya en main: no espera (se lanza)');
  assert.deepEqual(esperandoIntegracion(estado('en-curso'), 'T-002'), [], 'dependencia sin terminar: no es este caso');
  assert.deepEqual(esperandoIntegracion(estado('bloqueada'), 'T-002'), [], 'la integración falló: no espera');
  assert.deepEqual(esperandoIntegracion(estado('hecha', 'en-curso'), 'T-002'), [], 'la dependiente ya arrancó');
});

// T-032: el kit trae playwright como devDependency del package.json de la raíz (npm, sin pnpm-lock): el worktree del
// despachador tiene que verlo por un enlace, y borrar el worktree no puede vaciar el node_modules real.
test('dependencias: un node_modules de npm en la raíz queda enlazado en el worktree y borrarWorktree no lo vacía', { skip: salteo }, async () => {
  const { borrarWorktree, enlazarDependencias } = await import('../lib/integracion.mjs');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-raiz-'));
  try {
    const root = path.join(base, 'repo');
    const wt = path.join(base, 'wt');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'kit', private: true, devDependencies: { playwright: '1.63.0' } }));
    fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules/\n');
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.email', 'test@example.com');
    git(root, 'config', 'user.name', 'test');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'kit con package.json');
    // Lo que deja `npm install` en la raíz: node_modules real, sin pnpm-lock.yaml.
    const marca = path.join(root, 'node_modules', 'playwright', 'package.json');
    fs.mkdirSync(path.dirname(marca), { recursive: true });
    fs.writeFileSync(marca, '{"name":"playwright","version":"1.63.0"}');
    git(root, 'worktree', 'add', '-q', wt, 'HEAD');

    const r = enlazarDependencias(root, wt, { logFile: path.join(base, 'deps.log') });
    assert.deepEqual(r, [{ carpeta: '.', modo: 'enlace' }]);
    assert.ok(fs.lstatSync(path.join(wt, 'node_modules')).isSymbolicLink(), 'node_modules del worktree es un enlace');
    assert.equal(JSON.parse(fs.readFileSync(path.join(wt, 'node_modules', 'playwright', 'package.json'), 'utf8')).version, '1.63.0', 'el worktree ve playwright');
    assert.equal(spawnSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }).stdout.trim(), '', 'git no ve el enlace');

    assert.equal(borrarWorktree(root, wt), true);
    assert.ok(!fs.existsSync(wt), 'el worktree se borró');
    assert.ok(fs.existsSync(marca), 'el node_modules real quedó intacto');
  } finally {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
