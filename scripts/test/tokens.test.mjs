import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { tokensDeProyecto } from '../lib/tokens.mjs';

const slug = (p) => p.replace(/[:\\/.]/g, '-');
const assistant = (id, input = 10, output = 5) => ({ type: 'assistant', message: { id, usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 20, cache_creation_input_tokens: 3 } } });
const meta = (cwd) => ({ type: 'session_meta', payload: { cwd } });
const codex = (input, cached, output) => ({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output, reasoning_output_tokens: 7, total_tokens: input + output } } } });
const cursor = (input = 9) => ({ type: 'result', usage: { inputTokens: input, outputTokens: 4, cacheReadTokens: 6, cacheWriteTokens: 2 } });
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-tokens-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const proyecto = path.join(root, 'Repo');
  const claudeDir = path.join(root, 'claude');
  const codexDir = path.join(root, 'codex');
  const cache = path.join(root, '.orq', 'tokens-cache.json');
  fs.mkdirSync(proyecto);
  const options = { claudeDir, codexDir, cache };
  const write = (file, objetos) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, objetos.map((o) => typeof o === 'string' ? o : JSON.stringify(o)).join('\n') + '\n');
    return file;
  };
  const claude = (rel, objetos, cwd = proyecto) => write(path.join(claudeDir, slug(cwd), rel), objetos);
  const session = (rel, cwd, objetos) => write(path.join(codexDir, rel), [meta(cwd), ...objetos]);
  return { root, proyecto, options, write, claude, session, run: () => tokensDeProyecto(proyecto, options) };
}

test('contrato completo, deduplicación Claude entre archivos y subagents, último usage', (t) => {
  const f = fixture(t);
  f.claude('principal.jsonl', [assistant('a', 1, 1), assistant('a'), { type: 'user', message: { id: 'u', usage: { input_tokens: 999 } } }, 'rota']);
  f.claude('subagents/hijo.jsonl', [assistant('a'), assistant('b')]);
  f.claude('ajeno.jsonl', [assistant('otro', 999)], path.join(f.root, 'Otro'));
  f.session('2026/10/a.jsonl', f.proyecto, [codex(999, 0, 999), codex(100, 40, 30), 'incompleta{']);
  f.session('otro.jsonl', path.join(f.root, 'Otro'), [codex(999, 0, 999)]);
  f.write(path.join(f.proyecto, 'logs', 'T-001-cursor.log'), [cursor(999), cursor(), 'malformada']);
  f.write(path.join(f.proyecto, 'logs', 'T-002-cursor.log'), [cursor(1)]);
  f.write(path.join(f.proyecto, 'logs', 'T-001-codex.log'), [cursor(999)]);
  const r = f.run();
  assert.deepEqual(r, {
    total: 240, nuevos: 148,
    por_ia: {
      'claude-code': { entrada: 20, cache_lectura: 40, cache_escritura: 6, salida: 10, total: 76, nuevos: 36 },
      codex: { entrada: 60, cache_lectura: 40, cache_escritura: 0, salida: 30, total: 130, nuevos: 90 },
      cursor: { entrada: 10, cache_lectura: 12, cache_escritura: 4, salida: 8, total: 34, nuevos: 22 },
    },
  });
  const data = JSON.parse(fs.readFileSync(f.options.cache));
  assert.equal(data.version, 1);
  assert.ok(Object.values(data.archivos).every((a) => typeof a.size === 'number' && typeof a.mtime === 'number'));
});

test('worktrees Claude y Codex se atribuyen al repo exacto, incluyendo Windows', (t) => {
  const f = fixture(t);
  const worktree = path.join(f.root, '.orq-worktrees', 'Repo', 'T-018');
  f.claude('a.jsonl', [assistant('worktree')], worktree);
  f.session('a.jsonl', worktree, [codex(10, 2, 3)]);
  f.session('b.jsonl', path.join(f.root, '.orq-worktrees', 'RepoOtro', 'T-018'), [codex(999, 0, 999)]);
  f.claude('b.jsonl', [assistant('ajeno', 999)], path.join(f.root, '.orq-worktrees', 'RepoOtro', 'T-018'));
  assert.equal(f.run().total, 51);
  f.claude('win.jsonl', [assistant('win')], 'C:\\ruta\\.orq-worktrees\\Repo.Win\\T-018');
  f.session('win.jsonl', 'c:/ruta/.orq-worktrees/repo.win/T-018', [codex(10, 2, 3)]);
  const win = tokensDeProyecto('C:\\ruta\\Repo.Win', f.options);
  assert.equal(win.total, 51);
});

