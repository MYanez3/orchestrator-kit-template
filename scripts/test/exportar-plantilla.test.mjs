// T-049: la plantilla pública sale del kit sin datos del dueño y sin tocar el kit.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { limpiarPresupuesto, reemplazar } from '../exportar-plantilla.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('reemplazar: aplica las reglas en orden, la más específica primero', () => {
  const reglas = [{ de: 'de otro proyecto', a: 'de otro proyecto' }, { de: 'otro proyecto', a: 'otro proyecto' }];
  assert.equal(reemplazar('traído de otro proyecto; en otro proyecto', reglas), 'traído de otro proyecto; en otro proyecto');
});

test('limpiarPresupuesto: planes, consumo y fechas vuelven a cero; la estructura queda', () => {
  const antes = `# Límites verificados en la documentación oficial el 2026-10-03 y confirmados por el humano
version: 1
actualizado: 2026-10-04
herramientas:
  codex:
    servicio: ChatGPT (Codex)
    plan: Plus
    precio_mes: 20
    restablecimientos_gratis: "4 disponibles"
    limites_confirmados: true
    confirmado: 2026-10-03
    notas: "Mensajes locales estimados"
    ventanas:
      - id: sesion_5h
        nombre: Sesión (5 h)
        proximo_reinicio: 2026-12-09 08:20
        consumo_pct: 42
        fuente: panel
        actualizado: 2026-12-09 03:30
`;
  const d = limpiarPresupuesto(antes);
  assert.match(d, /plan: null/);
  assert.match(d, /precio_mes: null/);
  assert.match(d, /limites_confirmados: false/);
  assert.match(d, /consumo_pct: 0\b/);
  assert.match(d, /proximo_reinicio: null/);
  assert.match(d, /fuente: estimado/);
  assert.match(d, /- id: sesion_5h/);
  assert.doesNotMatch(d, /restablecimientos_gratis|2026-1[0-2]|Plus|42/);
});

test('exportar: copia limpia sin datos del dueño, sin tareas propias, y el kit queda igual', { skip: process.env.ORQ_AGENTE ? 'adentro de un agente' : false }, () => {
  const destino = fs.mkdtempSync(path.join(os.tmpdir(), 'orq-plantilla-'));
  const presupuestoAntes = fs.readFileSync(path.join(KIT, 'config', 'ai-budget.yaml'));
  try {
    const r = spawnSync(process.execPath, [path.join(KIT, 'scripts', 'exportar-plantilla.mjs'), '--a', destino, '--sin-verificar'], { cwd: KIT, encoding: 'utf8', timeout: 120_000 });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    const existe = (rel) => fs.existsSync(path.join(destino, rel));
    for (const rel of ['README.md', 'AGENTS.md', 'scripts/scaffold.mjs', 'config/ai-budget.yaml', 'tasks/_plantilla.md', 'docs/index.md']) assert.ok(existe(rel), `falta ${rel}`);
    // Nada propio del kit del dueño.
    for (const rel of ['config/plantilla.yaml', 'config/consumo-historial.jsonl', 'reportes-kit', 'logs', 'docs/investigacion', 'specs/panel-multiproyecto.md']) assert.ok(!existe(rel), `no tiene que viajar ${rel}`);
    assert.deepEqual(fs.readdirSync(path.join(destino, 'tasks')).sort(), ['.gitkeep', '_plantilla.md']);
    assert.deepEqual(fs.readdirSync(path.join(destino, 'private')), ['README.md']);
    assert.match(fs.readFileSync(path.join(destino, 'config', 'proyectos.yaml'), 'utf8'), /^proyectos:\n {2}- id: kit\n/m);
    assert.doesNotMatch(fs.readFileSync(path.join(destino, 'config', 'proyectos.yaml'), 'utf8'), /\.\.\//);
    assert.match(fs.readFileSync(path.join(destino, 'config', 'proyecto.yaml'), 'utf8'), /repos: \[\]/);
    assert.match(fs.readFileSync(path.join(destino, 'config', 'ai-budget.yaml'), 'utf8'), /consumo_pct: 0\b/);
    // Ningún identificador prohibido (config/plantilla.yaml del kit, si existe).
    const config = path.join(KIT, 'config', 'plantilla.yaml');
    if (fs.existsSync(config)) {
      const r2 = spawnSync(process.execPath, [path.join(KIT, 'scripts', 'exportar-plantilla.mjs'), '--revisar', destino], { cwd: KIT, encoding: 'utf8' });
      assert.equal(r2.status, 0, `quedaron identificadores en la copia:\n${r2.stdout}${r2.stderr}`);
    }
    // El kit no se tocó.
    assert.deepEqual(fs.readFileSync(path.join(KIT, 'config', 'ai-budget.yaml')), presupuestoAntes);
  } finally {
    fs.rmSync(destino, { recursive: true, force: true });
  }
});
