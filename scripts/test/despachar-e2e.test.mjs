// End-to-end del despachador con una CLI falsa (ORQ_CLI_FALSO): no gasta cuota de ninguna herramienta.
// Arma un repo git temporal con el kit, corre `despachar.mjs` de verdad y revisa el resultado.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const TAREA = `---
id: T-001
titulo: Tarea de prueba
estado: pendiente
dueño: claude-code
complejidad: rutina
modelo: sonnet
esfuerzo: null
prioridad: 2
depende_de: []
requiere_aprobacion: false
motivo_espera: null
spec: null
creada: 2026-01-01
actualizada: 2026-01-01
---

## Objetivo

Probar el despachador.

## Criterios de aceptación

- [ ] Primer criterio
- [ ] Segundo criterio

## Historial

- 2026-01-01 00:00 · orquestadora · creada · asignada a Claude Code (sonnet)
`;

const PRESUPUESTO = `version: 1
umbrales:
  aviso_pct: 70
  critico_pct: 90
herramientas:
  claude-code:
    servicio: Claude
    plan: Pro
    limites_confirmados: true
    ventanas:
      - id: sesion_5h
        nombre: Sesión (5 h)
        proximo_reinicio: 2099-01-01 00:00
        consumo_pct: 10
        fuente: estimado
