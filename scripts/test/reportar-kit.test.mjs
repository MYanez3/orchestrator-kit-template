import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { KIT_ROOT } from '../lib/kit.mjs';

test('reportar-kit: guarda K-NNN en reportes-kit/ y arma el prompt para la orquestadora del kit', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-rk-'));
  const proyecto = path.join(base, 'MiProyecto');
  fs.mkdirSync(path.join(proyecto, 'config'), { recursive: true });
  fs.writeFileSync(path.join(proyecto, 'config', 'proyecto.yaml'), 'nombre: Mi Proyecto\n');
  fs.writeFileSync(path.join(proyecto, 'config', 'ai-budget.yaml'), 'compartido: ../../Orchestrator-Kit/config/ai-budget.yaml\n');
  const run = (...a) => spawnSync(process.execPath, [path.join(KIT_ROOT, 'scripts', 'reportar-kit.mjs'), ...a, '--root', proyecto], { encoding: 'utf8' });
  const r = run('--titulo', 'despachar --una no termina', '--detalle', 'Queda esperando aunque su tarea se integró.', '--archivos', 'scripts/despachar.mjs', '--actor', 'codex');
  assert.equal(r.status, 0, r.stderr);
  const archivo = path.join(proyecto, 'reportes-kit', 'K-001-despachar-una-no-termina.md');
  const texto = fs.readFileSync(archivo, 'utf8');
  assert.match(texto, /estado: abierto/);
  assert.match(texto, /proyecto: "Mi Proyecto"/);
  assert.match(texto, /`scripts\/despachar\.mjs`/);
  assert.match(r.stdout, /Bug del kit reportado desde Mi Proyecto \(K-001\)/);
  // Pegado tal cual en el chat del kit, arranca la skill /resolver-reporte (tiene que ir al principio de la línea).
  assert.match(r.stdout, /^\/resolver-reporte K-001$/m);
  assert.ok(r.stdout.includes(path.join(base, 'Orchestrator-Kit')), 'el prompt dice dónde está el kit');
  assert.equal(run('--titulo', 'otro', '--detalle', 'x').status, 0);
  assert.ok(fs.existsSync(path.join(proyecto, 'reportes-kit', 'K-002-otro.md')), 'numera solo');
  assert.notEqual(run('--detalle', 'sin título').status, 0);
  fs.rmSync(base, { recursive: true, force: true });
});
