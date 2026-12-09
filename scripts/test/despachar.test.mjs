import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comando, decidir, esLimiteDeCuota, idModeloCursor, prompt, tareasListas } from '../despachar.mjs';

const ruteo = {
  opciones: {
    rutina: [
      { herramienta: 'cursor', modelo: 'Composer 2.5' },
      { herramienta: 'codex', modelo: 'gpt-6.1-sol', esfuerzo: 'light' },
      { herramienta: 'claude-code', modelo: 'sonnet' },
    ],
  },
  escaleras: {
    'claude-code': ['opus', 'opusplan', 'sonnet', 'haiku'],
    codex: ['gpt-6.1-sol|high', 'gpt-6.1-sol|medium', 'gpt-6.1-sol|light', 'gpt-6-luna|high'],
    cursor: ['Grok 4.7', 'Composer 2.5'],
  },
  prohibidos: { 'claude-code': ['fable', 'best'], codex: ['astra'], cursor: ['fable', 'fast', 'auto'] },
};
const presu = (estados) => ({ herramientas: Object.fromEntries(Object.entries(estados).map(([h, e]) => [h, { estado: e, ventanas: [{ proximo_reinicio: '2026-10-04 07:20' }] }])) });
const tarea = (extra = {}) => ({ id: 'T-001', titulo: 'x', archivo: 'tasks/T-001-x.md', estado: 'pendiente', dueño: 'cursor', complejidad: 'rutina', modelo: 'Composer 2.5', esfuerzo: null, prioridad: 2, depende_de: [], ...extra });

test('con presupuesto ok se respeta la asignación', () => {
  const d = decidir(tarea(), presu({ cursor: 'ok' }), ruteo);
  assert.equal(d.herramienta, 'cursor');
  assert.equal(d.modelo, 'Composer 2.5');
  assert.deepEqual(d.cambios, []);
});

test('en aviso baja un escalón de la escalera', () => {
  const d = decidir(tarea({ dueño: 'codex', modelo: 'gpt-6.1-sol', esfuerzo: 'high' }), presu({ codex: 'aviso' }), ruteo);
  assert.equal(d.herramienta, 'codex');
  assert.equal(d.esfuerzo, 'medium');
  const c = decidir(tarea({ dueño: 'claude-code', modelo: 'opusplan' }), presu({ 'claude-code': 'aviso' }), ruteo);
  assert.equal(c.modelo, 'sonnet');
});

test('Codex sin esfuerzo cuenta como light: en aviso baja a Luna, no sube a medium', () => {
  const d = decidir(tarea({ dueño: 'codex', modelo: 'gpt-6.1-sol' }), presu({ codex: 'aviso' }), ruteo);
  assert.equal(d.modelo, 'gpt-6-luna');
});

test('en el escalón más bajo y en aviso, reparte a una herramienta en ok', () => {
  const d = decidir(tarea(), presu({ cursor: 'aviso', codex: 'ok' }), ruteo);
  assert.equal(d.herramienta, 'codex');
  assert.equal(d.modelo, 'gpt-6.1-sol');
});

test('en crítico reasigna; si no hay alternativa, pausa con fecha de reinicio', () => {
  assert.equal(decidir(tarea(), presu({ cursor: 'critico', codex: 'aviso', 'claude-code': 'critico' }), ruteo).herramienta, 'codex');
  const p = decidir(tarea(), presu({ cursor: 'critico', codex: 'critico', 'claude-code': 'critico' }), ruteo);
  assert.equal(p.pausa, true);
  assert.equal(p.reinicio, '2026-10-04 07:20');
});

test('modelos prohibidos no se lanzan', () => {
  assert.match(decidir(tarea({ dueño: 'claude-code', modelo: 'fable' }), presu({}), ruteo).error, /prohibido/);
  assert.match(decidir(tarea({ dueño: 'codex', modelo: 'GPT-6 Astra' }), presu({}), ruteo).error, /prohibido/);
});