`;

const DESPACHO = `activo: true
max_tareas: 3
max_minutos_por_tarea: 5
intervalo_s: 1
checkpoint_min: 10
integrar: auto
comando_tests: node -e "process.exit(0)"
worktrees: ../.orq-worktrees
logs_dias: 14
`;

// Agente falso: hace un cambio, tilda los criterios y cierra la tarea con los scripts del kit.
const AGENTE_OK = `import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
const id = process.argv[2].match(/T-\\d+/)[0];
const run = (...a) => { const r = spawnSync(process.execPath, a, { encoding: 'utf8' }); if (r.status !== 0) { console.error(r.stdout, r.stderr); process.exit(1); } };
fs.writeFileSync('resultado.txt', 'hecho por el agente falso\\n');
fs.mkdirSync('.claude/skills/mi-receta', { recursive: true });
fs.writeFileSync('.claude/skills/mi-receta/SKILL.md', '---\\nname: mi-receta\\ndescription: prueba\\n---\\n');
run('scripts/tildar.mjs', id, '1', '2');
run('scripts/move.mjs', id, 'hecha', '--actor', 'claude-code', '--nota', 'agente falso');
`;

const AGENTE_LIMITE = `console.log('Error: usage limit reached. Your limit will reset at 7pm.');
`;

// Agente "Codex en Windows": escribe con BOM y tildes rotas ("acÃ¡") y agrega una dependencia local.
const AGENTE_DEPS = `import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
const id = process.argv[2].match(/T-\\d+/)[0];
const run = (...a) => { const r = spawnSync(process.execPath, a, { encoding: 'utf8' }); if (r.status !== 0) { console.error(r.stdout, r.stderr); process.exit(1); } };
fs.writeFileSync('docs.md', Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0x63, 0xc3, 0x83, 0xc2, 0xa1, 0x0a]));
fs.mkdirSync('pkg-local', { recursive: true });
fs.writeFileSync('pkg-local/package.json', JSON.stringify({ name: 'pkg-local', version: '1.0.0' }));
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
pkg.dependencies = { 'pkg-local': 'file:./pkg-local' };
fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\\n');
run('scripts/tildar.mjs', id, '1', '2');
run('scripts/move.mjs', id, 'hecha', '--actor', 'claude-code', '--nota', 'agente falso con dependencia');
`;

// K-001: agente que arma un front en web/ y un back en Python en engine/, con dependencias fuera de la raíz.
const AGENTE_DEPS_SUBCARPETAS = `import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
const id = process.argv[2].match(/T-\\d+/)[0];
const run = (...a) => { const r = spawnSync(process.execPath, a, { encoding: 'utf8' }); if (r.status !== 0) { console.error(r.stdout, r.stderr); process.exit(1); } };
fs.mkdirSync('web', { recursive: true });
fs.writeFileSync('web/package.json', JSON.stringify({ name: 'web', private: true, dependencies: { next: '15.0.0' } }, null, 2) + '\\n');
fs.mkdirSync('engine', { recursive: true });
fs.writeFileSync('engine/pyproject.toml', '[project]\\nname = "engine"\\ndependencies = [\\n  "fastapi>=0.115",\\n]\\n');
run('scripts/tildar.mjs', id, '1', '2');
run('scripts/move.mjs', id, 'hecha', '--actor', 'claude-code', '--nota', 'agente falso con web/ y engine/');
`;

const sh = (cwd, cmd, ...args) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `${cmd} ${args.join(' ')} falló: ${r.stdout}${r.stderr}`);
  return r.stdout.trim();
};

// Adentro de un agente lanzado por el despachador (ORQ_AGENTE) se saltea: el sandbox de Codex no deja usar
// git ni npm en carpetas temporales. El despachador la corre igual al integrar.
const adentroDeUnAgente = process.env.ORQ_AGENTE ? 'adentro de un agente: la corre el despachador al integrar' : false;

describe('despachador end-to-end (CLI falsa)', { skip: adentroDeUnAgente }, () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'orq-e2e-'));

  // Un repo por caso: <base>/<caso>/Kit, con los worktrees en <base>/<caso>/.orq-worktrees.
  function armar(nombre, agente) {
    const raiz = path.join(base, nombre, 'Kit');
    fs.mkdirSync(path.join(raiz, 'tasks'), { recursive: true });
    fs.mkdirSync(path.join(raiz, 'config'), { recursive: true });
    const scriptsTest = path.join(KIT, 'scripts', 'test');
    fs.cpSync(path.join(KIT, 'scripts'), path.join(raiz, 'scripts'), {
      recursive: true,
      filter: (f) => f !== scriptsTest && !f.startsWith(`${scriptsTest}${path.sep}`),
    });
    fs.writeFileSync(path.join(raiz, 'package.json'), '{ "type": "module" }\n');
    fs.writeFileSync(path.join(raiz, '.gitignore'), 'logs/\norchestration-state.json\n*.tmp\n');
    fs.writeFileSync(path.join(raiz, 'tasks', 'T-001-tarea-de-prueba.md'), TAREA);
    fs.writeFileSync(path.join(raiz, 'config', 'ai-budget.yaml'), PRESUPUESTO);
    fs.writeFileSync(path.join(raiz, 'config', 'despacho.yaml'), DESPACHO);
    fs.writeFileSync(path.join(raiz, 'config', 'ruteo.yaml'), 'opciones: {}\n'); // sin alternativas: no hay reasignación
    const agenteFile = path.join(base, nombre, 'agente-falso.mjs');
    fs.writeFileSync(agenteFile, agente);
    sh(raiz, 'git', 'init', '-q', '-b', 'main');
    sh(raiz, 'git', 'config', 'user.email', 'test@example.com');
    sh(raiz, 'git', 'config', 'user.name', 'test');
    sh(raiz, 'git', 'config', 'commit.gpgsign', 'false');
    sh(raiz, 'git', 'add', '-A');
    sh(raiz, 'git', 'commit', '-q', '-m', 'inicial');
    return { raiz, agenteFile, wt: path.join(base, nombre, '.orq-worktrees', 'Kit', 'T-001') };
  }

  function despachar({ raiz, agenteFile }, ...extra) {
    const env = { ...process.env, ORQ_CLI_FALSO: agenteFile };
    delete env.ORQ_ROOT;
    const r = spawnSync(process.execPath, ['scripts/despachar.mjs', ...extra], { cwd: raiz, env, encoding: 'utf8', timeout: 90_000 });
    assert.equal(r.status, 0, `despachar.mjs falló: ${r.stdout}${r.stderr}`);
    return r.stdout;
  }

  const estadoTarea = (raiz) => {
    const r = spawnSync(process.execPath, ['scripts/build-state.mjs', '--quiet'], { cwd: raiz, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(fs.readFileSync(path.join(raiz, 'orchestration-state.json'), 'utf8'));
  };

  after(() => {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    assert.ok(!fs.existsSync(base), 'el repo temporal no se borró');
  });

  test('agente que cierra la tarea: hecha, integrada y sin residuos', () => {
    const k = armar('ok', AGENTE_OK);
    const salida = despachar(k);
    assert.match(salida, /T-001 hecha e integrada/);

    const state = estadoTarea(k.raiz);
    const t = state.tareas.find((x) => x.id === 'T-001');
    assert.equal(t.estado, 'hecha');
    assert.deepEqual(t.criterios, { total: 2, cumplidos: 2 });

    // El trabajo del agente está en main y la rama quedó integrada.
    assert.equal(fs.readFileSync(path.join(k.raiz, 'resultado.txt'), 'utf8').replace(/\r\n/g, '\n'), 'hecho por el agente falso\n'); // autocrlf en Windows
    assert.match(sh(k.raiz, 'git', 'log', '--format=%s', 'main'), /T-001 integrada \(despachador\)/);
    // La skill nueva de .claude/skills quedó también en .agents/skills (para Codex).
    assert.ok(fs.existsSync(path.join(k.raiz, '.agents', 'skills', 'mi-receta', 'SKILL.md')), 'no se copió la skill a .agents/skills');

    // Sin residuos: ni worktree ni rama ni carpeta de worktrees.
    assert.equal(sh(k.raiz, 'git', 'branch', '--list', 'orq/T-001'), '');
    assert.ok(!fs.existsSync(k.wt), 'el worktree no se borró');
    assert.ok(!fs.existsSync(path.dirname(path.dirname(k.wt))), 'quedó la carpeta de worktrees');
    assert.doesNotMatch(sh(k.raiz, 'git', 'worktree', 'list'), /T-001/);

    // Historial: eventos del despachador (orquestadora) y del agente.
    const eventos = state.eventos.filter((e) => e.ref === 'T-001').map((e) => `${e.actor}:${e.tipo}`);
    assert.ok(eventos.includes('orquestadora:en-curso'), `eventos: ${eventos}`);
    assert.ok(eventos.includes('claude-code:hecha'), `eventos: ${eventos}`);
    const enCurso = state.eventos.find((e) => e.ref === 'T-001' && e.tipo === 'en-curso');
    assert.match(enCurso.detalle, /despachador: Claude Code \(sonnet\)/);
  });

  test('"usage limit reached": la tarea vuelve a pendiente y la herramienta queda al 100% estimado', () => {
    const k = armar('limite', AGENTE_LIMITE);
    const salida = despachar(k);
    assert.match(salida, /sin cuota/);

    const state = estadoTarea(k.raiz);
    assert.equal(state.tareas.find((x) => x.id === 'T-001').estado, 'pendiente');
    const v = state.presupuesto.herramientas['claude-code'].ventanas[0];
    assert.equal(v.consumo_pct, 100);
    assert.equal(v.fuente, 'estimado');
    assert.equal(state.presupuesto.herramientas['claude-code'].estado, 'critico');
    // No se integró nada: main sigue en el commit inicial más los de estado.
    assert.doesNotMatch(sh(k.raiz, 'git', 'log', '--format=%s', 'main'), /integrada/);
  });

  test('--una T-001 termina aunque quede otra tarea lista', () => {
    const k = armar('una', AGENTE_OK);
    fs.writeFileSync(path.join(k.raiz, 'tasks', 'T-002-otra.md'), TAREA.replaceAll('T-001', 'T-002'));
    sh(k.raiz, 'git', 'add', '-A');
    sh(k.raiz, 'git', 'commit', '-q', '-m', 'otra tarea');
    const salida = despachar(k, '--una', 'T-001'); // antes se quedaba esperando para siempre (timeout)
    assert.match(salida, /T-001 hecha e integrada/);
    const state = estadoTarea(k.raiz);
    assert.equal(state.tareas.find((x) => x.id === 'T-002').estado, 'pendiente');
  });

  test('worktree con dependencias de main: tests pasan con node_modules enlazado y el original queda intacto', () => {
    const k = armar('node-modules', AGENTE_OK);
    fs.mkdirSync(path.join(k.raiz, 'node_modules', 'pkg-x'), { recursive: true });
    fs.writeFileSync(path.join(k.raiz, 'node_modules', 'pkg-x', 'index.js'), 'module.exports = 1;\n');
    fs.writeFileSync(path.join(k.raiz, '.gitignore'), 'logs/\norchestration-state.json\n*.tmp\nnode_modules/\n');
    fs.writeFileSync(path.join(k.raiz, 'config', 'despacho.yaml'), DESPACHO.replace(`comando_tests: node -e "process.exit(0)"`, `comando_tests: node -e "require('pkg-x')"`));
    sh(k.raiz, 'git', 'add', '-A');
    sh(k.raiz, 'git', 'commit', '-q', '-m', 'tests que usan pkg-x');
    const salida = despachar(k); // antes: ERR_MODULE_NOT_FOUND en el worktree → bloqueada
    assert.match(salida, /T-001 hecha e integrada/);
    assert.ok(fs.existsSync(path.join(k.raiz, 'node_modules', 'pkg-x', 'index.js')), 'se borró el node_modules real');
    assert.ok(!fs.existsSync(k.wt), 'el worktree no se borró');
    assert.doesNotMatch(sh(k.raiz, 'git', 'log', '--name-only', '--format=', 'main'), /node_modules/);
  });

  test('K-003: node_modules en web/ enlazado por el despachador y un enlace propio de la IA no vacían el real al integrar', () => {
    // Agente "Codex": se arma su propio enlace hacia web/node_modules del repo principal (como en otro proyecto).
    const agente = AGENTE_OK.replace(
      "fs.writeFileSync('resultado.txt'",
      "fs.mkdirSync('extra', { recursive: true }); fs.symlinkSync(process.env.ORQ_ROOT + '/web/node_modules', 'extra/enlace', 'junction');\nfs.writeFileSync('resultado.txt'",
    );
    const k = armar('k003', agente);
    fs.mkdirSync(path.join(k.raiz, 'web', 'node_modules', 'pkg-web'), { recursive: true });
    fs.writeFileSync(path.join(k.raiz, 'web', 'package.json'), '{ "name": "web" }\n');
    fs.writeFileSync(path.join(k.raiz, 'web', 'node_modules', 'pkg-web', 'index.js'), 'module.exports = 1;\n');
    fs.writeFileSync(path.join(k.raiz, '.gitignore'), 'logs/\norchestration-state.json\n*.tmp\nnode_modules/\n');
    // Los tests del worktree necesitan web/node_modules: solo pasan si el despachador lo enlazó.
    fs.writeFileSync(path.join(k.raiz, 'config', 'despacho.yaml'), DESPACHO.replace(`comando_tests: node -e "process.exit(0)"`, `comando_tests: node -e "require('./web/node_modules/pkg-web')"`));
    sh(k.raiz, 'git', 'add', '-A');
    sh(k.raiz, 'git', 'commit', '-q', '-m', 'app en web/ con dependencias');
    const salida = despachar(k);
    assert.match(salida, /T-001 hecha e integrada/);
    assert.ok(fs.existsSync(path.join(k.raiz, 'web', 'node_modules', 'pkg-web', 'index.js')), 'se vació web/node_modules del repo principal');
    assert.ok(!fs.existsSync(k.wt), 'el worktree no se borró');
    assert.doesNotMatch(sh(k.raiz, 'git', 'log', '--name-only', '--format=', 'main'), /node_modules|extra\/enlace/);
  });

  // Tests que terminan bien pero dejan vivo un proceso que heredó su salida (un server, un watcher, un MCP).
  const NIETO = `import { spawn } from 'node:child_process';
