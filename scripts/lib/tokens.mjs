// Lectura local, síncrona y sin dependencias. No guarda conversaciones en la caché.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CACHE_DEFAULT = path.join(os.homedir(), '.orq', 'tokens-cache.json');
const BLOQUE = 64 * 1024;
const vacio = () => ({ entrada: 0, cache_lectura: 0, cache_escritura: 0, salida: 0, total: 0, nuevos: 0 });
const entero = (n) => Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
function uso(entrada, lectura, escritura, salida) {
  const u = { entrada: entero(entrada), cache_lectura: entero(lectura), cache_escritura: entero(escritura), salida: entero(salida) };
  return { ...u, total: u.entrada + u.cache_lectura + u.cache_escritura + u.salida, nuevos: u.entrada + u.cache_escritura + u.salida };
}
function sumar(destino, fuente) {
  for (const k of Object.keys(destino)) destino[k] += fuente[k];
}
function json(linea) {
  try { return JSON.parse(linea); } catch { return null; }
}
const protegida = (p) => /(?:^|[\\/])(?:private|seguro)(?:[\\/]|$)/i.test(p);
function archivos(dir, aceptar, recursivo = true) {
  if (protegida(dir)) return [];
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink() || protegida(p)) return [];
    if (e.isDirectory()) return recursivo ? archivos(p, aceptar) : [];
    return e.isFile() && aceptar(e.name) ? [p] : [];
  });
}
function normalizar(p) {
  const s = String(p).replace(/\\/g, '/').replace(/\/+$/, '');
  return /^[a-z]:\//i.test(s) || s.startsWith('//') ? s.toLowerCase() : s;
}
function proyectoDeCwd(cwd) {
  const s = normalizar(cwd);
  // El worktree conserva el padre del repo: /padre/.orq-worktrees/Repo/T-018.
  return s.replace(/\/\.orq-worktrees\/([^/]+)\/T-\d+(?:\/.*)?$/i, '/$1');
}
const slug = (p) => p.replace(/[:\\/.]/g, '-');
function claudeDelProyecto(nombre, proyecto) {
  const comparar = /^[a-z]:[\\/]/i.test(proyecto) || proyecto.startsWith('//') ? (s) => s.toLowerCase() : (s) => s;
  if (comparar(nombre) === comparar(slug(proyecto))) return true;
  const normal = proyecto.replace(/\\/g, '/');
  const corte = normal.lastIndexOf('/');
  const prefijo = slug(`${normal.slice(0, corte)}/.orq-worktrees/${normal.slice(corte + 1)}/`);
  return comparar(nombre).startsWith(comparar(prefijo)) && /^T-\d+(?:-|$)/i.test(nombre.slice(prefijo.length));
}
function* lineas(file) {
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(BLOQUE);
  let pendiente = Buffer.alloc(0);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null))) {
      const datos = Buffer.concat([pendiente, buf.subarray(0, n)]);
      let inicio = 0;
      for (let i = 0; i < datos.length; i++) {
        if (datos[i] !== 10) continue;
        yield datos.subarray(inicio, i).toString('utf8');
        inicio = i + 1;
      }
      pendiente = datos.subarray(inicio);
    }
    if (pendiente.length) yield pendiente.toString('utf8');
  } finally { fs.closeSync(fd); }
}
function leerClaude(file) {
  const mensajes = new Map();
  let sinId = vacio();
  for (const linea of lineas(file)) {
    const obj = json(linea);
    if (obj?.type !== 'assistant' || !obj.message?.usage) continue;
    const m = obj.message;
    const u = uso(m.usage.input_tokens, m.usage.cache_read_input_tokens, m.usage.cache_creation_input_tokens, m.usage.output_tokens);
    if (m.id) {
      // Un mensaje puede repetirse durante streaming: conservar su medición final.
      mensajes.set(m.id, u);
    } else sumar(sinId, u);
  }
  return { mensajes: [...mensajes], sinId };
}
function segmento(fd, inicio, cantidad) {
  const buf = Buffer.alloc(cantidad);
  const n = fs.readSync(fd, buf, 0, cantidad, inicio);
  return buf.subarray(0, n).toString('utf8');
}
// Busca hacia atrás en bloques: ni readFileSync ni lectura de todo el rollout.
// Descarta líneas incompletas; máximo 16 MiB, como medir-consumo.mjs.
function ultimo(fd, size, buscar) {
  let fin = size;
  const limite = Math.max(0, size - (16 << 20));
  let pendiente = '';
  while (fin > limite) {
    const inicio = Math.max(limite, fin - (1 << 20));
    const partes = (segmento(fd, inicio, fin - inicio) + pendiente).split('\n');
    pendiente = partes.shift();
    for (let i = partes.length - 1; i >= 0; i--) {
      const r = buscar(json(partes[i]));
      if (r) return r;
    }
    fin = inicio;
  }
  return limite === 0 ? buscar(json(pendiente)) : null;
}
function leerCodex(file, size) {
  const fd = fs.openSync(file, 'r');
  try {
    const cabeza = segmento(fd, 0, Math.min(size, BLOQUE));
    const meta = cabeza.split('\n').map(json).find((o) => o?.type === 'session_meta');
    const cwd = meta?.payload?.cwd;
    if (typeof cwd !== 'string' || protegida(cwd)) return { proyecto: null, uso: vacio() };
    const u = ultimo(fd, size, (o) => o?.payload?.info?.total_token_usage ?? o?.payload?.total_token_usage ?? null);
    // Codex incluye los tokens cacheados en input_tokens (y reasoning en output_tokens).
    const lectura = Math.min(entero(u?.cached_input_tokens), entero(u?.input_tokens));
    return { proyecto: proyectoDeCwd(cwd), uso: uso(entero(u?.input_tokens) - lectura, lectura, 0, u?.output_tokens) };
  } finally { fs.closeSync(fd); }
}
function leerCursor(file, size) {
  const fd = fs.openSync(file, 'r');
  try {
    const u = ultimo(fd, size, (o) => o?.usage ?? o?.payload?.usage ?? null);
    return uso(u?.inputTokens, u?.cacheReadTokens, u?.cacheWriteTokens, u?.outputTokens);
  } finally { fs.closeSync(fd); }
}
function cargarCache(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data.version === 1 && data.archivos && typeof data.archivos === 'object') return data;
  } catch { /* Caché ausente o corrupta: reconstruir. */ }
  return { version: 1, archivos: {} };
}

