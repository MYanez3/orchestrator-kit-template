import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildState } from '../build-state.mjs';
import { KIT_ROOT, readYamlFile } from '../lib/kit.mjs';
import { instruccionesGh, registrarRepo } from '../remotos.mjs';

const SCRIPT = path.join(KIT_ROOT, 'scripts', 'remotos.mjs');

// gh falso: anota cada llamada y responde como el real. Nunca toca GitHub.
const GH_FALSO = `import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.GH_LOG, JSON.stringify(args) + '\\n');
if (args[0] === '--version') { console.log('gh version 9.9.9 (falso)'); process.exit(0); }
if (args[0] === 'auth') process.exit(Number(process.env.GH_AUTH ?? 0));
if (args[0] === 'repo' && args[1] === 'create') process.exit(0);
if (args[0] === 'repo' && args[1] === 'view') { console.log(JSON.stringify({ url: 'https://github.com/tu-usuario/' + args[2] })); process.exit(0); }
process.exit(1);
`;

function proyecto() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-rem-'));
  fs.mkdirSync(path.join(dir, 'config'));
  fs.writeFileSync(path.join(dir, 'config', 'proyecto.yaml'), '# comentario que tiene que quedar\nnombre: Prueba\nfase: 1\nrepos: []\n');
  const gh = path.join(dir, 'gh-falso.mjs');
  fs.writeFileSync(gh, GH_FALSO);
  const log = path.join(dir, 'gh.log');
  const correr = (args, extra = {}) =>
    spawnSync(process.execPath, [SCRIPT, ...args, '--root', dir], { encoding: 'utf8', env: { ...process.env, ORQ_GH: gh, GH_LOG: log, ...extra } });
  const llamadas = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { dir, correr, llamadas };
}

test('chequear: sin gh da la instrucción de instalación; sin sesión pide gh auth login al humano', () => {
  const p = proyecto();
  const sinGh = p.correr(['chequear'], { ORQ_GH: path.join(p.dir, 'no-existe.exe') });
  assert.equal(sinGh.status, 1);
  assert.ok(sinGh.stdout.includes(instruccionesGh()), sinGh.stdout);
  assert.equal(instruccionesGh('win32'), 'winget install --id GitHub.cli -e');
  const sinSesion = p.correr(['chequear'], { GH_AUTH: '1' });
  assert.equal(sinSesion.status, 1);
  assert.match(sinSesion.stdout, /gh auth login/);
  assert.equal(p.correr(['chequear']).status, 0);
  fs.rmSync(p.dir, { recursive: true, force: true });
});

test('crear: sin --confirmado no llama a gh; con --confirmado crea PRIVADO y lo registra conservando comentarios', () => {
  const p = proyecto();
  const seco = p.correr(['crear', '--nombre', 'mi-app']);
  assert.equal(seco.status, 2);
  assert.match(seco.stdout, /--private/);
  assert.deepEqual(p.llamadas(), [], 'sin confirmación no se llama a gh');

  const r = p.correr(['crear', '--nombre', 'mi-app', '--confirmado']);
  assert.equal(r.status, 0, r.stderr);
  const crear = p.llamadas().find((a) => a[0] === 'repo' && a[1] === 'create');
  assert.ok(crear.includes('--private') && !crear.includes('--public'), `llamada: ${crear}`);
  assert.ok(!p.llamadas().some((a) => a.includes('--push')), 'no hace push');
  const texto = fs.readFileSync(path.join(p.dir, 'config', 'proyecto.yaml'), 'utf8');
  assert.match(texto, /^# comentario que tiene que quedar/);
  assert.deepEqual(readYamlFile(path.join(p.dir, 'config', 'proyecto.yaml')).repos, [{ url: 'https://github.com/tu-usuario/mi-app', rol: 'principal', visibilidad: 'privado' }]);

  assert.notEqual(p.correr(['crear', '--nombre', 'otra', '--confirmado'], { GH_AUTH: '1' }).status, 0, 'sin sesión no crea');
  fs.rmSync(p.dir, { recursive: true, force: true });
});

test('registrar: valida url, rol y visibilidad, no duplica, y el panel recibe solo los repos válidos', () => {
  const p = proyecto();
  assert.equal(registrarRepo(p.dir, { url: 'https://github.com/tu-usuario/tesis', rol: 'tesis', visibilidad: 'privado' }), true);
  assert.equal(registrarRepo(p.dir, { url: 'https://github.com/tu-usuario/tesis.git', rol: 'tesis', visibilidad: 'privado' }), false, 'mismo repo con .git');
  assert.throws(() => registrarRepo(p.dir, { url: 'http://github.com/a/b', rol: 'tesis', visibilidad: 'privado' }));
  assert.throws(() => registrarRepo(p.dir, { url: 'https://github.com/a/b', rol: 'jefe', visibilidad: 'privado' }));
  assert.notEqual(p.correr(['registrar', '--url', 'https://gitlab.com/a/b', '--rol', 'origen']).status, 0);

  // Uno inválido escrito a mano: no llega al panel y queda como error de formato.
  fs.appendFileSync(path.join(p.dir, 'config', 'proyecto.yaml'), '  - url: javascript:alert(1)\n    rol: origen\n    visibilidad: privado\n');
  const s = buildState(p.dir);
  assert.deepEqual(s.proyecto.repos.map((r) => r.rol), ['tesis']);
  assert.ok(s.errores.some((e) => /repos\[1\]/.test(e.error)));
  fs.rmSync(p.dir, { recursive: true, force: true });
});
