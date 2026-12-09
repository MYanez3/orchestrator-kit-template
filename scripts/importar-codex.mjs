#!/usr/bin/env node
// Saca una conversación de Codex (app de escritorio o CLI) a Markdown, sin IA y sin tokens.
//
//   node scripts/importar-codex.mjs --listar
//   node scripts/importar-codex.mjs --chat "Construir MiApp" --salida private/chat-codex
//
// Escribe en --salida:
//   conversacion.md   tus mensajes y las respuestas completos, en orden y con fecha; cada herramienta en una línea
//   herramientas.md   cada llamada a herramienta (comando, parche, búsqueda) con su resultado completo
// Las imágenes en base64 se reemplazan por una marca: no son texto. El original no se toca y queda en
// ~/.codex/sessions (es el respaldo completo). Lo que sale puede tener datos personales: va a private/.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fail, parseArgs } from './lib/kit.mjs';

const CODEX = path.join(os.homedir(), '.codex');

function indice() {
  const f = path.join(CODEX, 'session_index.jsonl');
  const porId = new Map();
  if (fs.existsSync(f)) {
    for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
      try {
        const r = JSON.parse(l);
        porId.set(r.id, r); // el último nombre gana (Codex lo renombra)
      } catch {}
    }
  }
  return porId;
}

function archivoDe(id) {
  const visitar = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        const r = visitar(p);
        if (r) return r;
      } else if (e.name.includes(id) && e.name.endsWith('.jsonl')) return p;
    }
    return null;
  };
  return visitar(path.join(CODEX, 'sessions'));
}

const sinBase64 = (s) => String(s ?? '').replace(/data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{100,}/gi, '[imagen en base64 omitida]');

function textoDe(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((c) => (c?.type?.includes('image') ? '[imagen adjunta]' : (c?.text ?? '')))
    .filter(Boolean)
    .join('\n\n');
}

function salidaDe(output) {
  if (typeof output === 'string') return output;
  if (Array.isArray(output)) return output.map((o) => (o?.type?.includes('image') ? '[imagen]' : (o?.text ?? JSON.stringify(o)))).join('\n');
  return JSON.stringify(output ?? '', null, 2);
}

