#!/usr/bin/env node
// Marca criterios de aceptación como cumplidos sin editar el archivo a mano.
//
//   node scripts/tildar.mjs T-009 2          marca el 2º criterio
//   node scripts/tildar.mjs T-009 1 3 4      varios a la vez
//   node scripts/tildar.mjs T-009 --todos    todos
//
// Con ORQ_ROOT (lo pone el despachador) escribe en el repo principal aunque corra desde un worktree.
import path from 'node:path';
import { buildState } from './build-state.mjs';
import { KIT_ROOT, fail, findById, hoy, parseArgs, paths, readText, rel, setFrontmatterField, writeAtomic } from './lib/kit.mjs';

const args = parseArgs(process.argv.slice(2));
const [id, ...nums] = args._;
const root = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
const p = paths(root);
if (!id || (!nums.length && !args.todos)) fail('uso: node scripts/tildar.mjs <T-NNN> <n> [n…] | --todos');

const file = findById(p.tasks, id) ?? fail(`no existe la tarea ${id}`);
let text = readText(file);
const m = text.match(/^##[ \t]+Criterios de aceptaci[oó]n[ \t]*$/im) ?? fail('la tarea no tiene sección "Criterios de aceptación"');
const start = m.index + m[0].length;
const nextSection = text.slice(start).search(/^##[ \t]+/m);
const end = nextSection === -1 ? text.length : start + nextSection;
const lines = text.slice(start, end).split('\n');

const idx = lines.map((l, i) => (/^\s*[-*]\s+\[( |x|X)\]\s+/.test(l) ? i : -1)).filter((i) => i !== -1);
const elegidos = args.todos ? idx.map((_, k) => k + 1) : nums.map(Number);
for (const n of elegidos) {
  if (!Number.isInteger(n) || n < 1 || n > idx.length) fail(`criterio ${n} fuera de rango (hay ${idx.length})`);
  lines[idx[n - 1]] = lines[idx[n - 1]].replace(/\[( )\]/, '[x]');
}
text = text.slice(0, start) + lines.join('\n') + text.slice(end);
text = setFrontmatterField(text, 'actualizada', hoy());
writeAtomic(file, text);

const hechos = lines.filter((l) => /^\s*[-*]\s+\[(x|X)\]/.test(l)).length;
console.log(`✓ ${rel(root, file)}: ${hechos}/${idx.length} criterios cumplidos`);
writeAtomic(p.state, `${JSON.stringify(buildState(root), null, 2)}\n`);