test('IDs de Cursor: nunca fast ni Fable; Grok según esfuerzo', () => {
  const listado = [
    'auto - Auto (default)',
    'composer-2.5 - Composer 2.5',
    'grok-4.7-low - Grok 4.7  Low',
    'grok-4.7-low-fast - Grok 4.7  Low Fast',
    'grok-4.7-medium - Grok 4.7  Medium',
    'grok-4.7-high - Grok 4.7  High',
    'claude-fable-5-thinking-high - Claude Fable 5 1M Thinking (NO ZDR)',
  ];
  assert.equal(idModeloCursor('Composer 2.5', null, listado), 'composer-2.5');
  assert.equal(idModeloCursor('Grok 4.7', null, listado), 'grok-4.7-medium');
  assert.equal(idModeloCursor('Grok 4.7', 'light', listado), 'grok-4.7-low');
  assert.equal(idModeloCursor('Claude Fable 5', null, listado), null);
});

test('detección de límite de cuota', () => {
  assert.ok(esLimiteDeCuota("You've hit your usage limit. Try again at 7:20 AM"));
  assert.ok(esLimiteDeCuota('Claude AI usage limit reached|1759561200'));
  assert.ok(!esLimiteDeCuota('turn.completed sin errores'));
});

test('cola: solo pendientes de IAs con dependencias hechas, por prioridad', () => {
  const state = {
    tareas: [
      tarea({ id: 'T-001', estado: 'hecha' }),
      tarea({ id: 'T-002', depende_de: ['T-001'], prioridad: 2 }),
      tarea({ id: 'T-003', depende_de: ['T-009'] }),
      tarea({ id: 'T-004', dueño: 'humano' }),
      tarea({ id: 'T-005', prioridad: 1 }),
    ],
  };
  assert.deepEqual(tareasListas(state).map((t) => t.id), ['T-005', 'T-002']);
});

test('comandos: Claude con modelo fijo y sin git; Codex sin Fast y con el repo principal escribible', () => {
  const clis = { codex: 'codex.exe', 'claude-code': 'claude.exe', cursor: null };
  const c = comando({ herramienta: 'claude-code', modelo: 'sonnet' }, 'p', 'wt', 'root', clis);
  assert.ok(c.args.includes('--model') && c.args.includes('sonnet'));
  assert.ok(c.args.includes('Bash(git *)'));
  assert.throws(() => comando({ herramienta: 'claude-code', modelo: 'fable' }, 'p', 'wt', 'root', clis), /no permitido/);
  const x = comando({ herramienta: 'codex', modelo: 'gpt-6.1-sol', esfuerzo: 'light' }, 'p', 'wt', 'root', clis);
  assert.ok(x.args.includes('model_reasoning_effort=low') && x.args.includes('service_tier=default') && x.args.includes('--add-dir'));
  assert.match(prompt(tarea(), 'cursor', 'orq/T-001'), /tildar\.mjs T-001/);
});

test('entorno de las IAs: sin variables de Git Bash y con .local/bin en el PATH', async () => {
  const { entornoHijo } = await import('../despachar.mjs');
  const env = entornoHijo({ SHELL: '/usr/bin/bash', MSYSTEM: 'MINGW64', Path: String.raw`C:\Windows` }, { ORQ_ROOT: 'X' });
  assert.equal(env.SHELL, undefined);
  assert.equal(env.MSYSTEM, undefined);
  assert.ok(env.Path.split(/[;:]/).some((d) => d.replace(/\\/g, '/').endsWith('.local/bin')), env.Path);
  assert.equal(env.ORQ_ROOT, 'X');
});

test('cuota: solo cuenta en errores, no en el texto de la tarea', async () => {
  const { textoDeFalla, esLimiteDeCuota } = await import('../despachar.mjs');
  const habla = JSON.stringify({ type: 'user', message: { content: 'criterio: el agente imprime "usage limit reached"' } });
  assert.ok(!esLimiteDeCuota(textoDeFalla(habla)));
  const claude = JSON.stringify({ type: 'result', is_error: true, result: 'Claude AI usage limit reached' });
  assert.ok(esLimiteDeCuota(textoDeFalla(`${habla}\n${claude}`)));
  const codex = JSON.stringify({ type: 'error', message: "You've hit your usage limit" });
  assert.ok(esLimiteDeCuota(textoDeFalla(codex)));
});
