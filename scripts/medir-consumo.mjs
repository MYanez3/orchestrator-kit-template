#!/usr/bin/env node
// Lee consumo real de Codex (~/.codex/sessions) y Claude (~/.orq/consumo-claude.json) y lo carga en ai-budget.yaml.
//
//   node scripts/medir-consumo.mjs
//   node scripts/medir-consumo.mjs --watch
//   node scripts/medir-consumo.mjs --codex-sessions /tmp/fixtures/codex --claude-archivo /tmp/claude.json --root /tmp/kit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildState } from './build-state.mjs';
import { ARCHIVO as CLAUDE_DEFAULT } from './statusline-consumo.mjs';
import { applyConsumoUpdate } from './lib/consumo-update.mjs';
import { KIT_ROOT, ahora, parseArgs, readYamlFile, paths, writeAtomic } from './lib/kit.mjs';

const CODEX_DEFAULT = path.join(os.homedir(), '.codex', 'sessions');

export function epochToReinicio(epoch) {
  if (epoch == null || epoch === '') return undefined;
  const n = Number(epoch);
  if (!Number.isFinite(n)) return undefined;
  return ahora(new Date(n * 1000));
}

export function findLatestJsonl(dir) {
  if (!dir || !fs.existsSync(dir)) return null;
  let best = null;
  let bestMtime = 0;
  const visit = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) visit(p);
      else if (ent.name.endsWith('.jsonl')) {
        const m = fs.statSync(p).mtimeMs;
        if (m >= bestMtime) {
          bestMtime = m;
          best = p;
        }
      }
    }
  };
  visit(dir);
  return best;
}

function buscarRateLimits(obj, profundidad = 0) {
  if (!obj || typeof obj !== 'object' || profundidad > 4) return null;
  if (obj.rate_limits && typeof obj.rate_limits === 'object' && (obj.rate_limits.primary || obj.rate_limits.secondary)) return obj.rate_limits;
  for (const v of Object.values(obj)) {
    const r = buscarRateLimits(v, profundidad + 1);
    if (r) return r;
  }
  return null;
}

export function parseCodexRateLimits(jsonlFile) {
  return parseCodexUltimo(jsonlFile)?.rate_limits ?? null;
}

// Último rate_limits del archivo con la fecha de esa línea ("timestamp"). Sin fecha, usa la del archivo.
export function parseCodexUltimo(jsonlFile) {
  if (!jsonlFile || !fs.existsSync(jsonlFile)) return null;
  // Hay sesiones de cientos de MB: se lee solo el final, que es donde está el dato más nuevo.
  for (const bytes of [1 << 20, 16 << 20]) {
    const r = ultimoRateLimit(colaDeArchivo(jsonlFile, bytes), jsonlFile);
    if (r || fs.statSync(jsonlFile).size <= bytes) return r;
  }
  return null;
}

function colaDeArchivo(file, bytes) {
  const size = fs.statSync(file).size;
  const n = Math.min(size, bytes);
  const buf = Buffer.alloc(n);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, buf, 0, n, size - n);
  } finally {
    fs.closeSync(fd);
  }
  return buf.toString('utf8');
}

function ultimoRateLimit(texto, jsonlFile) {
  const lines = texto.split('\n'); // la primera puede venir cortada: JSON.parse falla y se ignora
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line.includes('"rate_limits"')) continue;
    try {
      // En los logs reales viene anidado: {"type":"event_msg","payload":{"type":"token_count","rate_limits":{…}}}
      const obj = JSON.parse(line);
      const encontrado = buscarRateLimits(obj);
      if (encontrado) {
        const ts = Date.parse(obj.timestamp ?? '');
        return { rate_limits: encontrado, fecha: Number.isFinite(ts) ? ts : fs.statSync(jsonlFile).mtimeMs };
      }
    } catch {
      // línea corrupta: seguir hacia atrás
    }
  }
  return null;
}

export function codexMasReciente(dir, cuantos = 10) {
  if (!dir || !fs.existsSync(dir)) return null;
  const archivos = [];
  const visit = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) visit(p);
      else if (ent.name.endsWith('.jsonl')) archivos.push({ p, t: fs.statSync(p).mtimeMs });
    }
  };
  visit(dir);
  return archivos
    .sort((a, b) => b.t - a.t)
    .slice(0, cuantos)
    .map(({ p }) => parseCodexUltimo(p))
    .filter(Boolean)
    .sort((a, b) => b.fecha - a.fecha)[0] ?? null;
}

// Si el reinicio de la ventana ya pasó, el dato es de la ventana anterior: no sirve.
const vigente = (resetsAt) => resetsAt == null || !Number.isFinite(Number(resetsAt)) || Number(resetsAt) * 1000 > Date.now();

export function mapCodexVentanas(rateLimits) {
  if (!rateLimits) return null;
  const out = [];
  const primary = rateLimits.primary;
  const secondary = rateLimits.secondary;
  if (primary?.used_percent != null && vigente(primary.resets_at)) {
    out.push({
      ventana: 'sesion_5h',
      pct: primary.used_percent,
      reinicio: epochToReinicio(primary.resets_at),
    });
  }
  if (secondary?.used_percent != null && vigente(secondary.resets_at)) {
    out.push({
      ventana: 'semanal',
      pct: secondary.used_percent,
      reinicio: epochToReinicio(secondary.resets_at),
    });
  }
  return out.length ? out : null;
}

export function parseClaudeArchivo(archivo) {
  if (!archivo || !fs.existsSync(archivo)) return null;
  try {
    return JSON.parse(fs.readFileSync(archivo, 'utf8'));
  } catch {
    return null;
  }
}