import os from 'node:os';
spawn(process.execPath, ['-e', 'setTimeout(() => {}, 40000)'], { stdio: 'inherit', detached: true, cwd: os.tmpdir() }).unref();
console.log('tests ok');
`;

  test('K-004: un proceso que queda vivo con la salida de los tests no deja colgado al despachador', () => {
    const k = armar('k004-nieto', AGENTE_OK);
    fs.writeFileSync(path.join(k.raiz, 'nieto.mjs'), NIETO);
    fs.writeFileSync(path.join(k.raiz, 'config', 'despacho.yaml'), DESPACHO.replace(`comando_tests: node -e "process.exit(0)"`, 'comando_tests: node nieto.mjs'));
    sh(k.raiz, 'git', 'add', '-A');
    sh(k.raiz, 'git', 'commit', '-q', '-m', 'tests que dejan un proceso vivo');
    const inicio = Date.now();
    const salida = despachar(k);
    const segundos = (Date.now() - inicio) / 1000;
    assert.match(salida, /T-001 hecha e integrada/);
    assert.ok(segundos < 30, `tardó ${segundos} s: esperó al proceso que quedó vivo (antes, mientras viviera)`);
    assert.match(fs.readFileSync(path.join(k.raiz, 'logs', 'T-001-integracion.log'), 'utf8'), /tests ok/);
  });

  test('K-004: tests que no terminan se cortan en max_minutos_integracion y la tarea queda bloqueada', () => {
    const k = armar('k004-tope', AGENTE_OK);
    const despacho = DESPACHO.replace(`comando_tests: node -e "process.exit(0)"`, 'comando_tests: node -e "setInterval(() => {}, 1000)"');
    fs.writeFileSync(path.join(k.raiz, 'config', 'despacho.yaml'), `${despacho}max_minutos_integracion: 0.05
