// T-050: el wizard de instalación (npm run instalar), en su modo sin preguntas.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { banner, logo, ponerPlan } from '../instalar.mjs';
import { columnasPara, modoColor } from '../lib/logo.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const PRESUPUESTO = `version: 1
herramientas:

  claude-code:
    servicio: Claude
    plan: null
    ventanas:
      - id: sesion_5h
        consumo_pct: 0

  codex:
    servicio: ChatGPT (Codex)
    plan: null  # completalo
    ventanas:
      - id: sesion_5h
`;

test('ponerPlan: cambia solo el plan de esa herramienta', () => {
  const t = ponerPlan(ponerPlan(PRESUPUESTO, 'codex', 'Plus'), 'claude-code', 'Pro');
  assert.match(t, /claude-code:\n {4}servicio: Claude\n {4}plan: Pro\n/);
  assert.match(t, /codex:\n {4}servicio: ChatGPT \(Codex\)\n {4}plan: Plus\n/);
  assert.equal(ponerPlan(PRESUPUESTO, 'cursor', 'Pro'), PRESUPUESTO, 'una herramienta que no está no se agrega');
});

test('banner: arte ASCII sin colores cuando no hay terminal', () => {
  const b = banner(false);
  assert.ok(b.split('\n').length >= 5);
  assert.doesNotMatch(b, /\x1b\[/);
});

test('logo: el avatar en ASCII imprimible, del ancho que se pida y con color solo si se pide', () => {
  for (const cols of [40, 72, 96]) {
    const sin = logo(false, cols), lineas = sin.split('\n');
    assert.ok(lineas.length >= cols * 0.4, `${cols} columnas: muy pocas líneas`);
    assert.ok(Math.max(...lineas.map((l) => l.length)) <= cols, `${cols} columnas: se pasa de ancho`);
    assert.doesNotMatch(sin, /[^\x20-\x7e\n]/, 'solo ASCII imprimible, sin códigos de color');
  }
  assert.match(logo('truecolor', 60), /\x1b\[38;2;\d+;\d+;\d+m/);
  assert.match(logo('256', 60), /\x1b\[38;5;\d+m/);
});

test('columnasPara y modoColor: se adaptan a la terminal', () => {
  assert.equal(columnasPara(80, 60), 76);
  assert.equal(columnasPara(200, 200), 96);
  assert.equal(columnasPara(50, 60), 46);
  assert.ok(columnasPara(120, 30) >= 40, 'en una terminal baja no baja de 40');
  assert.equal(modoColor({}, false, 'linux'), null);
  assert.equal(modoColor({ NO_COLOR: '1' }, true, 'win32'), null);
  assert.equal(modoColor({}, true, 'win32'), 'truecolor');
  assert.equal(modoColor({ COLORTERM: 'truecolor' }, true, 'linux'), 'truecolor');
  assert.equal(modoColor({ TERM: 'xterm-256color' }, true, 'linux'), '256');
});

test('instalar --si: carga los planes y crea el primer proyecto, sin preguntar', { skip: process.env.ORQ_AGENTE ? 'adentro de un agente' : false }, () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'orq-instalar-'));
  const kit = path.join(base, 'kit');
  try {
    // Una plantilla recién bajada: la arma el exportador.
    const e = spawnSync(process.execPath, [path.join(KIT, 'scripts', 'exportar-plantilla.mjs'), '--a', kit, '--sin-verificar'], { cwd: KIT, encoding: 'utf8', timeout: 120_000 });
    assert.equal(e.status, 0, `${e.stdout}${e.stderr}`);
    const r = spawnSync(process.execPath, ['scripts/instalar.mjs', '--si', '--plan-claude-code', 'Pro', '--plan-codex', 'Plus', '--sin-datos', '--sin-git', '--proyecto', '../mi-app', '--nombre', 'Mi App'], {
      cwd: kit, encoding: 'utf8', timeout: 120_000, env: { ...process.env, NO_COLOR: '1' },
    });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    const presupuesto = fs.readFileSync(path.join(kit, 'config', 'ai-budget.yaml'), 'utf8');
    assert.match(presupuesto, /claude-code:[\s\S]*?plan: Pro/);
    assert.match(presupuesto, /codex:[\s\S]*?plan: Plus/);
    assert.ok(fs.existsSync(path.join(base, 'mi-app', 'AGENTS.md')), 'no creó el proyecto');
    assert.match(fs.readFileSync(path.join(base, 'mi-app', 'config', 'proyecto.yaml'), 'utf8'), /nombre: Mi App/);
    assert.match(r.stdout, /npm run panel/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
