#!/usr/bin/env node
// Arma dist/ con el panel de Orquestación listo para Cloudflare Pages (estático).
// Copia modules/orquestacion/, genera orchestration-state.json con build-state,
// y embebe el grafo interactivo de Graphify (modo solo código).
//
//   node scripts/build-web.mjs
//   node scripts/build-web.mjs --sin-grafo   solo a mano: publica sin grafo
//   npm run build:web
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildState } from './build-state.mjs';
import { KIT_ROOT, parseArgs, rel, writeAtomic } from './lib/kit.mjs';

const SCRIPT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODULE_DIR = path.join(SCRIPT_ROOT, 'modules', 'orquestacion');
const DEFAULT_DIST = path.join(SCRIPT_ROOT, 'dist');

const PROHIBIDOS = new Set(['private', 'seguro', 'graphify-out']);
export const ABS_WINDOWS = /[A-Za-z]:\\/;
// La barra inicial no puede venir pegada a un nombre: "web/app/(app)/home/page.tsx" es una ruta
// relativa (una página de Next.js), no /home/<usuario>. "file:///home/…" sí cuenta (la precede "/").
export const ABS_UNIX = /(?<![\w.)\]~-])\/(?:Users|home|tmp|var)\/[^\s"'<>]+/;

/**
 * Texto publicable: sin private/seguro. Con rutasAbsolutas también prohíbe cualquier ruta absoluta
 * (JSON global); sin eso solo graphify-out con ruta absoluta (dist/ estático).
 */
export function auditarTextoPublicable(text, context = 'contenido', { rutasAbsolutas = false } = {}) {
  const problemas = [];
  if (/[/\\]private[/\\]/.test(text) || /[/\\]seguro[/\\]/.test(text)) {
    problemas.push(`referencia a private/ o seguro/ en ${context}`);
  }
  if (rutasAbsolutas) {
    if (ABS_WINDOWS.test(text)) problemas.push(`ruta absoluta Windows en ${context}`);
    if (ABS_UNIX.test(text)) problemas.push(`ruta absoluta Unix en ${context}`);
  } else if (/graphify-out/.test(text) && (ABS_WINDOWS.test(text) || ABS_UNIX.test(text))) {
    problemas.push(`graphify-out con ruta absoluta en ${context}`);
  }
  return problemas;
}

const GRAPHIFY_BINS = [['graphify'], ['python', '-m', 'graphify'], ['python3', '-m', 'graphify']];

const SPAWN = { encoding: 'utf8', shell: process.platform === 'win32' };

/** Prueba graphify, python -m graphify y python3 -m graphify; devuelve el prefijo que respondió. */
export function resolverGraphify(root) {
  for (const prefix of GRAPHIFY_BINS) {
    const r = spawnSync(prefix[0], [...prefix.slice(1), '--version'], { cwd: root, ...SPAWN });
    if (!r.error && r.status === 0) return prefix;
  }
  return null;
}

/** Corre extract --code-only y cluster-only --no-label en la raíz del kit. */
export function generarGrafoEnRepo(root) {
  const bin = resolverGraphify(root);
  if (!bin) {
    throw new Error(
      'no se pudo ejecutar Graphify (probé graphify, python -m graphify y python3 -m graphify). ' +
        'En el build de Cloudflare: pip install graphifyy antes de npm run build:web. ' +
        'En local: uv tool install graphifyy (ver docs/graphify.md).',
    );
  }
  const run = (subargs) => {
    const cmd = bin[0];
    const args = [...bin.slice(1), ...subargs];
    const r = spawnSync(cmd, args, { cwd: root, ...SPAWN });
    if (r.error || r.status !== 0) {
      const detalle = (r.stderr || r.stdout || r.error?.message || '').trim() || 'sin salida';
      throw new Error(`Graphify falló (${[cmd, ...args].join(' ')}):\n${detalle}`);
    }
  };
  run(['extract', '.', '--code-only']);
  run(['cluster-only', '.', '--no-label']);
  const html = path.join(root, 'graphify-out', 'graph.html');
  if (!fs.existsSync(html)) {
    throw new Error('Graphify terminó pero falta graphify-out/graph.html');
  }
}

// graph.html de Graphify es una fila fija (grafo + panel lateral de 280 px): en un celular el dibujo
// queda en una tira. En pantallas chicas: grafo arriba a todo el ancho y el panel debajo.
const ESTILO_MOBILE = `<style id="orq-mobile">
@media (max-width: 700px) {
  body { flex-direction: column; }
  #graph { flex: 1 1 auto; min-height: 0; }
  #sidebar { width: auto; height: 38vh; border-left: 0; border-top: 1px solid #2a2a4e; }
  #info-panel { min-height: 0; }
}
</style>`;

export function conEstiloMobile(html) {
  if (html.includes('id="orq-mobile"')) return html;
  return html.includes('</head>') ? html.replace('</head>', `${ESTILO_MOBILE}\n</head>`) : `${ESTILO_MOBILE}\n${html}`;
}

/** Recorre dist/ y falla si hay carpetas prohibidas o rutas absolutas a graphify-out. */
export function auditarDist(distDir) {
  const problemas = [];
  if (!fs.existsSync(distDir)) {
    problemas.push('no existe dist/');
    return problemas;
  }

  const archivos = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) {
        if (PROHIBIDOS.has(name)) problemas.push(`carpeta prohibida: ${rel(distDir, full)}`);
        walk(full);
      } else archivos.push(full);
    }
  };
  walk(distDir);

  for (const file of archivos) {
    const partes = rel(distDir, file).split(path.sep);
    for (const p of partes) {
      if (PROHIBIDOS.has(p)) problemas.push(`ruta prohibida en árbol: ${rel(distDir, file)}`);
    }
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    problemas.push(...auditarTextoPublicable(text, rel(distDir, file)));
  }
  return problemas;
}