`);
    sh(k.raiz, 'git', 'add', '-A');
    sh(k.raiz, 'git', 'commit', '-q', '-m', 'tests que no terminan');
    const salida = despachar(k); // antes: colgado para siempre (acá, hasta el timeout de 90 s del test)
    assert.match(salida, /T-001: .*max_minutos_integracion/);
    const t = estadoTarea(k.raiz).tareas.find((x) => x.id === 'T-001');
    assert.equal(t.estado, 'bloqueada');
    assert.ok(fs.existsSync(k.wt), 'el worktree queda para revisar');
  });

  // Tarea que pide una skill. El agente falso guarda el mensaje que recibió y, si lee, deja en su salida la
  // misma línea que deja Codex al abrir el archivo (JSON con la ruta y las barras escapadas).
  const conSkill = (skills) => TAREA.replace('spec: null', `skills: [${skills}]\nspec: null`);
  const LEE_SKILL = "console.log(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command:'Get-Content .claude\\\\skills\\\\mi-skill\\\\SKILL.md' } }));\n";
  const GUARDA_PROMPT = "fs.writeFileSync('prompt-recibido.txt', process.argv[2]);\n";

  function armarConSkill(nombre, agente, skills = 'mi-skill', dir = '.claude') {
    const k = armar(nombre, agente);
    fs.mkdirSync(path.join(k.raiz, dir, 'skills', 'mi-skill'), { recursive: true });
    fs.writeFileSync(path.join(k.raiz, dir, 'skills', 'mi-skill', 'SKILL.md'), '---\nname: mi-skill\ndescription: prueba\n---\n');
    fs.writeFileSync(path.join(k.raiz, 'tasks', 'T-001-tarea-de-prueba.md'), conSkill(skills));
    sh(k.raiz, 'git', 'add', '-A');
    sh(k.raiz, 'git', 'commit', '-q', '-m', 'tarea que pide una skill');
    return k;
  }

  test('skills: el despachador pide la skill de la tarea y, si la IA la abrió, integra', () => {
    const agente = AGENTE_OK.replace("fs.writeFileSync('resultado.txt'", GUARDA_PROMPT + LEE_SKILL + "fs.writeFileSync('resultado.txt'");
    const k = armarConSkill('skill-ok', agente);
    const salida = despachar(k);
    assert.match(salida, /T-001 hecha e integrada/);
    const recibido = fs.readFileSync(path.join(k.raiz, 'prompt-recibido.txt'), 'utf8');
    assert.match(recibido, /mi-skill/);
    assert.match(recibido, /\.claude\/skills\/mi-skill\//, 'le dice dónde está para su herramienta');
  });

  test('skills: si la IA no abrió la skill pedida, la tarea no se integra y queda bloqueada', () => {
    const k = armarConSkill('skill-no', AGENTE_OK);
    const salida = despachar(k);
    assert.match(salida, /T-001: .*no usó.*mi-skill/);
    const t = estadoTarea(k.raiz).tareas.find((x) => x.id === 'T-001');
    assert.equal(t.estado, 'bloqueada');
    assert.doesNotMatch(sh(k.raiz, 'git', 'log', '--format=%s', 'main'), /integrada/);
    assert.ok(fs.existsSync(k.wt), 'el worktree queda para revisar');
  });

  test('skills: si la herramienta no tiene instalada la skill pedida, no se lanza', () => {
    const k = armarConSkill('skill-falta', AGENTE_OK, 'mi-skill', '.agents'); // solo Codex/Cursor; la tarea es de Claude
    const salida = despachar(k);
    assert.match(salida, /T-001: .*mi-skill.*Claude Code/);
    assert.equal(estadoTarea(k.raiz).tareas.find((x) => x.id === 'T-001').estado, 'bloqueada');
    assert.ok(!fs.existsSync(path.join(k.raiz, 'resultado.txt')), 'el agente no tenía que correr');
  });

  // K-008: T-001 (Claude) termina y queda "hecha", pero sus tests de integración tardan. T-002 (Cursor, otra
  // herramienta libre) depende de T-001: no puede arrancar hasta que el trabajo de T-001 esté en main.
  test('K-008: una dependiente no arranca hasta que su dependencia entró a main', () => {
    const agente = AGENTE_OK.replace(
      "fs.writeFileSync('resultado.txt'",
      "if (id === 'T-002') fs.writeFileSync('vio.txt', fs.existsSync('resultado.txt') ? 'si' : 'no');\nelse fs.writeFileSync('resultado.txt'",
    );
    const k = armar('k008', agente);
    const presupuesto = `${PRESUPUESTO}  cursor:\n    servicio: Cursor\n    plan: Pro\n    limites_confirmados: true\n    ventanas:\n      - id: mes\n        nombre: Mes\n        proximo_reinicio: 2099-01-01 00:00\n        consumo_pct: 10\n        fuente: estimado\n`;
    fs.writeFileSync(path.join(k.raiz, 'config', 'ai-budget.yaml'), presupuesto);
    fs.writeFileSync(path.join(k.raiz, 'config', 'despacho.yaml'), DESPACHO.replace(`comando_tests: node -e "process.exit(0)"`, 'comando_tests: node -e "setTimeout(() => {}, 4000)"'));
    const t2 = TAREA.replaceAll('T-001', 'T-002').replace('dueño: claude-code', 'dueño: cursor').replace('modelo: sonnet', 'modelo: Composer 2.5').replace('depende_de: []', 'depende_de: [T-001]');
    fs.writeFileSync(path.join(k.raiz, 'tasks', 'T-002-depende.md'), t2);
    sh(k.raiz, 'git', 'add', '-A');
    sh(k.raiz, 'git', 'commit', '-q', '-m', 'T-002 depende de T-001; tests lentos');
    const salida = despachar(k);
    assert.match(salida, /T-001 hecha e integrada/);
    assert.match(salida, /T-002 hecha e integrada/);
    assert.equal(fs.readFileSync(path.join(k.raiz, 'vio.txt'), 'utf8'), 'si', 'T-002 arrancó desde un main sin el trabajo de T-001');
  });

  // K-009: la tarea se reescribe en el repo principal (criterios nuevos, pendiente) mientras su worktree sigue
  // abierto con la copia vieja. La IA tiene que leer la versión vigente: lo que el mensaje le indica leer, abierto
  // desde el worktree como lo haría ella.
  test('K-009: al relanzar con el worktree abierto, el mensaje apunta a la tarea vigente y la rama integra sin conflicto', () => {
    const bloquea = "import { spawnSync } from 'node:child_process';\nconst r = spawnSync(process.execPath, ['scripts/move.mjs', 'T-001', 'bloqueada', '--actor', 'claude-code', '--motivo', 'esperando criterios nuevos'], { encoding: 'utf8' });\nprocess.exit(r.status);\n";
    const k = armar('k009', bloquea);
    despachar(k);
    assert.equal(estadoTarea(k.raiz).tareas.find((x) => x.id === 'T-001').estado, 'bloqueada');
    assert.ok(fs.existsSync(k.wt), 'el worktree queda abierto');

    // El humano / la orquestadora reescribe la tarea en el repo principal y la deja pendiente.
    const archivo = path.join(k.raiz, 'tasks', 'T-001-tarea-de-prueba.md');
    const nueva = TAREA.replace('- [ ] Segundo criterio', '- [ ] Segundo criterio\n- [ ] Criterio nuevo del relanzamiento');
    fs.writeFileSync(archivo, nueva);
    sh(k.raiz, 'git', 'add', '-A');
    sh(k.raiz, 'git', 'commit', '-q', '-m', 'T-001: criterios nuevos');

    // El agente falso hace lo que haría una IA: abre desde su carpeta de trabajo el archivo que el mensaje le indica.
    const lee = `import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
