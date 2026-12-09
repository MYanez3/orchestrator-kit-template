import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { estadoCorto, guardar, inyectar, pedidosDelHumano } from '../contexto.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'contexto.mjs');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'okit-ctx-'));
const escribir = (f, t) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, t);
};
const linea = (o) => JSON.stringify(o);
const TRANSCRIPT = [
  linea({ type: 'user', message: { content: 'primer pedido' } }),
  linea({ type: 'assistant', message: { content: [{ type: 'text', text: 'respuesta' }] } }),
  linea({ type: 'user', message: { content: [{ type: 'tool_result', content: 'salida de una herramienta' }] } }),
  linea({ type: 'user', isMeta: true, message: { content: 'meta' } }),
  linea({ type: 'user', isCompactSummary: true, message: { content: 'resumen viejo' } }),
  linea({ type: 'user', message: { content: '<command-name>/algo</command-name>' } }),
  'línea rota {',
  linea({ type: 'user', message: { content: 'segundo\n\n  pedido<system-reminder>ruido</system-reminder>' } }),
  linea({ type: 'user', message: { content: [{ type: 'image' }, { type: 'text', text: 'tercero con imagen' }] } }),
  linea({ type: 'user', message: { content: `cuarto ${'x'.repeat(700)}` } }),
].join('\n');

test('contexto: toma solo lo que escribió el humano, limpio y recortado', () => {
  const p = pedidosDelHumano(TRANSCRIPT, 10);
  assert.equal(p.length, 4);
  assert.equal(p[0], 'primer pedido');
  assert.equal(p[1], 'segundo pedido');
  assert.equal(p[2], 'tercero con imagen');
  assert.ok(p[3].endsWith('…') && p[3].length === 601);
  assert.deepEqual(pedidosDelHumano(TRANSCRIPT).slice(0, 2), ['segundo pedido', 'tercero con imagen'], 'por defecto, los últimos 3');
});

// T-026: el snapshot de otro proyecto (16/10) guardó 3 confirmaciones ("Dale, publicalo…") y ningún pedido con contenido.
const usuario = (content) => linea({ type: 'user', message: { content } });

test('contexto: saltea las confirmaciones cortas y guarda los últimos pedidos con contenido', () => {
  const transcript = [
    usuario('Quiero que el chat maneje objetivos, recomendaciones de comida y todo lo que ofrece la app'),
    usuario('¿Qué bugs te reportaron que no atendiste todavía?'), // corta, pero con contenido
    usuario('Recordá la orquestadora y cómo nos veníamos manejando: por tareas'),
    usuario('Dale, publicalo y lanzá el agente de nuevo'),
    usuario('[Request interrupted by user]'), // marca de Claude Code al cortar una respuesta, no un pedido
    usuario('Sí, subilo'),
    usuario('dale'),
    usuario('Perfecto'),
  ].join('\n');
  assert.deepEqual(pedidosDelHumano(transcript), [
    'Quiero que el chat maneje objetivos, recomendaciones de comida y todo lo que ofrece la app',
    '¿Qué bugs te reportaron que no atendiste todavía?',
    'Recordá la orquestadora y cómo nos veníamos manejando: por tareas',
  ]);
});

test('contexto: si en el final solo hay confirmaciones, guarda igual la última', () => {
  const transcript = [usuario('Dale'), usuario('Sí, dale, subilo')].join('\n');
  assert.deepEqual(pedidosDelHumano(transcript), ['Sí, dale, subilo']);
});

test('contexto: guardar + inyectar devuelven estado del repo y pedidos; quedan solo los últimos 5 snapshots', () => {
  const root = tmp();
  execFileSync('git', ['init', '-q'], { cwd: root });
  escribir(path.join(root, 'tasks', 'T-001-a.md'), '---\nid: T-001\ntitulo: Algo en curso\nestado: en-curso\ndueño: codex\n---\n');
  escribir(path.join(root, 'tasks', 'T-002-b.md'), '---\nid: T-002\ntitulo: Terminada\nestado: hecha\ndueño: codex\n---\n');
  escribir(path.join(root, 'handoffs', 'H-001-c.md'), '---\nid: H-001\nestado: abierto\nde: codex\npara: claude-code\n---\n');
  escribir(path.join(root, '.dotfile'), 'x');
  const t = path.join(root, 'transcript.jsonl');
  escribir(t, TRANSCRIPT);

  guardar({ session_id: 'ses-1', transcript_path: t, trigger: 'auto' }, root);
  const salida = inyectar({ session_id: 'ses-1' }, root);
  assert.match(salida, /T-001 en-curso \(codex\): Algo en curso/);
  assert.doesNotMatch(salida, /T-002/);
  assert.match(salida, /H-001 \(codex → claude-code\)/);
  assert.match(salida, /\.dotfile/, 'git status no pierde el primer carácter del nombre');
  assert.match(salida, /«segundo pedido»/);
  assert.doesNotMatch(inyectar({ session_id: 'otra' }, root), /pedidos del humano/, 'no mezcla pedidos de otra sesión');

  for (let i = 0; i < 7; i++) guardar({ session_id: `s${i}` }, root);
  assert.equal(fs.readdirSync(path.join(root, 'logs', 'contexto')).length, 5);
  fs.rmSync(root, { recursive: true, force: true });
});

