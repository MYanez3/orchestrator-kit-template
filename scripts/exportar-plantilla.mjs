// Arma la plantilla pública del kit: una copia limpia, sin tus datos ni tu historial, lista para subir a un repo
// aparte. El kit NO se toca: solo se lee de acá y se escribe en la carpeta destino.
//
//   node scripts/exportar-plantilla.mjs                 escribe en `destino` de config/plantilla.yaml
//   node scripts/exportar-plantilla.mjs --a <carpeta>   en otra carpeta
//   node scripts/exportar-plantilla.mjs --revisar <carpeta>   solo revisa que no queden identificadores
//
// Qué viaja: los archivos del kit (scripts/lib/entradas-kit.mjs) más `extra`. Qué no: tareas, handoffs, specs y
// reportes propios, logs, historial de consumo, docs/investigacion, private/ (salvo su README) y config/plantilla.yaml.
// Se regeneran en limpio: config/ai-budget.yaml (sin planes ni consumo), config/proyecto.yaml y config/proyectos.yaml.
// Al final, la copia pasa por `reemplazos`, por `prohibidos` y por `marcadores.mjs verificar --estricto`.
// Si el destino ya existe, se reemplaza todo menos su .git (para actualizar el repo de la plantilla).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KIT_ROOT, fail, hoy, parseArgs } from './lib/kit.mjs';
import { parseYaml } from './lib/yaml-lite.mjs';
import { ENTRADAS, incluir } from './lib/entradas-kit.mjs';

const esBinario = (buf) => buf.subarray(0, 8000).includes(0);

export function reemplazar(texto, reglas = []) {
  return reglas.reduce((t, r) => t.split(r.de).join(r.a), texto);
}

// Presupuesto sin datos de la cuenta: misma estructura (herramientas y ventanas), planes y consumo en blanco.
export function limpiarPresupuesto(texto) {
  const campo = (linea, valor) => linea.replace(/^(\s*-?\s*[a-z_]+:).*$/, `$1 ${valor}`);
  const out = [];
  for (const linea of texto.split(/\r?\n/)) {
    if (/^\s*restablecimientos_gratis:/.test(linea)) continue;
    if (/^#.*(verificados|confirmados por el humano|docs\/investigacion)/.test(linea)) continue;
    if (/^\s*(plan|precio_mes|confirmado|notas|proximo_reinicio|actualizado):/.test(linea)) out.push(campo(linea, 'null'));
    else if (/^\s*limites_confirmados:/.test(linea)) out.push(campo(linea, 'false'));
    else if (/^\s*consumo_pct:/.test(linea)) out.push(campo(linea, '0'));
    else if (/^\s*fuente:/.test(linea)) out.push(campo(linea, 'estimado'));
    else out.push(linea);
  }
  return `# Completá tus planes con: npm run instalar (o a mano, con los valores del panel de cada servicio).\n${out.join('\n')}`;
}

function leerConfig(root) {
  const f = path.join(root, 'config', 'plantilla.yaml');
  const c = fs.existsSync(f) ? parseYaml(fs.readFileSync(f, 'utf8')) : {};
  return {
    destino: c.destino ?? '../orchestrator-kit-template',
    extra: c.extra ?? ['README.md', '.gitattributes', 'package-lock.json'],
    reemplazos: (c.reemplazos ?? []).map((r) => ({ de: String(r.de), a: String(r.a) })),
    prohibidos: (c.prohibidos ?? []).map((p) => new RegExp(p, 'i')),
  };
}

function listar(root, rel, out) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) return;
  if (fs.statSync(abs).isDirectory()) {
    for (const f of fs.readdirSync(abs)) listar(root, `${rel}/${f}`, out);
  } else if (incluir(rel)) {
    out.push(rel);
  }
}

function archivosDe(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) archivosDe(abs, base, out);
    else out.push(path.relative(base, abs).split(path.sep).join('/'));
  }
  return out;
}

