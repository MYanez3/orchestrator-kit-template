#!/usr/bin/env node
// Copia la estructura del kit a una carpeta nueva (sin tareas, handoffs ni datos privados).
//
//   node scripts/scaffold.mjs ../mi-proyecto --nombre "Mi proyecto"
//   node scripts/scaffold.mjs ../mi-proyecto --presupuesto propio     (no compartir ai-budget.yaml)
//   node scripts/scaffold.mjs ../mi-proyecto --sin-panel              (no sumarlo al panel multiproyecto)
//   node scripts/scaffold.mjs ../mi-proyecto --sin-git                (no crear el repo ni el primer commit)
//
// Por defecto el proyecto nuevo comparte el ai-budget.yaml de este kit: los límites de cada
// plan son por cuenta, no por repo, así que el consumo tiene que sumarse en un solo lugar.
// Nunca pisa archivos existentes: si alguno ya existe, no copia nada y lo informa.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { KIT_ROOT, fail, hoy, parseArgs, rel } from './lib/kit.mjs';
import { formatScalar } from './lib/yaml-lite.mjs';
import { registrarProyecto } from './lib/proyectos.mjs';
import { ENTRADAS, incluir } from './lib/entradas-kit.mjs';

const args = parseArgs(process.argv.slice(2));
const destino = args._[0] ? path.resolve(args._[0]) : fail('uso: node scripts/scaffold.mjs <carpeta-destino> [--nombre "..."]');
if (destino === KIT_ROOT || destino.startsWith(KIT_ROOT + path.sep)) fail('el destino tiene que estar fuera del kit');
const nombre = typeof args.nombre === 'string' ? args.nombre : path.basename(destino);
const compartir = args.presupuesto !== 'propio';

// Qué se copia: la lista de archivos del kit (la misma que usa sincronizar.mjs).
const plan = [];
function recorrer(relPath) {
  const src = path.join(KIT_ROOT, relPath);
  if (!fs.existsSync(src)) return;
  if (fs.statSync(src).isDirectory()) {
    for (const f of fs.readdirSync(src)) recorrer(`${relPath}/${f}`);
  } else if (incluir(relPath)) {
    plan.push(relPath);
  }
}
ENTRADAS.forEach(recorrer);

const generados = {
  'config/proyecto.yaml': [
    `nombre: ${formatScalar(nombre)}`,
    'descripcion: null',
    'fase: 1',
    'spec: null',
    `creado: ${hoy()}`,
    '# Repos remotos (url, rol: principal|origen|tesis|otro, visibilidad: privado|publico). Ver scripts/remotos.mjs.',
    'repos: []',
    '',
  ].join('\n'),
  'config/ai-budget.yaml': compartir
    ? [
        '# Este proyecto comparte el presupuesto del kit: los límites son por cuenta, no por repo.',
        '# Las IAs actualizan el consumo en el archivo apuntado (scripts/consumo.mjs ya lo resuelve).',
        `compartido: ${formatScalar(path.relative(path.join(destino, 'config'), path.join(KIT_ROOT, 'config', 'ai-budget.yaml')).split(path.sep).join('/'))}`,
        '',
      ].join('\n')
    : null,
  // El mapa del producto es de cada proyecto: arranca desde la plantilla, no con el mapa del kit (T-034).
  'docs/producto.md': fs.readFileSync(path.join(KIT_ROOT, 'docs', '_plantilla-producto.md'), 'utf8'),
  'tasks/.gitkeep': '',
  'handoffs/.gitkeep': '',
};
if (!compartir) plan.push('config/ai-budget.yaml');

const choques = [...plan, ...Object.keys(generados)].filter((f) => fs.existsSync(path.join(destino, f)));
if (choques.length) fail(`ya existen en el destino (no se copió nada):\n  ${choques.join('\n  ')}`);

for (const f of plan) {
  const dst = path.join(destino, f);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(path.join(KIT_ROOT, f), dst);
}
for (const [f, content] of Object.entries(generados)) {
  if (content === null) continue;
  const dst = path.join(destino, f);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, content, 'utf8');
}
const pkgFile = path.join(destino, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
pkg.name = path.basename(destino).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
pkg.description = nombre;
fs.writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

console.log(`✓ ${plan.length + Object.values(generados).filter((c) => c !== null).length} archivos en ${destino}`);
// Repo git con un primer commit: el despachador trabaja con worktrees y ramas, que sin commits no existen.
// private/ y seguro/ ya están en el .gitignore copiado, y el hook frena datos personales.
if (!fs.existsSync(path.join(destino, '.git')) && !args['sin-git']) {
  const git = (...a) => spawnSync('git', a, { cwd: destino, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  spawnSync(process.execPath, [path.join(destino, 'scripts', 'marcadores.mjs'), 'instalar-hook'], { cwd: destino, encoding: 'utf8' });
  git('add', '-A');
  const c = git('commit', '-q', '-m', `Proyecto creado desde orchestrator-kit: ${nombre}`);
  console.log(c.status === 0 ? '  git: repo creado con el primer commit (hook de privacidad instalado)' : `  ! git: no se pudo hacer el primer commit (${(c.stderr || c.stdout).trim().split('\n')[0]})`);
}
const idPanel = args['sin-panel'] ? null : registrarProyecto(KIT_ROOT, { nombre, destino });
if (idPanel) console.log(`  sumado al panel multiproyecto como "${idPanel}" (config/proyectos.yaml del kit)`);
console.log(compartir ? `  presupuesto compartido con ${rel(destino, path.join(KIT_ROOT, 'config', 'ai-budget.yaml'))}` : '  presupuesto propio (copiado)');
console.log('  siguiente paso: abrí la carpeta con Claude Code y corré /new-project');