test('Codex de 500 MiB lee sólo cabecera y final; busca usage antes de un bloque de salida', (t) => {
  const f = fixture(t);
  const file = f.session('grande.jsonl', f.proyecto, []);
  const fd = fs.openSync(file, 'r+');
  try {
    fs.ftruncateSync(fd, 500 * 1024 * 1024);
    fs.writeSync(fd, '\n' + JSON.stringify(codex(100, 20, 10)) + '\n' + 'x'.repeat(1100 * 1024) + '\n', 500 * 1024 * 1024);
  } finally { fs.closeSync(fd); }
  const original = fs.readSync;
  let bytes = 0;
  fs.readSync = function (...args) { const n = original.apply(this, args); bytes += n; return n; };
  try {
    assert.equal(f.run().por_ia.codex.total, 110);
    assert.ok(bytes < 3 * 1024 * 1024, `leyó ${bytes} bytes`);
  } finally { fs.readSync = original; }
});

test('caché persistente: no relee fuentes, tarda <1s, invalida por tamaño/mtime y elimina del total archivos borrados', (t) => {
  const f = fixture(t);
  const a = f.claude('a.jsonl', [assistant('a')]);
  const b = f.session('b.jsonl', f.proyecto, [codex(100, 40, 30)]);
  const c = f.write(path.join(f.proyecto, 'logs', 'T-001-cursor.log'), [cursor()]);
  const primero = f.run();
  const open = fs.openSync;
  const fuentes = new Set([a, b, c]);
  fs.openSync = function (file, ...args) {
    assert.ok(!fuentes.has(file), `releyó ${file}`);
    return open.call(this, file, ...args);
  };
  try {
    const inicio = performance.now();
    assert.deepEqual(f.run(), primero);
    assert.ok(performance.now() - inicio < 1000);
  } finally { fs.openSync = open; }
  fs.appendFileSync(b, JSON.stringify(codex(200, 50, 40)) + '\n');
  assert.equal(f.run().por_ia.codex.total, 240);
  f.write(c, [cursor(8)]); // Misma longitud: debe invalidar por mtime.
  const futuro = new Date(Date.now() + 2000);
  fs.utimesSync(c, futuro, futuro);
  assert.equal(f.run().por_ia.cursor.entrada, 8);
  fs.unlinkSync(a);
  assert.equal(f.run().por_ia['claude-code'].total, 0);
});

test('fuentes ausentes, caché corrupta/en memoria, líneas parciales y privacidad', (t) => {
  const f = fixture(t);
  assert.equal(f.run().total, 0);
  f.write(f.options.cache, ['{rota']);
  f.claude('a.jsonl', [assistant('a')]);
  f.claude('private/no.jsonl', [assistant('secreto', 999)]);
  f.claude('seguro/no.jsonl', [assistant('seguro', 999)]);
  f.session('private/no.jsonl', f.proyecto, [codex(999, 0, 999)]);
  f.session('sin-meta.jsonl', null, [codex(999, 0, 999)]);
  f.session('protegida.jsonl', path.join(f.proyecto, 'private'), [codex(999, 0, 999)]);
  assert.equal(f.run().total, 38);
  const memoria = {};
  assert.equal(tokensDeProyecto(f.proyecto, { ...f.options, cache: memoria }).total, 38);
  assert.equal(memoria.version, 1);
  assert.equal(tokensDeProyecto(f.proyecto, { ...f.options, cache: false }).total, 38);
  assert.throws(() => tokensDeProyecto('relativa', f.options), /absoluta/);
  assert.throws(() => tokensDeProyecto(path.join(f.proyecto, 'private'), f.options), /private/);
});