function htmlParaDist(origen) {
  let html = fs.readFileSync(origen, 'utf8');
  html = html.replace('src="../../orchestration-state.json"', 'src="./orchestration-state.json"');
  return html;
}

function copiarGrafoADist(root, outDir, state) {
  const grafoDir = path.join(outDir, 'grafo');
  fs.mkdirSync(grafoDir, { recursive: true });
  fs.writeFileSync(path.join(grafoDir, 'graph.html'), conEstiloMobile(fs.readFileSync(path.join(root, 'graphify-out', 'graph.html'), 'utf8')));
  if (state.codigo) state.codigo.html = 'grafo/graph.html';
}

/** @returns {{ outDir: string, state: object }} */
export function buildWeb({
  root = KIT_ROOT,
  outDir = DEFAULT_DIST,
  quiet = false,
  sinGrafo = false,
  generarGrafo = generarGrafoEnRepo,
} = {}) {
  const js = path.join(MODULE_DIR, 'orquestacion.js');
  const html = path.join(MODULE_DIR, 'index.html');
  if (!fs.existsSync(js) || !fs.existsSync(html)) {
    throw new Error(`falta el módulo en ${MODULE_DIR}`);
  }

  if (!sinGrafo) generarGrafo(root);

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  fs.copyFileSync(js, path.join(outDir, 'orquestacion.js'));
  const panelUtils = path.join(MODULE_DIR, 'panel-utils.mjs');
  if (fs.existsSync(panelUtils)) fs.copyFileSync(panelUtils, path.join(outDir, 'panel-utils.mjs'));
  fs.writeFileSync(path.join(outDir, 'index.html'), htmlParaDist(html));

  const state = buildState(root);
  if (!sinGrafo) copiarGrafoADist(root, outDir, state);

  writeAtomic(path.join(outDir, 'orchestration-state.json'), `${JSON.stringify(state, null, 2)}\n`);

  const problemas = auditarDist(outDir);
  if (problemas.length) {
    throw new Error(`dist/ no pasó auditoría:\n${problemas.map((p) => `  - ${p}`).join('\n')}`);
  }

  if (!quiet) {
    const { total, avance_pct } = state.resumen;
    const extra = sinGrafo ? '' : ', grafo/graph.html';
    console.log(
      `✓ ${rel(SCRIPT_ROOT, outDir) || 'dist'}/: index.html, orquestacion.js, orchestration-state.json${extra} · ${total} tareas · avance ${avance_pct}%`,
    );
  }
  return { outDir, state };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cli = parseArgs(process.argv.slice(2));
  try {
    buildWeb({ sinGrafo: Boolean(cli['sin-grafo']) });
  } catch (e) {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  }
}
