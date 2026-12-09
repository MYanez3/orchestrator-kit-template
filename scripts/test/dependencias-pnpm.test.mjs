// K-005/K-006/K-007: Turbopack rechaza un node_modules que apunta fuera del proyecto ("Symlink [project]/node_modules
// is invalid, it points out of the filesystem root"). Si el del repo principal lo armó pnpm, el worktree recibe uno
// real (pnpm install --offline: hardlinks del store, sin red) en vez del enlace.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { desenlazarTodo, enlazarDependencias, pnpmDe } from '../lib/integracion.mjs';

const PNPM = '10.18.0';
const env = { ...process.env, COREPACK_ENABLE_NETWORK: '0', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', CI: '1' };
const pnpm = (cwd, args) => spawnSync(`corepack pnpm@${PNPM} ${args}`, { cwd, env, shell: true, encoding: 'utf8', timeout: 120_000 });
const sinPnpm = pnpm(os.tmpdir(), '--version').status !== 0 ? `sin pnpm@${PNPM} en caché de corepack` : false;
// Adentro de un agente (sandbox de Codex) no se puede usar git en carpetas temporales: lo corre el despachador al integrar.
const salteo = process.env.ORQ_AGENTE ? 'adentro de un agente: la corre el despachador al integrar' : sinPnpm;

const sh = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stdout}${r.stderr}`);
};
const esEnlace = (p) => fs.lstatSync(p).isSymbolicLink();

describe('worktrees con dependencias de pnpm', { skip: salteo }, () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-pnpm-'));
  after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  // Repo principal con la app en web/ instalada con pnpm (una dependencia local: no necesita red).
  function armar(nombre) {
    const root = path.join(base, nombre, 'repo');
    fs.mkdirSync(path.join(root, 'web', 'dep-local'), { recursive: true });
    fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules/\n');
    fs.writeFileSync(path.join(root, 'web', 'dep-local', 'package.json'), JSON.stringify({ name: 'dep-local', version: '1.0.0', main: 'index.js' }));
    fs.writeFileSync(path.join(root, 'web', 'dep-local', 'index.js'), 'module.exports = 42;\n');
    fs.writeFileSync(path.join(root, 'web', 'package.json'), JSON.stringify({ name: 'web', private: true, dependencies: { 'dep-local': 'file:./dep-local' } }));
    const i = pnpm(path.join(root, 'web'), 'install --offline');
    assert.equal(i.status, 0, `pnpm install en el principal: ${i.stdout}${i.stderr}`);
    sh(root, 'init', '-q', '-b', 'main');
    sh(root, 'config', 'user.email', 'test@example.com');
    sh(root, 'config', 'user.name', 'test');
    sh(root, 'add', '-A');
    sh(root, 'commit', '-q', '-m', 'app con pnpm');
    const wt = path.join(base, nombre, 'wt');
    sh(root, 'worktree', 'add', '-q', wt, 'HEAD');
    return { root, wt };
  }

  test('el worktree recibe un node_modules real de pnpm, no un enlace hacia afuera, y el principal queda igual', () => {
    const { root, wt } = armar('ok');
    assert.equal(pnpmDe(root, 'web'), PNPM);
    const antes = fs.readdirSync(path.join(root, 'web', 'node_modules')).sort();
    const r = enlazarDependencias(root, wt, { logFile: path.join(base, 'ok', 'deps.log') });
    assert.deepEqual(r, [{ carpeta: 'web', modo: 'pnpm' }]);
    const nm = path.join(wt, 'web', 'node_modules');
    assert.ok(!esEnlace(nm), 'quedó un enlace hacia el repo principal (Turbopack lo rechaza)');
    assert.equal(spawnSync(process.execPath, ['-e', "process.exit(require('dep-local') === 42 ? 0 : 1)"], { cwd: path.join(wt, 'web') }).status, 0);
    assert.deepEqual(fs.readdirSync(path.join(root, 'web', 'node_modules')).sort(), antes);
    // Ningún enlace del worktree apunta afuera, y git no ve node_modules.
    assert.equal(spawnSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }).stdout.trim(), '');
    desenlazarTodo(wt);
  });

  test('si pnpm no puede instalar (lockfile desactualizado), queda el enlace de siempre', () => {
    const { root, wt } = armar('falla');
    // Un package.json que ya no coincide con el lockfile: --frozen-lockfile lo rechaza con cualquier pnpm.
    const pkg = path.join(wt, 'web', 'package.json');
    fs.writeFileSync(pkg, JSON.stringify({ name: 'web', private: true, dependencies: { 'dep-local': 'file:./dep-local', otra: 'file:./dep-local' } }));
    const r = enlazarDependencias(root, wt, { logFile: path.join(base, 'falla', 'deps.log') });
    assert.equal(r[0].modo, 'enlace');
    assert.ok(esEnlace(path.join(wt, 'web', 'node_modules')));
    desenlazarTodo(wt);
  });
});
