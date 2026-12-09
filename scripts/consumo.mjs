#!/usr/bin/env node
// Actualiza el consumo de una ventana en config/ai-budget.yaml sin tocar el resto del archivo.
//
//   node scripts/consumo.mjs codex sesion_5h +6            suma 6 puntos (estimación al cerrar una tarea)
//   node scripts/consumo.mjs claude-code semanal 42 --fuente panel --reinicio "2026-10-09 18:00"
//                                                          valor real leído del panel del servicio
//   node scripts/consumo.mjs codex sesion_5h 0 --fuente panel   tras un reinicio
//   --actor <quién>   queda en el historial (config/consumo-historial.jsonl, junto al ai-budget.yaml)
import { buildState } from './build-state.mjs';
import { applyConsumoUpdate, FUENTES_VALIDAS } from './lib/consumo-update.mjs';
import { ACTORES, KIT_ROOT, fail, norm, parseArgs, paths, readYamlFile, writeAtomic } from './lib/kit.mjs';
import path from 'node:path';
import fs from 'node:fs';

const args = parseArgs(process.argv.slice(2));
const [herramienta, ventana, valorRaw] = args._;
const root = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
const p = paths(root);

if (!herramienta || !ventana || valorRaw === undefined) {
  fail('uso: node scripts/consumo.mjs <herramienta> <ventana> <+N|N> [--fuente estimado|panel|medido] [--reinicio "AAAA-MM-DD HH:MM"]');
}
const fuente = typeof args.fuente === 'string' ? args.fuente : 'estimado';
if (!FUENTES_VALIDAS.includes(fuente)) fail(`--fuente tiene que ser ${FUENTES_VALIDAS.join(' | ')}`);
const actor = typeof args.actor === 'string' ? norm(args.actor) : null;
if (actor && !ACTORES.includes(actor)) fail(`--actor inválido (${ACTORES.join(' | ')})`);

const file = (() => {
  const budget = p.budget;
  if (!fs.existsSync(budget)) fail('no existe config/ai-budget.yaml');
  const local = readYamlFile(budget);
  if (local?.compartido) return path.resolve(path.dirname(budget), String(local.compartido));
  return budget;
})();

const data = readYamlFile(file);
const h = data?.herramientas?.[herramienta] ?? fail(`"${herramienta}" no está en ${file}`);
const v = (h.ventanas ?? []).find((x) => x?.id === ventana) ??
  fail(`"${ventana}" no es una ventana de ${herramienta} (hay: ${(h.ventanas ?? []).map((x) => x.id).join(', ')})`);

const actual = Number(v.consumo_pct ?? 0);
const relativo = /^[+-]/.test(valorRaw);
const n = Number(valorRaw);
if (!Number.isFinite(n)) fail(`valor inválido: ${valorRaw}`);
const nuevo = Math.max(0, Math.min(100, Math.round(relativo ? actual + n : n)));

const r = applyConsumoUpdate(root, {
  file,
  herramienta,
  ventana,
  valorAbsoluto: nuevo,
  fuente,
  reinicio: typeof args.reinicio === 'string' ? args.reinicio : undefined,
  actor,
  historial: 'always',
  rebuildState: false,
});

console.log(`✓ ${herramienta} · ${ventana}: ${actual}% → ${r.nuevo}% (${fuente})`);

const state = buildState(root);
writeAtomic(p.state, `${JSON.stringify(state, null, 2)}\n`);
for (const a of state.alertas.filter((x) => x.herramienta === herramienta && x.nivel !== 'info')) console.log(`  ! ${a.texto}`);
