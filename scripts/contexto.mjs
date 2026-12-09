#!/usr/bin/env node
// Hooks de Claude Code para no perder el hilo cuando se compacta el contexto. No gasta tokens: es Node local.
//
//   node scripts/contexto.mjs guardar   PreCompact: guarda los últimos pedidos textuales del humano
//                                       en logs/contexto/<sesión>.json (logs/ no va a git)
//   node scripts/contexto.mjs inyectar  SessionStart (compact): imprime un estado corto del repo y esos
//                                       pedidos; Claude Code lo suma al contexto después de compactar
//
// Los dos leen el JSON del hook por stdin. Siempre salen con 0: en PreCompact, salir con 2 frena la compactación.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KIT_ROOT, ahora, dueñoDe, listMarkdown, readText, splitFrontmatter } from './lib/kit.mjs';

const MAX_PEDIDOS = 3;
const MAX_CHARS_PEDIDO = 600;
const MAX_SALIDA = 9000; // Claude Code corta en 10.000; incluye margen para el salto de línea del CLI
const MAX_ESTADO = 4000;
const MIN_MAPA = 1000; // el mapa nunca baja de esto (el tope final de MAX_SALIDA manda igual)
const COLA_TRANSCRIPT = 4 * 1024 * 1024; // el transcript puede pesar cientos de MB: se lee solo el final
const GUARDADOS = 5; // snapshots que se conservan en logs/contexto/
const ABIERTAS = ['en-curso', 'bloqueada', 'esperando-humano', 'pendiente'];

const carpeta = (root) => path.join(root, 'logs', 'contexto');
const nombreSeguro = (id) => String(id ?? 'sin-sesion').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) || 'sin-sesion';
const recortar = (texto, max) => texto.length > max ? `${texto.slice(0, max - 1)}…` : texto;

function leerCola(file, bytes = COLA_TRANSCRIPT) {
  const { size } = fs.statSync(file);
  const desde = Math.max(0, size - bytes);
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(size - desde);
    fs.readSync(fd, buf, 0, buf.length, desde);
    const t = buf.toString('utf8');
    return desde ? t.slice(t.indexOf('\n') + 1) : t; // la primera línea puede quedar cortada
  } finally {
    fs.closeSync(fd);
  }
}