// Las corridas de Claude del despachador (claude -p --output-format stream-json) emiten
// {"type":"rate_limit_event","rate_limit_info":{"unifiedWindows":{"five_hour":{"utilization":0.51,"resetsAt":…},"seven_day":{…}}}}.
// Devuelve el último, con el mismo formato que ~/.orq/consumo-claude.json (fecha = mtime del log).
export function parseClaudeLogs(logsDir) {
  if (!logsDir || !fs.existsSync(logsDir)) return null;
  const logs = fs
    .readdirSync(logsDir)
    .filter((n) => n.endsWith('-claude-code.log'))
    .map((n) => ({ f: path.join(logsDir, n), t: fs.statSync(path.join(logsDir, n)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const { f, t } of logs) {
    const lineas = fs.readFileSync(f, 'utf8').split('\n');
    for (let i = lineas.length - 1; i >= 0; i--) {
      if (!lineas[i].includes('"rate_limit_event"')) continue;
      try {
        const w = JSON.parse(lineas[i]).rate_limit_info?.unifiedWindows;
        if (!w) continue;
        const conv = (x) => (x?.utilization == null ? null : { used_percentage: Math.round(Number(x.utilization) * 1000) / 10, resets_at: x.resetsAt ?? null });
        return { fecha: new Date(t).toISOString(), five_hour: conv(w.five_hour), seven_day: conv(w.seven_day) };
      } catch {
        // línea rota: seguir
      }
    }
  }
  return null;
}

// La fuente más reciente gana (barra de estado de una sesión en terminal o log del despachador).
export function claudeMasReciente(...fuentes) {
  return fuentes.filter(Boolean).sort((a, b) => String(b.fecha ?? '').localeCompare(String(a.fecha ?? '')))[0] ?? null;
}

export function mapClaudeVentanas(data) {
  if (!data) return null;
  const out = [];
  const cinco = data.five_hour;
  const semana = data.seven_day;
  if (cinco?.used_percentage != null && vigente(cinco.resets_at)) {
    out.push({
      ventana: 'sesion_5h',
      pct: cinco.used_percentage,
      reinicio: epochToReinicio(cinco.resets_at),
    });
  }
  if (semana?.used_percentage != null && vigente(semana.resets_at)) {
    out.push({
      ventana: 'semanal',
      pct: semana.used_percentage,
      reinicio: epochToReinicio(semana.resets_at),
    });
  }
  return out.length ? out : null;
}

export function leerMedirCadaS(root) {
  const file = path.join(paths(root).config, 'despacho.yaml');
  if (!fs.existsSync(file)) return 180;
  const data = readYamlFile(file);
  const n = Number(data?.medir_cada_s);
  return Number.isFinite(n) && n > 0 ? n : 180;
}

export function medirUnaVez({
  root = KIT_ROOT,
  codexSessions = CODEX_DEFAULT,
  claudeArchivo = CLAUDE_DEFAULT,
  claudeLogs = null, // por defecto <root>/logs
  log = console.log,
} = {}) {
  const resultados = [];

  const codex = codexMasReciente(codexSessions);
  const codexEn = codex?.fecha ?? null;
  const codexVentanas = mapCodexVentanas(codex?.rate_limits);
  if (codexVentanas) {
    for (const { ventana, pct, reinicio } of codexVentanas) {
      const r = applyConsumoUpdate(root, {
        herramienta: 'codex',
        ventana,
        valorAbsoluto: pct,
        fuente: 'medido',
        reinicio,
        medidoEn: codexEn,
        historial: 'if-changed',
        rebuildState: false,
        strict: false,
      });
      if (r.ok && !r.skipped) {
        log(`✓ codex · ${ventana}: ${r.actual}% → ${r.nuevo}% (medido)`);
        resultados.push(r);
      }
    }
  }

  const claude = claudeMasReciente(parseClaudeArchivo(claudeArchivo), parseClaudeLogs(claudeLogs ?? path.join(root, 'logs')));
  const claudeEn = claude?.fecha ? Date.parse(claude.fecha) : null;
  const claudeVentanas = mapClaudeVentanas(claude);
  if (claudeVentanas) {
    for (const { ventana, pct, reinicio } of claudeVentanas) {
      const r = applyConsumoUpdate(root, {
        herramienta: 'claude-code',
        ventana,
        valorAbsoluto: pct,
        fuente: 'medido',
        reinicio,
        medidoEn: Number.isFinite(claudeEn) ? claudeEn : null,
        historial: 'if-changed',
        rebuildState: false,
        strict: false,
      });
      if (r.ok && !r.skipped) {
        log(`✓ claude-code · ${ventana}: ${r.actual}% → ${r.nuevo}% (medido)`);
        resultados.push(r);
      }
    }
  }

  if (resultados.length) {
    const state = buildState(root);
    writeAtomic(paths(root).state, `${JSON.stringify(state, null, 2)}\n`);
  }

  return resultados;
}

function esMain() {
  try {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] ?? '');
  } catch {
    return false;
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
  const codexSessions = args['codex-sessions'] ? path.resolve(String(args['codex-sessions'])) : CODEX_DEFAULT;
  const claudeArchivo = args['claude-archivo'] ? path.resolve(String(args['claude-archivo'])) : CLAUDE_DEFAULT;

  const run = () => medirUnaVez({ root, codexSessions, claudeArchivo });

  if (args.watch) {
    const intervalo = leerMedirCadaS(root) * 1000;
    run();
    setInterval(run, intervalo);
    return;
  }

  run();
}

if (esMain()) main();
