// sincronizar.mjs: pasa los cambios del kit a un proyecto sin pisar lo que el proyecto cambió por su cuenta.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { aplicarPlan, planSincronizar } from '../sincronizar.mjs';

// Adentro de un agente (sandbox de Codex) no se puede usar git en carpetas temporales: lo corre el despachador al integrar.
const salteo = process.env.ORQ_AGENTE ? 'adentro de un agente: la corre el despachador al integrar' : false;

const escribir = (root, rel, t) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), t);
};
const leer = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
};

const AGENTS_V1 = '# AGENTS\n\nuno\ndos\ntres\ncuatro\ncinco\n';
const AGENTS_V2 = '# AGENTS\n\nuno\ndos\nDOS Y MEDIO (nuevo del kit)\ntres\ncuatro\ncinco\n';
const DESPACHO_V1 = 'activo: true\nmax_minutos_por_tarea: 45\nintervalo_s: 20\n';
const DESPACHO_V2 = 'activo: true\nmax_minutos_por_tarea: 60\nintervalo_s: 20\n';

function armar() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-sinc-'));
  const kit = path.join(base, 'kit');
  const proy = path.join(base, 'proy');
  fs.mkdirSync(kit);
  git(kit, 'init', '-q', '-b', 'main');
  git(kit, 'config', 'user.email', 'test@example.com');
  git(kit, 'config', 'user.name', 'test');
  git(kit, 'config', 'core.autocrlf', 'false');
  // Versión 1 del kit: la que recibió el proyecto.
  escribir(kit, 'scripts/a.mjs', 'export const a = 1;\n');
  escribir(kit, 'scripts/igual.mjs', 'export const igual = true;\n');
  escribir(kit, 'AGENTS.md', AGENTS_V1);
  escribir(kit, 'config/despacho.yaml', DESPACHO_V1);
  escribir(kit, '.claude/skills/s1/SKILL.md', 's1 v1\n');
  escribir(kit, '.claude/skills/s2/SKILL.md', 's2 v1\n');
  escribir(kit, 'skills-lock.json', '{"skills":{"s1":{},"s2":{}}}\n');
  escribir(kit, 'tasks/T-001-del-kit.md', 'tarea del kit: no se sincroniza\n');
  git(kit, 'add', '-A');
  git(kit, 'commit', '-q', '-m', 'v1');
  for (const f of ['scripts/a.mjs', 'scripts/igual.mjs', 'AGENTS.md', 'config/despacho.yaml', '.claude/skills/s1/SKILL.md', 'skills-lock.json']) {
    escribir(proy, f, leer(kit, f));
  }
  // El proyecto: a.mjs sin tocar pero con finales de línea de Windows; AGENTS.md con una línea propia al final;
  // despacho.yaml con su propio valor en la MISMA línea que va a cambiar el kit; no tiene la skill s2.
  escribir(proy, 'scripts/a.mjs', 'export const a = 1;\r\n');
  escribir(proy, 'AGENTS.md', `${AGENTS_V1}- regla propia del proyecto\n`);
  escribir(proy, 'config/despacho.yaml', DESPACHO_V1.replace('45', '90'));
  escribir(proy, 'skills-lock.json', '{"skills":{"s1":{},"propia":{}}}\n');
  escribir(proy, 'docs/propia.md', 'nota del proyecto\n');
  // Versión 2 del kit.
  escribir(kit, 'scripts/a.mjs', 'export const a = 2;\n');
  escribir(kit, 'scripts/nuevo.mjs', 'export const nuevo = true;\n');
  escribir(kit, 'AGENTS.md', AGENTS_V2);
  escribir(kit, 'config/despacho.yaml', DESPACHO_V2);
  escribir(kit, '.claude/skills/s1/SKILL.md', 's1 v2\n');
  escribir(kit, '.claude/skills/s2/SKILL.md', 's2 v2\n');
  escribir(kit, 'skills-lock.json', '{"skills":{"s1":{},"s2":{},"s3":{}}}\n');
  git(kit, 'add', '-A');
  git(kit, 'commit', '-q', '-m', 'v2');
  return { base, kit, proy };
}

test('sincronizar: decide qué copiar, qué combinar y qué dejar a mano, y aplica sin pisar lo propio', { skip: salteo }, () => {
  const { base, kit, proy } = armar();
  const plan = planSincronizar(kit, proy);
  const accion = Object.fromEntries(plan.items.map((i) => [i.ruta, i.accion]));
  assert.deepEqual(accion, {
    'scripts/a.mjs': 'actualizar', // el proyecto tenía una versión vieja del kit, sin cambios propios
    'scripts/nuevo.mjs': 'nuevo',
    'AGENTS.md': 'fusionar', // cambios propios que no chocan con los del kit
    'config/despacho.yaml': 'a-mano', // el proyecto y el kit cambiaron la misma línea
    '.claude/skills/s1/SKILL.md': 'actualizar',
  });
  assert.ok(plan.iguales >= 1, 'scripts/igual.mjs no cambió');
  assert.ok(plan.omitidas.some((o) => o.startsWith('.claude/skills/s2')), 'una skill que el proyecto no tiene no se agrega');
  assert.ok(plan.omitidas.includes('skills-lock.json'), 'el lock de skills lo maneja npx skills');

  aplicarPlan(proy, plan);
  assert.equal(leer(proy, 'scripts/a.mjs'), 'export const a = 2;\r\n', 'actualiza y respeta los finales de línea del proyecto');
  assert.equal(leer(proy, 'scripts/nuevo.mjs'), 'export const nuevo = true;\n');
  assert.equal(leer(proy, 'AGENTS.md'), `${AGENTS_V2}- regla propia del proyecto\n`, 'suma lo nuevo del kit y conserva lo propio');
  assert.equal(leer(proy, 'config/despacho.yaml'), DESPACHO_V1.replace('45', '90'), 'lo que choca no se toca');
  assert.equal(leer(proy, '.claude/skills/s1/SKILL.md'), 's1 v2\n');
  assert.ok(!fs.existsSync(path.join(proy, '.claude/skills/s2')));
  assert.equal(leer(proy, 'skills-lock.json'), '{"skills":{"s1":{},"propia":{}}}\n');
  assert.equal(leer(proy, 'docs/propia.md'), 'nota del proyecto\n');
  assert.ok(!fs.existsSync(path.join(proy, 'tasks/T-001-del-kit.md')), 'las tareas del kit no son del proyecto');

  // Una segunda pasada solo encuentra lo que quedó a mano.
  assert.deepEqual(planSincronizar(kit, proy).items.map((i) => `${i.accion} ${i.ruta}`), ['a-mano config/despacho.yaml']);
  fs.rmSync(base, { recursive: true, force: true });
});