// Mensajes que escribió el humano (no resultados de herramientas, ni avisos del sistema, ni resúmenes).
export function pedidosDelHumano(transcript, max = MAX_PEDIDOS) {
  const pedidos = [];
  for (const linea of transcript.split('\n')) {
    let o;
    try {
      o = JSON.parse(linea);
    } catch {
      continue;
    }
    if (o?.type !== 'user' || o.isMeta || o.isCompactSummary) continue;
    const c = o.message?.content;
    let texto;
    if (typeof c === 'string') texto = c;
    else if (Array.isArray(c) && !c.some((p) => p?.type === 'tool_result')) texto = c.filter((p) => p?.type === 'text').map((p) => p.text).join('\n');
    if (!texto) continue;
    texto = texto.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
    if (!texto || texto.startsWith('<')) continue; // comandos, notificaciones de tareas, etc.
    if (/^\[Request interrupted/.test(texto)) continue; // marca de Claude Code al cortar una respuesta
    texto = texto.replace(/\s+/g, ' ');
    pedidos.push(texto.length > MAX_CHARS_PEDIDO ? `${texto.slice(0, MAX_CHARS_PEDIDO)}…` : texto);
  }
  // Las confirmaciones ("Dale", "Sí, subilo") no dicen qué se estaba pidiendo (T-026). Si solo hay eso, queda la última.
  const conContenido = pedidos.filter((p) => !esConfirmacion(p));
  return conContenido.length ? conContenido.slice(-max) : pedidos.slice(-1);
}

// Corta y arranca con una palabra de aprobación. "¿Qué bugs te reportaron?" es corta pero tiene contenido.
const CONFIRMA = /^[¡¿"'\s]*(dale|s[ií]|ok(ay)?|perfecto|listo|bueno|buen[ií]simo|joya|genial|b[aá]rbaro|de una|sub[ií]lo|segu[ií]|siga|hacelo|gracias|exacto|tal cual)(?=$|[\s,.!?;:])/i;
export const esConfirmacion = (texto) => texto.length < 60 && CONFIRMA.test(texto);

export function guardar(entrada, root = KIT_ROOT) {
  let pedidos = [];
  if (entrada.transcript_path && fs.existsSync(entrada.transcript_path)) pedidos = pedidosDelHumano(leerCola(entrada.transcript_path));
  const dir = carpeta(root);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${nombreSeguro(entrada.session_id)}.json`);
  const snap = { fecha: ahora(), trigger: entrada.trigger ?? null, instrucciones: entrada.custom_instructions ?? null, pedidos };
  fs.writeFileSync(file, `${JSON.stringify(snap, null, 2)}\n`, 'utf8');
  // Sin residuos: solo los últimos GUARDADOS.
  const viejos = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
    .slice(GUARDADOS);
  for (const { f } of viejos) fs.rmSync(path.join(dir, f), { force: true });
  return file;
}

function git(root, ...args) {
  try {
    // trimEnd: en `status --porcelain` el espacio inicial es parte del formato (" M archivo").
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trimEnd();
  } catch {
    return null;
  }
}

function frontmatters(dir) {
  return listMarkdown(dir)
    .map((f) => splitFrontmatter(readText(f)).data)
    .filter(Boolean);
}

export function estadoCorto(root = KIT_ROOT) {
  const lineas = [];
  const rama = git(root, 'branch', '--show-current');
  if (rama !== null) {
    const cambios = (git(root, 'status', '--porcelain') ?? '').split('\n').filter(Boolean).map((l) => l.slice(3));
    const lista = cambios.length ? `: ${cambios.slice(0, 8).join(', ')}${cambios.length > 8 ? ', …' : ''}` : '';
    lineas.push(`Rama ${rama || '(sin rama)'} · ${cambios.length} archivo(s) sin commitear${lista}`);
    const commits = git(root, 'log', '--oneline', '-3', '--format=%h %s');
    if (commits) lineas.push('Últimos commits:', ...commits.split('\n').map((c) => `  ${c.length > 140 ? `${c.slice(0, 140)}…` : c}`));
  }
  const tareas = frontmatters(path.join(root, 'tasks'))
    .filter((t) => ABIERTAS.includes(t.estado))
    .sort((a, b) => ABIERTAS.indexOf(a.estado) - ABIERTAS.indexOf(b.estado));
  if (tareas.length) {
    lineas.push('Tareas abiertas:');
    for (const t of tareas.slice(0, 8)) lineas.push(`  ${t.id} ${t.estado} (${dueñoDe(t) ?? '?'}): ${t.titulo ?? ''}`);
    if (tareas.length > 8) lineas.push(`  … y ${tareas.length - 8} más`);
  } else lineas.push('Tareas abiertas: ninguna');
  const handoffs = frontmatters(path.join(root, 'handoffs')).filter((h) => h.estado === 'abierto');
  if (handoffs.length) lineas.push(`Handoffs abiertos: ${handoffs.map((h) => `${h.id} (${h.de ?? '?'} → ${h.para ?? '?'})`).join(', ')}`);
  const reportes = frontmatters(path.join(root, 'reportes-kit')).filter((r) => r.estado === 'abierto');
  if (reportes.length) lineas.push(`Reportes del kit abiertos: ${reportes.map((r) => r.id).join(', ')}`);
  return lineas;
}

export function inyectar(entrada, root = KIT_ROOT) {
  const lineas = [`[orchestrator-kit] Estado después de compactar (${ahora()}), armado por scripts/contexto.mjs:`, ...estadoCorto(root)];
  const file = path.join(carpeta(root), `${nombreSeguro(entrada.session_id)}.json`);
  if (fs.existsSync(file)) {
    try {
      const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (snap.pedidos?.length) {
        lineas.push(`Últimos pedidos del humano, textuales (guardados al compactar, ${snap.fecha}):`);
        snap.pedidos.forEach((p, i) => lineas.push(`  ${i + 1}. «${p}»`));
      }
    } catch {
      /* snapshot roto: sigue sin pedidos */
    }
  }
  // El estado topea en MAX_ESTADO para que uno grande no deje afuera el mapa; el mapa usa el resto de MAX_SALIDA.
  const bloques = [recortar(lineas.join('\n'), MAX_ESTADO)];
  const cierre = 'Retomá desde los archivos (tasks/, handoffs/, AGENTS.md) y no repreguntes lo que ya está escrito.';
  const mapa = path.join(root, 'docs', 'producto.md');
  if (fs.existsSync(mapa)) {
    const contenido = fs.readFileSync(mapa, 'utf8').trim();
    if (contenido) {
      const encabezado = 'Mapa del producto (docs/producto.md):';
      const usado = [...bloques, encabezado, cierre].join('\n').length + 1; // +1: salto antes del mapa
      bloques.push(encabezado, recortar(contenido, Math.max(MIN_MAPA, MAX_SALIDA - usado)));
    }
  }
  bloques.push(cierre);
  return recortar(bloques.join('\n'), MAX_SALIDA);
}

function leerEntrada() {
  try {
    if (process.stdin.isTTY) return {};
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
}

const esMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (esMain) {
  const modo = process.argv[2];
  try {
    const entrada = leerEntrada();
    if (modo === 'guardar') guardar(entrada);
    else if (modo === 'inyectar') process.stdout.write(`${inyectar(entrada)}\n`);
    else console.error('uso: node scripts/contexto.mjs guardar|inyectar  (lee el JSON del hook por stdin)');
  } catch (e) {
    console.error(`contexto.mjs: ${e.message}`); // nunca frena la compactación ni el arranque
  }
  process.exitCode = 0;
}