const valla = (s) => {
  const t = sinBase64(s);
  const n = Math.max(3, ...[...t.matchAll(/`{3,}/g)].map((m) => m[0].length + 1));
  return `${'`'.repeat(n)}\n${t}\n${'`'.repeat(n)}`;
};

// El contexto que Codex inyecta como "mensaje de usuario" (entorno, AGENTS.md) se marca y se pliega.
const esContexto = (t) => /^\s*(<environment_context>|<user_instructions>|# AGENTS\.md instructions|<permissions instructions>)/.test(t);

async function importar(id, salida) {
  const f = archivoDe(id);
  if (!f) fail(`no encontré el archivo de la sesión ${id} en ~/.codex/sessions`);
  fs.mkdirSync(salida, { recursive: true });
  const conv = fs.createWriteStream(path.join(salida, 'conversacion.md'));
  const herr = fs.createWriteStream(path.join(salida, 'herramientas.md'));
  const nombre = indice().get(id)?.thread_name ?? id;
  const encabezado = `# ${nombre}\n\nSesión de Codex \`${id}\` · original: \`${f}\` (no se modificó).\n\n`;
  conv.write(encabezado);
  herr.write(`${encabezado}Llamadas a herramientas con su resultado, en orden. Las numeradas [H-n] se nombran igual en conversacion.md.\n\n`);
  const c = { usuario: 0, asistente: 0, herramientas: 0, contexto: 0, compactaciones: 0, rotas: 0 };
  let h = 0;
  const pendientes = new Map(); // call_id → número de herramienta
  const rl = readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity });
  for await (const linea of rl) {
    let j;
    try {
      j = JSON.parse(linea);
    } catch {
      c.rotas++;
      continue;
    }
    const p = j.payload ?? {};
    const cuando = String(j.timestamp ?? '').replace('T', ' ').slice(0, 16);
    if (j.type === 'response_item' && p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) {
      const t = sinBase64(textoDe(p.content)).trim();
      if (!t) continue;
      if (p.role === 'user' && esContexto(t)) {
        c.contexto++;
        conv.write(`<details><summary>${cuando} · contexto que agregó Codex</summary>\n\n${valla(t)}\n\n</details>\n\n`);
      } else if (p.role === 'user') {
        c.usuario++;
        conv.write(`## 🧑 Vos · ${cuando}\n\n${t}\n\n`);
      } else {
        c.asistente++;
        conv.write(`## 🤖 Codex · ${cuando}\n\n${t}\n\n`);
      }
    } else if (j.type === 'response_item' && p.type === 'agent_message') {
      c.asistente++;
      conv.write(`## 🤖 Codex (subagente) · ${cuando}\n\n${sinBase64(textoDe(p.content ?? p.message ?? p.text)).trim()}\n\n`);
    } else if (j.type === 'response_item' && (p.type === 'custom_tool_call' || p.type === 'function_call')) {
      h++;
      c.herramientas++;
      if (p.call_id) pendientes.set(p.call_id, h);
      const entrada = p.input ?? p.arguments ?? '';
      const resumen = sinBase64(String(entrada)).replace(/\s+/g, ' ').slice(0, 160);
      conv.write(`> 🔧 [H-${h}] \`${p.name}\` ${resumen}${String(entrada).length > 160 ? '…' : ''}\n\n`);
      herr.write(`## [H-${h}] ${p.name} · ${cuando}\n\n${valla(entrada)}\n\n`);
    } else if (j.type === 'response_item' && (p.type === 'custom_tool_call_output' || p.type === 'function_call_output')) {
      const n = pendientes.get(p.call_id);
      herr.write(`### Resultado${n ? ` de [H-${n}]` : ''}\n\n${valla(salidaDe(p.output))}\n\n`);
    } else if (j.type === 'compacted') {
      c.compactaciones++;
      conv.write(`---\n\n*${cuando} · Codex compactó el contexto acá (la conversación sigue completa en este archivo).*\n\n---\n\n`);
    }
  }
  await Promise.all([new Promise((r) => conv.end(r)), new Promise((r) => herr.end(r))]);
  return { f, nombre, ...c };
}

const args = parseArgs(process.argv.slice(2));
if (args.listar) {
  for (const r of [...indice().values()].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))) {
    console.log(`${String(r.updated_at).slice(0, 10)} · ${r.id} · ${r.thread_name}`);
  }
} else {
  const busca = typeof args.chat === 'string' ? args.chat : fail('uso: node scripts/importar-codex.mjs --chat "<nombre o id>" --salida <carpeta>  (o --listar)');
  const salida = typeof args.salida === 'string' ? path.resolve(args.salida) : fail('falta --salida <carpeta> (usá una dentro de private/)');
  const candidatos = [...indice().values()].filter((r) => r.id === busca || r.thread_name === busca);
  if (candidatos.length !== 1) fail(`"${busca}" coincide con ${candidatos.length} chats; usá el id (ver --listar)`);
  const r = await importar(candidatos[0].id, salida);
  const kb = (n) => `${Math.round(fs.statSync(path.join(salida, n)).size / 1024)} KB`;
  console.log(`✓ ${r.nombre}`);
  console.log(`  mensajes tuyos: ${r.usuario} · respuestas: ${r.asistente} · herramientas: ${r.herramientas} · contexto inyectado: ${r.contexto} · compactaciones: ${r.compactaciones}${r.rotas ? ` · líneas rotas: ${r.rotas}` : ''}`);
  console.log(`  conversacion.md ${kb('conversacion.md')} · herramientas.md ${kb('herramientas.md')} → ${salida}`);
}