test('contexto: fuera de un repo git no falla', () => {
  const root = tmp();
  assert.deepEqual(estadoCorto(root), ['Tareas abiertas: ninguna']);
  fs.rmSync(root, { recursive: true, force: true });
});

test('contexto: inyecta el mapa del producto junto al estado y los pedidos', (t) => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const mapa = '# Producto\n\n## Hábitos\n- Registro diario — [[registro]] (T-001).';
  escribir(path.join(root, 'docs', 'producto.md'), mapa);
  escribir(path.join(root, 'logs', 'contexto', 'ses.json'), JSON.stringify({ fecha: 'hoy', pedidos: ['Revisá el registro diario'] }));

  const salida = inyectar({ session_id: 'ses' }, root);
  assert.match(salida, /Tareas abiertas: ninguna/);
  assert.match(salida, /«Revisá el registro diario»/);
  assert.ok(salida.includes(mapa));
  assert.match(salida, /docs\/producto\.md/);
  assert.ok(salida.length < 10000);
});

test('contexto: sin mapa conserva el estado y la indicación para retomar', (t) => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const salida = inyectar({}, root);
  assert.match(salida, /Tareas abiertas: ninguna/);
  assert.match(salida, /Retomá desde los archivos/);
  assert.doesNotMatch(salida, /Mapa del producto/);
});

test('contexto: un mapa de ~4.500 caracteres entra completo si el estado es corto', (t) => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const relleno = 'Funcionalidad existente.\n'.repeat(180); // 4.500 caracteres
  const mapa = `# Producto\n${relleno}FIN DEL MAPA`;
  assert.ok(mapa.length > 4400 && mapa.length < 4700, `mapa de ${mapa.length} caracteres`);
  escribir(path.join(root, 'docs', 'producto.md'), mapa);
  const salida = inyectar({}, root);
  assert.ok(salida.includes(mapa));
  assert.match(salida, /FIN DEL MAPA/);
  assert.match(salida, /Retomá desde los archivos/);
  assert.ok(salida.length <= 9000, `salida de ${salida.length} caracteres`);
});

test('contexto: recorta el mapa largo sin perder el estado ni superar el límite del hook', (t) => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  escribir(path.join(root, 'docs', 'producto.md'), '# Producto\nINICIO DEL MAPA\n' + 'Funcionalidad existente.\n'.repeat(1000) + 'FIN DEL MAPA');
  // Un estado grande no debe desplazar todo el mapa fuera de la salida.
  for (let i = 1; i <= 8; i++) {
    escribir(path.join(root, 'tasks', `T-00${i}.md`), `---\nid: T-00${i}\nestado: en-curso\ntitulo: ${'t'.repeat(700)}\n---\n`);
  }
  const salida = inyectar({}, root);
  assert.match(salida, /T-001 en-curso/);
  assert.match(salida, /INICIO DEL MAPA/);
  assert.doesNotMatch(salida, /FIN DEL MAPA/);
  assert.match(salida, /…/);
  assert.match(salida, /Retomá desde los archivos/);
  assert.ok(salida.length < 10000, `salida de ${salida.length} caracteres`);
});

test('contexto: con entrada rota sale con 0 (si no, frenaría la compactación)', () => {
  const root = tmp();
  const r = spawnSync(process.execPath, [SCRIPT, 'guardar'], { input: 'no es json', env: { ...process.env, ORQ_ROOT: root } });
  assert.equal(r.status, 0);
  fs.rmSync(root, { recursive: true, force: true });
  const i = spawnSync(process.execPath, [SCRIPT, 'inyectar'], { input: '{}', encoding: 'utf8' });
  assert.equal(i.status, 0);
  assert.match(i.stdout, /\[orchestrator-kit\] Estado después de compactar/);
});