/**
 * claudeDir apunta a projects/ y codexDir a sessions/.
 * cache: ruta JSON (default ~/.orq/tokens-cache.json), objeto compartido en memoria,
 * o false para desactivarla. La caché contiene solamente rutas, ids y contadores.
 */
export function tokensDeProyecto(rutaAbsoluta, {
  claudeDir = path.join(os.homedir(), '.claude', 'projects'),
  codexDir = path.join(os.homedir(), '.codex', 'sessions'),
  cache = CACHE_DEFAULT,
} = {}) {
  if (!path.isAbsolute(rutaAbsoluta) && !path.win32.isAbsolute(rutaAbsoluta)) throw new TypeError('La ruta del proyecto debe ser absoluta');
  if (protegida(rutaAbsoluta)) throw new Error('No se leen private/ ni seguro/');
  const proyecto = rutaAbsoluta.replace(/[\\/]+$/, '');
  const cacheFile = typeof cache === 'string' ? cache : null;
  if (cacheFile && protegida(cacheFile)) throw new Error('La caché no puede estar en private/ ni seguro/');
  const data = cacheFile ? cargarCache(cacheFile) : (cache && typeof cache === 'object' ? cache : {});
  if (data.version !== 1) { data.version = 1; data.archivos = {}; }
  data.archivos ??= {};
  let cambio = false;
  const leer = (file, tipo, parser) => {
    try {
      const st = fs.statSync(file);
      const previo = data.archivos[file];
      if (previo?.tipo === tipo && previo.size === st.size && previo.mtime === st.mtimeMs) return previo.valor;
      const valor = parser(file, st.size);
      data.archivos[file] = { tipo, size: st.size, mtime: st.mtimeMs, valor };
      cambio = true;
      return valor;
    } catch { return null; } // Puede desaparecer mientras el despachador trabaja.
  };
  const por_ia = { 'claude-code': vacio(), codex: vacio(), cursor: vacio() };
  const mensajes = new Map();
  let dirs = [];
  if (!protegida(claudeDir)) {
    try { dirs = fs.readdirSync(claudeDir, { withFileTypes: true }); } catch { /* Fuente ausente. */ }
  }
  for (const dir of dirs) {
    if (!dir.isDirectory() || !claudeDelProyecto(dir.name, proyecto)) continue;
    for (const file of archivos(path.join(claudeDir, dir.name), (n) => n.endsWith('.jsonl'))) {
      const r = leer(file, 'claude', leerClaude);
      if (!r) continue;
      sumar(por_ia['claude-code'], r.sinId);
      for (const [id, u] of r.mensajes) {
        const anterior = mensajes.get(id);
        if (!anterior || u.total >= anterior.total) mensajes.set(id, u);
      }
    }
  }
  for (const u of mensajes.values()) sumar(por_ia['claude-code'], u);
  for (const file of archivos(codexDir, (n) => n.endsWith('.jsonl'))) {
    const r = leer(file, 'codex', leerCodex);
    if (r?.proyecto === normalizar(proyecto)) sumar(por_ia.codex, r.uso);
  }
  for (const file of archivos(path.join(proyecto, 'logs'), (n) => n.endsWith('-cursor.log'), false)) {
    const r = leer(file, 'cursor', leerCursor);
    if (r) sumar(por_ia.cursor, r);
  }
  if (cacheFile && cambio) {
    // Fallar al persistir no impide mostrar el consumo (p. ej. directorio sin permisos).
    const temporal = `${cacheFile}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(temporal, JSON.stringify(data));
      fs.renameSync(temporal, cacheFile);
    } catch { /* La siguiente corrida puede reconstruir la caché. */ }
  }
  return {
    total: Object.values(por_ia).reduce((n, u) => n + u.total, 0),
    nuevos: Object.values(por_ia).reduce((n, u) => n + u.nuevos, 0),
    por_ia,
  };
}
