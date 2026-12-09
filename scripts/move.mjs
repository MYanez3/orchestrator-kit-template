#!/usr/bin/env node
// Cambia el estado de una tarea o handoff, deja la línea en el Historial y regenera el estado.
//
//   node scripts/move.mjs T-002 en-curso --actor cursor
//   node scripts/move.mjs T-002 hecha --actor cursor --nota "tests verdes"
//   node scripts/move.mjs T-002 esperando-humano --actor cursor --motivo "confirmar push a GitHub"
//   node scripts/move.mjs T-002 pendiente --actor orquestadora --dueño codex --modelo gpt-6-luna   (reasignar)
//   node scripts/move.mjs H-001 aceptado --actor cursor
import fs from 'node:fs';
import path from 'node:path';
import { buildState } from './build-state.mjs';
import {
  ACTORES,
  DUENOS,
  ESTADOS_HANDOFF,
  ESTADOS_TAREA,
  KIT_ROOT,
  NOMBRES,
  ahora,
  appendToSection,
  dueñoDe,
  fail,
  findById,
  hoy,
  norm,
  parseArgs,
  paths,
  readText,
  rel,
  sections,
  setFrontmatterField,
  splitFrontmatter,
  writeAtomic,
} from './lib/kit.mjs';

const args = parseArgs(process.argv.slice(2));
const [id, estadoRaw] = args._;
const root = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
const p = paths(root);

if (!id || !estadoRaw) fail('uso: node scripts/move.mjs <T-NNN|H-NNN> <estado> --actor <quién> [--nota "..."]');
const actor = norm(args.actor);
if (!ACTORES.includes(actor)) fail(`--actor es obligatorio (${ACTORES.join(' | ')})`);
const estado = norm(estadoRaw);
const nota = typeof args.nota === 'string' ? args.nota : '';

if (id.startsWith('H-')) {
  if (!ESTADOS_HANDOFF.includes(estado)) fail(`estado de handoff inválido (${ESTADOS_HANDOFF.join(' | ')})`);
  const file = findById(p.handoffs, id) ?? fail(`no existe el handoff ${id}`);
  writeAtomic(file, setFrontmatterField(readText(file), 'estado', estado));
  console.log(`✓ ${rel(root, file)} → ${estado}`);
} else {
  if (!ESTADOS_TAREA.includes(estado)) fail(`estado de tarea inválido (${ESTADOS_TAREA.join(' | ')})`);
  const file = findById(p.tasks, id) ?? fail(`no existe la tarea ${id}`);
  let text = readText(file);
  const { data, body } = splitFrontmatter(text);

  let final = estado;
  if (estado === 'hecha' && data.requiere_aprobacion === true && actor !== 'humano') {
    final = 'esperando-humano';
    console.log('! requiere_aprobacion: true → queda en esperando-humano hasta que el humano la apruebe');
  }
  if (final === 'hecha') {
    const criterios = sections(body)['criterios de aceptacion'] ?? '';
    const abiertos = [...criterios.matchAll(/^\s*[-*]\s+\[ \]\s+(.+)$/gm)].map((m) => m[1]);
    if (abiertos.length && !args.forzar) {
      fail(`quedan ${abiertos.length} criterio(s) sin marcar:\n  - ${abiertos.join('\n  - ')}\nMarcalos con [x] o usá --forzar si el humano lo aceptó así.`);
    }
  }

  const detalles = [];
  text = setFrontmatterField(text, 'estado', final);
  text = setFrontmatterField(text, 'actualizada', hoy());
  if (args['dueño'] ?? args.dueno) {
    const nuevo = norm(args['dueño'] ?? args.dueno);
    if (!DUENOS.includes(nuevo)) fail(`--dueño inválido (${DUENOS.join(' | ')})`);
    text = setFrontmatterField(text, 'dueño', nuevo);
    detalles.push(`reasignada de ${NOMBRES[dueñoDe(data)] ?? dueñoDe(data)} a ${NOMBRES[nuevo]}`);
  }
  if (typeof args.modelo === 'string') {
    text = setFrontmatterField(text, 'modelo', args.modelo);
    detalles.push(`modelo ${data.modelo} → ${args.modelo}`);
  }
  if (typeof args.esfuerzo === 'string') text = setFrontmatterField(text, 'esfuerzo', norm(args.esfuerzo));
  if (final === 'esperando-humano' || final === 'bloqueada') {
    const motivo = typeof args.motivo === 'string' ? args.motivo : data.motivo_espera ?? (final === 'esperando-humano' ? 'requiere aprobación' : null);
    text = setFrontmatterField(text, 'motivo_espera', motivo);
    if (motivo) detalles.push(motivo);
  } else if (data.motivo_espera != null) {
    text = setFrontmatterField(text, 'motivo_espera', null);
  }
  if (nota) detalles.push(nota);
  text = appendToSection(text, 'Historial', `- ${ahora()} · ${actor} · ${final}${detalles.length ? ` · ${detalles.join(' · ')}` : ''}`);
  writeAtomic(file, text);
  console.log(`✓ ${rel(root, file)} → ${final}`);
}

const state = buildState(root);
writeAtomic(p.state, `${JSON.stringify(state, null, 2)}\n`);
for (const e of state.errores) console.log(`  ✗ ${e.archivo}: ${e.error}`);
for (const a of state.alertas.filter((x) => x.nivel !== 'info')) console.log(`  ! ${a.texto}`);
if (!fs.existsSync(p.budget)) console.log('  ! falta config/ai-budget.yaml');
