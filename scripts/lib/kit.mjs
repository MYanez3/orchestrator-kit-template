// Utilidades compartidas por los scripts del kit: rutas, vocabulario y lectura de archivos.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYaml, formatScalar } from './yaml-lite.mjs';

// ORQ_ROOT: cuando el despachador lanza una IA dentro de un worktree, los scripts escriben el
// estado (tareas, handoffs, consumo) en el repo principal para que el panel lo vea en vivo.
export const KIT_ROOT = process.env.ORQ_ROOT
  ? path.resolve(process.env.ORQ_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const HERRAMIENTAS = ['claude-code', 'cursor', 'codex'];
export const DUENOS = [...HERRAMIENTAS, 'humano'];
export const ACTORES = [...DUENOS, 'orquestadora'];
export const ESTADOS_TAREA = ['pendiente', 'en-curso', 'bloqueada', 'esperando-humano', 'hecha', 'cancelada'];
export const ESTADOS_HANDOFF = ['abierto', 'aceptado', 'cerrado'];
export const COMPLEJIDADES = ['mecanica', 'rutina', 'compleja'];
export const NOMBRES = {
  orquestadora: 'Orquestadora',
  'claude-code': 'Claude Code',
  cursor: 'Cursor',
  codex: 'Codex',
  humano: 'Humano',
};

export function paths(root = KIT_ROOT) {
  return {
    root,
    tasks: path.join(root, 'tasks'),
    handoffs: path.join(root, 'handoffs'),
    config: path.join(root, 'config'),
    budget: path.join(root, 'config', 'ai-budget.yaml'),
    proyecto: path.join(root, 'config', 'proyecto.yaml'),
    state: path.join(root, 'orchestration-state.json'),
  };
}

// Minúsculas y sin tildes: "Mecánica" → "mecanica".
export function norm(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();
}

export function slugify(text, max = 40) {
  const full = norm(text).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (full.length <= max) return full;
  const cut = full.slice(0, max + 1);
  const lastDash = cut.lastIndexOf('-');
  return (lastDash > 0 ? cut.slice(0, lastDash) : full.slice(0, max)).replace(/-$/, '');
}

const pad = (n) => String(n).padStart(2, '0');
export const hoy = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const ahora = (d = new Date()) => `${hoy(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

export function readYamlFile(file) {
  return parseYaml(readText(file));
}

// Archivos .md de una carpeta, sin las plantillas (las que empiezan con "_").
export function listMarkdown(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md') && !f.startsWith('_') && f.toLowerCase() !== 'readme.md')
    .sort()
    .map((f) => path.join(dir, f));
}

const FM_RE = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;

export function splitFrontmatter(text) {
  const m = text.match(FM_RE);
  if (!m) return { data: null, body: text };
  return { data: parseYaml(m[1]) ?? {}, body: text.slice(m[0].length) };
}

// "## Título" → { "titulo": "contenido" } (claves normalizadas).
export function sections(body) {
  const out = {};
  for (const part of body.split(/^##[ \t]+/m).slice(1)) {
    const nl = part.indexOf('\n');
    const title = norm(nl === -1 ? part : part.slice(0, nl));
    out[title] = nl === -1 ? '' : part.slice(nl + 1);
  }
  return out;
}

// El campo se llama "dueño"; se acepta "dueno" por si algún teclado no tiene ñ.
export const dueñoDe = (data) => data?.['dueño'] ?? data?.dueno;

export function setFrontmatterField(text, key, value) {
  const m = text.match(FM_RE);
  if (!m) throw new Error('el archivo no tiene frontmatter');
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lineRe = new RegExp(`^${escaped}:.*$`, 'm');
  const line = `${key}: ${formatScalar(value)}`;
  const fm = lineRe.test(m[1]) ? m[1].replace(lineRe, line) : `${m[1]}\n${line}`;
  return `---\n${fm}\n---\n${text.slice(m[0].length)}`;
}

// Agrega una línea al final de la sección "## <titulo>" (la crea si no existe).
export function appendToSection(text, title, line) {
  const re = new RegExp(`^##[ \\t]+${title}[ \\t]*$`, 'mi');
  const m = re.exec(text);
  if (!m) return `${text.replace(/\n*$/, '')}\n\n## ${title}\n\n${line}\n`;
  const start = m.index + m[0].length;
  const next = text.slice(start).search(/^##[ \t]+/m);
  const end = next === -1 ? text.length : start + next;
  const before = text.slice(0, end).replace(/\n*$/, '');
  const after = text.slice(end);
  const sep = before.endsWith(m[0]) ? '\n\n' : '\n'; // sección vacía: línea en blanco tras el título
  return `${before}${sep}${line}\n${after ? `\n${after}` : ''}`;
}

export function nextId(dir, prefix) {
  let max = 0;
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      const m = f.match(new RegExp(`^${prefix}-(\\d+)`));
      if (m) max = Math.max(max, Number(m[1]));
    }
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

export function findById(dir, id) {
  if (!fs.existsSync(dir)) return null;
  const f = fs.readdirSync(dir).find((name) => name === `${id}.md` || name.startsWith(`${id}-`));
  return f ? path.join(dir, f) : null;
}

// Escribe sin dejar archivos a medias (el panel puede estar leyendo).
export function writeAtomic(file, content) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.writeFileSync(file, content, 'utf8');
    fs.rmSync(tmp, { force: true });
  }
}

// Argumentos "--clave valor" y "--bandera"; lo demás queda en args._
export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) args[key] = true;
      else args[key] = argv[++i];
    } else {
      args._.push(a);
    }
  }
  return args;
}

export function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

export function rel(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}
