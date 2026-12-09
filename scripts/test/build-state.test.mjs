import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildState } from '../build-state.mjs';
import { KIT_ROOT } from '../lib/kit.mjs';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-'));
  for (const d of ['tasks', 'handoffs', 'config']) fs.mkdirSync(path.join(dir, d));
  fs.copyFileSync(path.join(KIT_ROOT, 'tasks', '_plantilla.md'), path.join(dir, 'tasks', '_plantilla.md'));
  fs.copyFileSync(path.join(KIT_ROOT, 'handoffs', '_plantilla.md'), path.join(dir, 'handoffs', '_plantilla.md'));
  fs.writeFileSync(
    path.join(dir, 'config', 'ai-budget.yaml'),
    `umbrales:
  aviso_pct: 70
  critico_pct: 90
herramientas:
  codex:
    plan: Plus
    limites_confirmados: true
    ventanas:
      - id: sesion_5h
        nombre: Sesión 5 h
        consumo_pct: 50
        fuente: estimado
      - id: semanal
        nombre: Semanal
        consumo_pct: 20
  cursor:
    plan: Pro
    limites_confirmados: false
    ventanas: []
`,
  );
  return dir;
}

const run = (dir, script, ...args) =>
  execFileSync(process.execPath, [path.join(KIT_ROOT, 'scripts', script), ...args, '--root', dir], { encoding: 'utf8' });

test('flujo completo: crear, mover, handoff y consumo', () => {
  const dir = fixture();
  run(dir, 'new.mjs', 'task', '--titulo', 'Armar el esqueleto', '--dueño', 'codex', '--complejidad', 'mecánica', '--modelo', 'gpt-6-luna');
  run(dir, 'new.mjs', 'task', '--titulo', 'Revisar diseño', '--dueno', 'cursor', '--complejidad', 'rutina', '--modelo', 'Composer 2.5', '--depende', 'T-001', '--aprobacion');

  let s = buildState(dir);
  assert.equal(s.errores.length, 0, JSON.stringify(s.errores));
  assert.equal(s.tareas.length, 2);
  const codex = s.nodos.find((n) => n.id === 'codex');
  assert.equal(codex.siguiente.id, 'T-001');
  assert.equal(s.nodos.find((n) => n.id === 'cursor').cola.esperando_dependencias, 1);

  run(dir, 'move.mjs', 'T-001', 'en-curso', '--actor', 'codex');
  s = buildState(dir);
  assert.equal(s.nodos.find((n) => n.id === 'codex').tarea_actual.id, 'T-001');
  assert.equal(s.nodos.find((n) => n.id === 'codex').estado, 'trabajando');

  // No se puede cerrar con criterios sin marcar.
  assert.throws(() => run(dir, 'move.mjs', 'T-001', 'hecha', '--actor', 'codex'));
  const t1 = path.join(dir, 'tasks', fs.readdirSync(path.join(dir, 'tasks')).find((f) => f.startsWith('T-001')));
  fs.writeFileSync(t1, fs.readFileSync(t1, 'utf8').replaceAll('- [ ]', '- [x]'));
  run(dir, 'move.mjs', 'T-001', 'hecha', '--actor', 'codex', '--nota', 'listo');
  run(dir, 'new.mjs', 'handoff', '--tarea', 'T-001', '--de', 'codex', '--para', 'cursor');
  run(dir, 'consumo.mjs', 'codex', 'sesion_5h', '+25');

  s = buildState(dir);
  assert.equal(s.tareas.find((t) => t.id === 'T-001').avance, 100);
  assert.equal(s.nodos.find((n) => n.id === 'cursor').siguiente.id, 'T-002');
  assert.ok(s.aristas.some((a) => a.tipo === 'handoff' && a.de === 'codex' && a.a === 'cursor'));
  assert.equal(s.presupuesto.herramientas.codex.ventanas[0].consumo_pct, 75);
  assert.equal(s.presupuesto.herramientas.codex.estado, 'aviso');
  assert.ok(s.alertas.some((a) => a.nivel === 'aviso' && a.herramienta === 'codex'));
  assert.ok(s.eventos.length >= 4);
  // Los comentarios del YAML sobreviven a la edición por líneas.
  assert.match(fs.readFileSync(path.join(dir, 'config', 'ai-budget.yaml'), 'utf8'), /fuente: estimado/);

  // Con requiere_aprobacion, "hecha" queda en esperando-humano.
  const t2 = path.join(dir, 'tasks', fs.readdirSync(path.join(dir, 'tasks')).find((f) => f.startsWith('T-002')));
  fs.writeFileSync(t2, fs.readFileSync(t2, 'utf8').replaceAll('- [ ]', '- [x]'));
  run(dir, 'move.mjs', 'T-002', 'hecha', '--actor', 'cursor');
  s = buildState(dir);
  assert.equal(s.tareas.find((t) => t.id === 'T-002').estado, 'esperando-humano');
  assert.equal(s.nodos.find((n) => n.id === 'humano').aprobaciones[0].id, 'T-002');

  // Consumo bloqueado si los límites no están confirmados.
  assert.throws(() => run(dir, 'consumo.mjs', 'cursor', 'mensual', '+1'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('errores de formato se reportan sin romper', () => {
  const dir = fixture();
  fs.writeFileSync(path.join(dir, 'tasks', 'T-009-mal.md'), '---\nid: T-009\nestado: volando\n---\n');
  const s = buildState(dir);
  assert.ok(s.errores.some((e) => /faltan campos/.test(e.error)));
  assert.ok(s.errores.some((e) => /estado "volando"/.test(e.error)));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ventana reiniciada sin medir: 0 para decidir, "sin medir" para mostrar; consumo guarda la hora', () => {
  const dir = fixture();
  const budget = path.join(dir, 'config', 'ai-budget.yaml');
  fs.writeFileSync(budget, fs.readFileSync(budget, 'utf8').replace('        consumo_pct: 50\n', '        consumo_pct: 98\n        proximo_reinicio: 2020-01-01 07:20\n'));
  let v = buildState(dir).presupuesto.herramientas.codex.ventanas[0];
  assert.equal(v.reinicio_vencido, true);
  assert.equal(v.sin_medir, true);
  assert.equal(v.consumo_pct, 0);

  run(dir, 'consumo.mjs', 'codex', 'sesion_5h', '39', '--fuente', 'panel', '--reinicio', '2099-01-01 18:10');
  v = buildState(dir).presupuesto.herramientas.codex.ventanas[0];
  assert.equal(v.sin_medir, false);
  assert.equal(v.consumo_pct, 39);
  assert.match(String(v.actualizado), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  fs.rmSync(dir, { recursive: true, force: true });
});