// T-034: docs/producto.md del kit es el mapa del propio kit; en un proyecto es contenido propio y nunca se sincroniza.
// Caso real: otro proyecto recibió por "actualizar" las líneas del kit, y otro proyecto quedó con un "a mano".
test('sincronizar: nunca toca docs/producto.md del proyecto (propio ni igual a una versión vieja del kit)', { skip: salteo }, () => {
  const { base, kit, proy } = armar();
  const V1 = '# Mapa del producto\n\n## Evidencia visual\n- v1 del kit\n';
  const V2 = `${V1}- línea nueva del mapa del kit (T-032)\n`;
  const propio = '# Mapa del producto\n\n## Mi módulo\n- algo propio del proyecto\n';
  // armar() ya dejó el kit en v2: sumamos el mapa en dos versiones y el del proyecto igual a la vieja.
  escribir(kit, 'docs/producto.md', V1);
  git(kit, 'add', '-A');
  git(kit, 'commit', '-q', '-m', 'mapa v1');
  escribir(kit, 'docs/producto.md', V2);
  git(kit, 'add', '-A');
  git(kit, 'commit', '-q', '-m', 'mapa v2');
  for (const [nombre, contenido] of [['igual a una versión vieja del kit', V1], ['propio', propio], ['propio que choca con el del kit', V1.replace('v1 del kit', 'v1 mío')]]) {
    escribir(proy, 'docs/producto.md', contenido);
    const plan = planSincronizar(kit, proy);
    assert.ok(!plan.items.some((i) => i.ruta === 'docs/producto.md'), `${nombre}: no debe aparecer en el plan`);
    aplicarPlan(proy, plan);
    assert.equal(leer(proy, 'docs/producto.md'), contenido, `${nombre}: queda como estaba`);
  }
  // Y si el proyecto todavía no lo tiene, tampoco se lo copia: lo crea scaffold desde docs/_plantilla-producto.md.
  fs.rmSync(path.join(proy, 'docs/producto.md'));
  assert.ok(!planSincronizar(kit, proy).items.some((i) => i.ruta === 'docs/producto.md'));
  fs.rmSync(base, { recursive: true, force: true });
});

// T-029: el commit en el proyecto lleva exactamente lo que escribió el script, y solo si pasan sus tests.
// Caso real: un archivo propio sin trackear en docs/ entró al commit porque se filtraba por carpeta del kit.
test('sincronizar: --commit commitea solo lo escrito, nunca un archivo propio del proyecto, y solo con tests en verde', { skip: salteo }, async () => {
  const { commitearSincronizacion } = await import('../sincronizar.mjs');
  for (const pasan of [true, false]) {
    const { base, kit, proy } = armar();
    escribir(proy, 'config/despacho.yaml', DESPACHO_V1.replace('45', '90') + `comando_tests: node -e "process.exit(${pasan ? 0 : 1})"\n`);
    git(proy, 'init', '-q', '-b', 'main');
    git(proy, 'config', 'user.email', 'test@example.com');
    git(proy, 'config', 'user.name', 'test');
    git(proy, 'add', '-A');
    git(proy, 'commit', '-q', '-m', 'proyecto');
    escribir(proy, 'docs/propia-sin-trackear.md', 'del proyecto, sin commitear\n'); // en una carpeta del kit
    const plan = planSincronizar(kit, proy);
    const escritos = aplicarPlan(proy, plan);
    const r = commitearSincronizacion(proy, escritos, 'Kit: prueba');
    const enCommit = spawnSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: proy, encoding: 'utf8' }).stdout.split('\n').filter(Boolean).sort();
    const estado = spawnSync('git', ['status', '--porcelain'], { cwd: proy, encoding: 'utf8' }).stdout;
    if (pasan) {
      assert.equal(r.commit, true, r.motivo);
      assert.deepEqual(enCommit, [...escritos].sort(), 'el commit lleva exactamente lo que escribió el script');
      assert.match(estado, /\?\? docs\/propia-sin-trackear\.md/, 'lo propio queda sin trackear');
    } else {
      assert.equal(r.commit, false);
      assert.match(r.motivo, /tests/);
      assert.deepEqual(enCommit, spawnSync('git', ['show', '--name-only', '--format=', 'HEAD~0'], { cwd: proy, encoding: 'utf8' }).stdout.split('\n').filter(Boolean).sort());
      assert.match(spawnSync('git', ['log', '-1', '--format=%s'], { cwd: proy, encoding: 'utf8' }).stdout, /^proyecto/, 'sin tests en verde no commitea');
    }
    fs.rmSync(base, { recursive: true, force: true });
  }
});
