#!/usr/bin/env node
// Reporta un bug del kit encontrado en un proyecto: lo guarda en reportes-kit/ y le imprime al humano
// el prompt para pasarle a la orquestadora del kit (el chat de Claude Code abierto en el kit).
//
//   node scripts/reportar-kit.mjs --titulo "despachar --una no termina" --detalle "…" [--archivos scripts/despachar.mjs]
//                                 [--arreglo-local "commit abc123: …"] [--actor codex]
//   node scripts/reportar-kit.mjs --listar
//
// Sin datos personales en el texto (el pre-commit lo verifica igual). El reporte se commitea con el proyecto.
import fs from 'node:fs';
import path from 'node:path';
import { KIT_ROOT, ahora, fail, parseArgs, readYamlFile, slugify } from './lib/kit.mjs';

const args = parseArgs(process.argv.slice(2));
const root = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
const dir = path.join(root, 'reportes-kit');

function reportes() {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^K-\d{3}-.*\.md$/.test(f))
    .sort()
    .map((f) => ({ f, texto: fs.readFileSync(path.join(dir, f), 'utf8') }));
}

if (args.listar) {
  const lista = reportes();
  if (!lista.length) console.log('· no hay reportes de bugs del kit');
  for (const { f, texto } of lista) console.log(`${(texto.match(/^estado:\s*(.+)$/m)?.[1] ?? '?').padEnd(9)} ${f}`);
  process.exit(0);
}

const titulo = typeof args.titulo === 'string' ? args.titulo.trim() : fail('falta --titulo "…" (qué falla, en una línea)');
const detalle = typeof args.detalle === 'string' ? args.detalle.trim() : fail('falta --detalle "…" (cómo se reproduce, qué esperabas, qué pasó)');
const proyecto = (() => {
  try {
    return readYamlFile(path.join(root, 'config', 'proyecto.yaml'))?.nombre ?? path.basename(root);
  } catch {
    return path.basename(root);
  }
})();
// Dónde está el kit: el presupuesto compartido apunta a él (config/ai-budget.yaml → compartido).
const kit = (() => {
  try {
    const c = readYamlFile(path.join(root, 'config', 'ai-budget.yaml'))?.compartido;
    return c ? path.resolve(root, 'config', path.dirname(path.dirname(String(c)))) : null;
  } catch {
    return null;
  }
})();

const n = reportes().reduce((max, { f }) => Math.max(max, Number(f.slice(2, 5))), 0) + 1;
const id = `K-${String(n).padStart(3, '0')}`;
const archivo = path.join(dir, `${id}-${slugify(titulo)}.md`);
const lista = (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(
  archivo,
  [
    '---',
    `id: ${id}`,
    `titulo: ${JSON.stringify(titulo)}`,
    'estado: abierto           # abierto | resuelto (lo cambia la orquestadora del kit al arreglarlo)',
    `proyecto: ${JSON.stringify(proyecto)}`,
    `reportado_por: ${typeof args.actor === 'string' ? args.actor : 'desconocido'}`,
    `fecha: ${ahora()}`,
    '---',
    '',
    '## Qué pasa',
    '',
    detalle,
    '',
    '## Archivos del kit involucrados',
    '',
    lista(args.archivos).map((a) => `- \`${a}\``).join('\n') || '- (sin especificar)',
    '',
    '## Arreglo local en este proyecto',
    '',
    typeof args['arreglo-local'] === 'string' ? args['arreglo-local'] : 'Ninguno: el proyecto sigue con el bug hasta que se arregle en el kit.',
    '',
  ].join('\n'),
  'utf8',
);

// La primera línea arranca la skill /resolver-reporte en el chat del kit: va sin sangría.
const prompt = [
  `/resolver-reporte ${id}`,
  `Bug del kit reportado desde ${proyecto} (${id}): ${titulo}.`,
  `Detalle: ${archivo}`,
  'Arreglalo en el kit con un test, sincronizalo a los proyectos sin pisar sus cambios propios, y marcá el reporte como resuelto.',
].join('\n');
console.log(`✓ ${path.relative(root, archivo)}`);
console.log(`\nPasale esto a la orquestadora del kit${kit ? ` (chat de Claude Code en ${kit})` : ''}:\n`);
console.log(prompt);