// Identificadores prohibidos que quedaron en la copia: [{ archivo, linea, patron }].
export function revisar(destino, prohibidos) {
  const hallados = [];
  for (const rel of archivosDe(destino)) {
    const buf = fs.readFileSync(path.join(destino, rel));
    if (esBinario(buf)) continue;
    buf.toString('utf8').split(/\r?\n/).forEach((l, i) => {
      for (const p of prohibidos) if (p.test(l) || p.test(rel)) hallados.push({ archivo: rel, linea: i + 1, patron: p.source });
    });
  }
  return hallados;
}

export function exportar(root, destino, config) {
  if (path.resolve(destino) === path.resolve(root)) fail('el destino no puede ser el kit');
  // Limpiar el destino, salvo su .git (así se actualiza el repo de la plantilla con un commit normal).
  if (fs.existsSync(destino)) {
    for (const e of fs.readdirSync(destino)) if (e !== '.git') fs.rmSync(path.join(destino, e), { recursive: true, force: true });
  }
  const plan = [];
  for (const e of [...ENTRADAS, ...config.extra]) listar(root, e, plan);
  const generados = {
    'config/ai-budget.yaml': limpiarPresupuesto(fs.readFileSync(path.join(root, 'config', 'ai-budget.yaml'), 'utf8')),
    'config/proyecto.yaml': [
      '# Datos del proyecto que muestra el módulo Orquestación. /new-project lo completa.',
      'nombre: orchestrator-kit',
      'descripcion: Template reutilizable para orquestar Claude Code, Cursor y Codex desde archivos.',
      'fase: 1',
      'spec: null',
      `creado: ${hoy()}`,
      '# Repos remotos (url, rol: principal|origen|tesis|otro, visibilidad: privado|publico). Ver scripts/remotos.mjs.',
      'repos: []',
      '',
    ].join('\n'),
    'config/proyectos.yaml': '# Proyectos que alimentan el panel multiproyecto. Las rutas son relativas al kit; no se publican.\nproyectos:\n  - id: kit\n    nombre: Orchestrator Kit\n    ruta: .\n',
    'tasks/.gitkeep': '',
    'handoffs/.gitkeep': '',
  };
  for (const rel of [...new Set(plan)]) {
    if (rel in generados) continue;
    const dst = path.join(destino, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const buf = fs.readFileSync(path.join(root, rel));
    if (esBinario(buf)) fs.writeFileSync(dst, buf);
    else fs.writeFileSync(dst, reemplazar(buf.toString('utf8'), config.reemplazos));
  }
  for (const [rel, texto] of Object.entries(generados)) {
    fs.mkdirSync(path.dirname(path.join(destino, rel)), { recursive: true });
    fs.writeFileSync(path.join(destino, rel), reemplazar(texto, config.reemplazos));
  }
  return plan.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const config = leerConfig(KIT_ROOT);
  if (args.revisar) {
    const destino = path.resolve(String(args.revisar === true ? config.destino : args.revisar));
    const h = revisar(destino, config.prohibidos);
    for (const x of h) console.log(`✗ ${x.archivo}:${x.linea} contiene /${x.patron}/`);
    if (h.length) process.exit(1);
    console.log(`✓ sin identificadores prohibidos en ${destino}`);
    process.exit(0);
  }
  const destino = path.resolve(KIT_ROOT, String(typeof args.a === 'string' ? args.a : config.destino));
  const n = exportar(KIT_ROOT, destino, config);
  console.log(`✓ ${n} archivos en ${destino}`);
  const h = revisar(destino, config.prohibidos);
  for (const x of h) console.log(`✗ ${x.archivo}:${x.linea} contiene /${x.patron}/`);
  if (h.length) fail(`quedaron ${h.length} identificadores: sumá un reemplazo en config/plantilla.yaml`);
  if (!args['sin-verificar']) {
    const v = spawnSync(process.execPath, [path.join(KIT_ROOT, 'scripts', 'marcadores.mjs'), 'verificar', '--estricto', '--root', destino], { encoding: 'utf8' });
    process.stdout.write(v.stdout);
    if (v.status !== 0) fail('verificar encontró datos personales en la copia');
  }
  console.log('✓ plantilla lista. El kit no se tocó.');
}