const texto = process.argv[2];
const ruta = texto.match(/tarea T-001: (\\S+?\\.md)/)[1];
fs.writeFileSync(process.env.ORQ_ROOT + '/vio-tarea.txt', fs.readFileSync(ruta, 'utf8'));
const run = (...a) => { const r = spawnSync(process.execPath, a, { encoding: 'utf8' }); if (r.status !== 0) { console.error(r.stdout, r.stderr); process.exit(1); } };
fs.writeFileSync('resultado.txt', 'hecho tras el relanzamiento\\n');
run('scripts/tildar.mjs', 'T-001', '1', '2', '3');
run('scripts/move.mjs', 'T-001', 'hecha', '--actor', 'claude-code', '--nota', 'relanzada');
`;
    fs.writeFileSync(k.agenteFile, lee);
    const salida = despachar(k);
    assert.match(salida, /T-001 hecha e integrada/, 'la rama no integró (¿conflicto por el archivo de la tarea?)');
    assert.match(fs.readFileSync(path.join(k.raiz, 'vio-tarea.txt'), 'utf8'), /Criterio nuevo del relanzamiento/, 'la IA leyó la tarea vieja');
    assert.deepEqual(estadoTarea(k.raiz).tareas.find((x) => x.id === 'T-001').criterios, { total: 3, cumplidos: 3 });
  });

  test('dependencia nueva: espera al humano; codificación reparada; --integrar instala y cierra', () => {
    const k = armar('deps', AGENTE_DEPS);
    const salida = despachar(k);
    assert.match(salida, /agregó dependencias: pkg-local@file:\.\/pkg-local/);
    let t = estadoTarea(k.raiz).tareas.find((x) => x.id === 'T-001');
    assert.equal(t.estado, 'esperando-humano');
    assert.ok(fs.existsSync(k.wt), 'el worktree tiene que quedar para revisar');
    assert.doesNotMatch(sh(k.raiz, 'git', 'log', '--format=%s', 'main'), /integrada/);
    // K-003: borrarlo a mano con git (que entra a los enlaces) falla; hay que usar limpiar.mjs.
    const aMano = spawnSync('git', ['worktree', 'remove', '--force', k.wt], { cwd: k.raiz, encoding: 'utf8' });
    assert.notEqual(aMano.status, 0, 'git worktree remove --force a mano tiene que fallar');
    assert.match(aMano.stderr, /limpiar\.mjs/);
    assert.ok(fs.existsSync(k.wt));

    const r = spawnSync(process.execPath, ['scripts/despachar.mjs', '--integrar', 'T-001'], { cwd: k.raiz, encoding: 'utf8', timeout: 120_000 });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    t = estadoTarea(k.raiz).tareas.find((x) => x.id === 'T-001');
    assert.equal(t.estado, 'hecha');
    assert.equal(sh(k.raiz, 'git', 'status', '--porcelain', '--', 'tasks'), '', 'el cierre de --integrar quedó sin commitear');
    assert.ok(fs.existsSync(path.join(k.raiz, 'node_modules', 'pkg-local')), 'npm no instaló la dependencia en main');
    // UTF-8 sin BOM y con la tilde arreglada.
    assert.deepEqual([...fs.readFileSync(path.join(k.raiz, 'docs.md'))].filter((b) => b !== 0x0d), [0x61, 0x63, 0xc3, 0xa1, 0x0a]);
    assert.ok(!fs.existsSync(k.wt), 'el worktree no se borró');
  });

  test('K-001: dependencias en web/package.json y engine/pyproject.toml también esperan al humano', () => {
    const k = armar('deps-subcarpetas', AGENTE_DEPS_SUBCARPETAS);
    const salida = despachar(k);
    assert.match(salida, /agregó dependencias: .*next@15\.0\.0 \(web\/package\.json\)/);
    assert.match(salida, /fastapi>=0\.115 \(engine\/pyproject\.toml\)/);
    const t = estadoTarea(k.raiz).tareas.find((x) => x.id === 'T-001');
    assert.equal(t.estado, 'esperando-humano');
    assert.match(t.motivo_espera ?? '', /las de engine, web instalalas vos/);
    assert.doesNotMatch(sh(k.raiz, 'git', 'log', '--format=%s', 'main'), /integrada/);

    // Aprobadas: se integra sin instalar nada fuera de la raíz y los tests corren en main.
    const r = spawnSync(process.execPath, ['scripts/despachar.mjs', '--integrar', 'T-001'], { cwd: k.raiz, encoding: 'utf8', timeout: 120_000 });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.equal(estadoTarea(k.raiz).tareas.find((x) => x.id === 'T-001').estado, 'hecha');
    assert.ok(fs.existsSync(path.join(k.raiz, 'engine', 'pyproject.toml')));
    assert.ok(!fs.existsSync(path.join(k.raiz, 'web', 'node_modules')), 'no tiene que instalar en web/');
  });
});
