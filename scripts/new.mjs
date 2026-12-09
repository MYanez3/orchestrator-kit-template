#!/usr/bin/env node
// Crea una tarea o un handoff a partir de su plantilla, con el siguiente ID libre.
//
//   node scripts/new.mjs task --titulo "Armar CI" --dueño codex --complejidad rutina --modelo gpt-6.1-sol
//        [--esfuerzo medium] [--prioridad 1] [--depende T-001,T-002] [--aprobacion] [--spec specs/x.md] [--actor orquestadora]
//        [--tipo pantalla,bug] [--skills animate]   (skills que la IA tiene que usar: config/skills.yaml → por_tipo)
//   node scripts/new.mjs handoff --tarea T-002 --de claude-code --para cursor [--modelo "Composer 2.5"]
//
// "--dueno" funciona igual que "--dueño".
import fs from 'node:fs';
import path from 'node:path';
import {
  ACTORES,
  COMPLEJIDADES,
  DUENOS,
  KIT_ROOT,
  NOMBRES,
  ahora,
  appendToSection,
  fail,
  findById,
  hoy,
  nextId,
  norm,
  parseArgs,
  paths,
  readText,
  rel,
  setFrontmatterField,
  slugify,
} from './lib/kit.mjs';
import { skillInstalada, skillsPorTipo } from './lib/skills-tarea.mjs';

const args = parseArgs(process.argv.slice(2));
const kind = args._[0];
const root = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
const p = paths(root);

function requireEnum(name, value, allowed) {
  if (value === undefined || value === true) fail(`falta --${name} (${allowed.join(' | ')})`);
  const v = norm(value);
  if (!allowed.includes(v)) fail(`--${name} "${value}" no es válido (${allowed.join(' | ')})`);
  return v;
}

function requireText(name, value) {
  if (value === undefined || value === true || String(value).trim() === '') fail(`falta --${name}`);
  return String(value).trim();
}

// Quita los comentarios de ayuda del frontmatter de la plantilla.
function cleanTemplate(text) {
  const end = text.indexOf('\n---', 4);
  const fm = text
    .slice(0, end)
    .split('\n')
    .map((l) => l.replace(/\s+#\s.*$/, ''))
    .join('\n');
  return fm + text.slice(end);
}

function fromTemplate(dir, fields) {
  let text = cleanTemplate(readText(path.join(dir, '_plantilla.md')));
  for (const [k, v] of Object.entries(fields)) text = setFrontmatterField(text, k, v);
  return text;
}

if (kind === 'task') {
  const titulo = requireText('titulo', args.titulo);
  const dueño = requireEnum('dueño', args['dueño'] ?? args.dueno, DUENOS);
  const complejidad = requireEnum('complejidad', args.complejidad, COMPLEJIDADES);
  const modelo = dueño === 'humano' ? (args.modelo === undefined ? 'n/a' : String(args.modelo)) : requireText('modelo', args.modelo);
  const actor = args.actor ? requireEnum('actor', args.actor, ACTORES) : 'orquestadora';
  const depende = typeof args.depende === 'string' ? args.depende.split(',').map((s) => s.trim()).filter(Boolean) : [];
  for (const d of depende) if (!findById(p.tasks, d)) fail(`--depende ${d}: esa tarea no existe`);
  // Skills: --tipo las toma de config/skills.yaml → por_tipo (solo las instaladas); --skills las suma a mano.
  const lista = (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
  const porTipo = skillsPorTipo(root, lista(args.tipo));
  if (porTipo.desconocidos.length) fail(`--tipo ${porTipo.desconocidos.join(', ')}: no está en config/skills.yaml → por_tipo (${porTipo.tipos.join(', ')})`);
  if (porTipo.noInstaladas.length) console.warn(`! sin instalar en este repo, no se piden: ${porTipo.noInstaladas.join(', ')}`);
  for (const s of lista(args.skills)) if (!skillInstalada(root, s)) fail(`--skills ${s}: no está instalada en .claude/skills ni en .agents/skills`);
  const skills = [...new Set([...porTipo.skills, ...lista(args.skills)])];

  const id = nextId(p.tasks, 'T');
  let text = fromTemplate(p.tasks, {
    id,
    titulo,
    estado: 'pendiente',
    'dueño': dueño,
    complejidad,
    modelo,
    esfuerzo: typeof args.esfuerzo === 'string' ? norm(args.esfuerzo) : null,
    prioridad: args.prioridad ? Number(args.prioridad) : 2,
    depende_de: depende,
    skills,
    requiere_aprobacion: Boolean(args.aprobacion),
    spec: typeof args.spec === 'string' ? args.spec : null,
    creada: hoy(),
    actualizada: hoy(),
  });
  // La plantilla trae una línea de historial de ejemplo: se reemplaza por la real.
  text = text.replace(/^## Historial[\s\S]*$/m, '## Historial\n');
  text = appendToSection(text, 'Historial', `- ${ahora()} · ${actor} · creada · asignada a ${NOMBRES[dueño]} (${modelo})`);
  const file = path.join(p.tasks, `${id}-${slugify(titulo)}.md`);
  fs.writeFileSync(file, text, 'utf8');
  console.log(`✓ ${rel(root, file)}`);
} else if (kind === 'handoff') {
  const tarea = requireText('tarea', args.tarea);
  if (!findById(p.tasks, tarea)) fail(`--tarea ${tarea}: esa tarea no existe`);
  const de = requireEnum('de', args.de, ACTORES);
  const para = requireEnum('para', args.para, ACTORES);
  const id = nextId(p.handoffs, 'H');
  const text = fromTemplate(p.handoffs, {
    id,
    tarea,
    de,
    para,
    estado: 'abierto',
    fecha: ahora(),
    modelo_sugerido: typeof args.modelo === 'string' ? args.modelo : null,
  });
  const file = path.join(p.handoffs, `${id}-${tarea}-${de}-a-${para}.md`);
  fs.writeFileSync(file, text, 'utf8');
  console.log(`✓ ${rel(root, file)}  ← completá las secciones antes de cerrar tu turno`);
} else {
  fail('uso: node scripts/new.mjs task|handoff [opciones]  (ver el encabezado del script)');
}
