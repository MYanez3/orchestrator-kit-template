// Parser de un subconjunto de YAML, sin dependencias.
//
// Soporta lo que usan los archivos del kit:
//   - mapas por indentación (espacios, nunca tabs)
//   - escalares: texto, números, true/false, null/~ (las fechas quedan como texto)
//   - texto entre comillas simples o dobles
//   - listas inline [a, b] y listas en bloque con "- item" (escalares o mapas)
//   - comentarios con # (fuera de comillas)
// No soporta: bloques | y >, anclas, mapas inline con contenido, varios documentos.

export class YamlError extends Error {
  constructor(message, line) {
    super(line ? `línea ${line}: ${message}` : message);
    this.line = line;
  }
}

const KEY_RE = /^([^\s"'[\]{}#,-][^:]*?|-[^\s:][^:]*?|"[^"]*"|'[^']*'):(?:\s+(.*))?$/;

export function parseYaml(text) {
  const lines = tokenize(text);
  if (lines.length === 0) return null;
  const [value, next] = parseNode(lines, 0, lines[0].indent);
  if (next < lines.length) throw new YamlError('indentación inesperada', lines[next].n);
  return value;
}

function stripComment(line) {
  let single = false;
  let double = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" && !double) single = !single;
    else if (c === '"' && !single && line[i - 1] !== '\\') double = !double;
    else if (c === '#' && !single && !double && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function tokenize(text) {
  const out = [];
  const raw = String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  raw.forEach((source, idx) => {
    const n = idx + 1;
    const line = stripComment(source).replace(/\s+$/, '');
    const body = line.trimStart();
    if (body === '' || body === '---' || body === '...') return;
    const lead = line.slice(0, line.length - body.length);
    if (lead.includes('\t')) throw new YamlError('usá espacios, no tabs, para indentar', n);
    let indent = lead.length;
    let rest = body;
    // "- clave: valor" se parte en "-" + "clave: valor" más indentado,
    // así los ítems que son mapas se parsean como un bloque normal.
    while (/^-(\s|$)/.test(rest)) {
      const inner = rest.slice(1).trimStart();
      if (inner === '' || !(KEY_RE.test(inner) || /^-(\s|$)/.test(inner))) break;
      out.push({ n, indent, text: '-' });
      indent += rest.length - inner.length;
      rest = inner;
    }
    out.push({ n, indent, text: rest });
  });
  return out;
}

const isItem = (text) => /^-(\s|$)/.test(text);

function parseNode(lines, i, indent) {
  return isItem(lines[i].text) ? parseList(lines, i, indent) : parseMap(lines, i, indent);
}

function parseMap(lines, i, indent) {
  const obj = {};
  while (i < lines.length && lines[i].indent === indent && !isItem(lines[i].text)) {
    const { n, text } = lines[i];
    const m = text.match(KEY_RE);
    if (!m) throw new YamlError(`se esperaba "clave: valor" y vino "${text}"`, n);
    const key = unquote(m[1].trim());
    if (Object.hasOwn(obj, key)) throw new YamlError(`clave repetida "${key}"`, n);
    const rest = (m[2] ?? '').trim();
    i++;
    if (rest !== '') {
      obj[key] = parseScalar(rest, n);
    } else if (i < lines.length && lines[i].indent > indent) {
      [obj[key], i] = parseNode(lines, i, lines[i].indent);
    } else if (i < lines.length && lines[i].indent === indent && isItem(lines[i].text)) {
      [obj[key], i] = parseList(lines, i, indent);
    } else {
      obj[key] = null;
    }
  }
  if (i < lines.length && lines[i].indent > indent) {
    throw new YamlError('indentación inesperada', lines[i].n);
  }
  return [obj, i];
}

function parseList(lines, i, indent) {
  const arr = [];
  while (i < lines.length && lines[i].indent === indent && isItem(lines[i].text)) {
    const { n, text } = lines[i];
    const rest = text.slice(1).trim();
    i++;
    if (rest !== '') {
      arr.push(parseScalar(rest, n));
    } else if (i < lines.length && lines[i].indent > indent) {
      let value;
      [value, i] = parseNode(lines, i, lines[i].indent);
      arr.push(value);
    } else {
      arr.push(null);
    }
  }
  if (i < lines.length && lines[i].indent > indent) {
    throw new YamlError('indentación inesperada', lines[i].n);
  }
  return [arr, i];
}

function unquote(s) {
  if (s.length >= 2 && s[0] === '"' && s.at(-1) === '"') return JSON.parse(s);
  if (s.length >= 2 && s[0] === "'" && s.at(-1) === "'") return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

export function parseScalar(s, n) {
  if (s === '|' || s === '>' || /^[|>][+-]?$/.test(s)) {
    throw new YamlError('los bloques | y > no están soportados; usá texto en una línea', n);
  }
  if (s[0] === '"' || s[0] === "'") {
    if (s.length < 2 || s.at(-1) !== s[0]) throw new YamlError(`comillas sin cerrar: ${s}`, n);
    try {
      return unquote(s);
    } catch {
      throw new YamlError(`texto entre comillas inválido: ${s}`, n);
    }
  }
  if (s[0] === '[') {
    if (s.at(-1) !== ']') throw new YamlError(`lista inline sin cerrar: ${s}`, n);
    // JSON inline conserva comas y comillas escapadas dentro de strings (traído de otro proyecto, T-017).
    try {
      return JSON.parse(s);
    } catch {
      // YAML permite elementos sin comillas: seguir con el parser del kit.
    }
    const inner = s.slice(1, -1).trim();
    if (inner === '') return [];
    return splitInline(inner).map((part) => parseScalar(part.trim(), n));
  }
  if (s === '{}') return {};
  if (s[0] === '{') throw new YamlError('los mapas inline no están soportados', n);
  if (s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function splitInline(s) {
  const parts = [];
  let current = '';
  let quote = null;
  for (const c of s) {
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ',') {
      parts.push(current);
      current = '';
      continue;
    }
    current += c;
  }
  parts.push(current);
  return parts;
}

// Formatea un valor como escalar YAML de una línea (para escribir frontmatter).
export function formatScalar(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(formatScalar).join(', ')}]`;
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  const s = String(value);
  const needsQuotes =
    s === '' ||
    s !== s.trim() ||
    /: |\s#|,|[[\]{}]/.test(s) ||
    /^[-?:#&*!|>'"%@`]/.test(s) ||
    /^(true|false|null|~)$/.test(s) ||
    /^-?\d+(\.\d+)?$/.test(s);
  return needsQuotes ? JSON.stringify(s) : s;
}
