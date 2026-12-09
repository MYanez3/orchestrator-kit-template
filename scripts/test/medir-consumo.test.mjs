import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  codexMasReciente,
  epochToReinicio,
  findLatestJsonl,
  leerMedirCadaS,
  mapClaudeVentanas,
  mapCodexVentanas,
  medirUnaVez,
  parseCodexRateLimits,
} from '../medir-consumo.mjs';
import { KIT_ROOT } from '../lib/kit.mjs';

const BUDGET = `umbrales:
  aviso_pct: 70
  critico_pct: 90
herramientas:
  claude-code:
    plan: Pro
    limites_confirmados: true
    ventanas:
      - id: sesion_5h
        nombre: Sesión 5 h
        consumo_pct: 10
        fuente: estimado
        proximo_reinicio: 2026-01-01 00:00
      - id: semanal
        nombre: Semanal
        consumo_pct: 5
        fuente: panel
        proximo_reinicio: 2026-01-07 00:00
  codex:
    plan: Plus
    limites_confirmados: true
    ventanas:
      - id: sesion_5h
        nombre: Ventana 5 h
        consumo_pct: 1
        fuente: estimado
      - id: semanal
        nombre: Semanal
        consumo_pct: 2
        fuente: estimado
  cursor:
    plan: Pro
    limites_confirmados: true
    ventanas:
      - id: mensual
        nombre: Mensual
        consumo_pct: 0
        fuente: estimado
`;

function kitFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-medir-'));
  fs.mkdirSync(path.join(dir, 'config'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'config', 'ai-budget.yaml'), BUDGET);
  fs.writeFileSync(path.join(dir, 'config', 'despacho.yaml'), 'medir_cada_s: 90\n');
  fs.mkdirSync(path.join(dir, 'tasks'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'handoffs'), { recursive: true });
  return dir;
}

test('mapCodexVentanas y epoch local', () => {
  const rl = {
    primary: { used_percent: 9, resets_at: 4102444800 },
    secondary: { used_percent: 1, resets_at: 4103049600 },
  };
  const ventanas = mapCodexVentanas(rl);
  assert.equal(ventanas.length, 2);
  assert.equal(ventanas[0].ventana, 'sesion_5h');
  assert.equal(ventanas[0].pct, 9);
  assert.match(ventanas[0].reinicio, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(epochToReinicio(undefined), undefined);
});

test('parseCodexRateLimits toma el último rate_limits del jsonl', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-jsonl-'));
  const f = path.join(dir, 'a.jsonl');
  fs.writeFileSync(
    f,
    '{"msg":"viejo"}\n{"rate_limits":{"primary":{"used_percent":3}}}\n{"rate_limits":{"primary":{"used_percent":9.0,"resets_at":4102444800},"secondary":{"used_percent":1.0,"resets_at":4103049600}}}\n',
  );
  const rl = parseCodexRateLimits(f);
  assert.equal(rl.primary.used_percent, 9);
  assert.equal(rl.secondary.used_percent, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('findLatestJsonl elige el más reciente en subcarpetas', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-sess-'));
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  const viejo = path.join(dir, 'old.jsonl');
  const nuevo = path.join(dir, 'sub', 'new.jsonl');
  fs.writeFileSync(viejo, '{}');
  fs.writeFileSync(nuevo, '{}');
  const t = Date.now();
  fs.utimesSync(viejo, t / 1000 - 100, t / 1000 - 100);
  fs.utimesSync(nuevo, t / 1000, t / 1000);
  assert.equal(findLatestJsonl(dir), nuevo);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('medirUnaVez actualiza yaml e historial solo si cambió', () => {
  const root = kitFixture();
  const codexDir = path.join(root, 'fixtures', 'codex');
  fs.mkdirSync(path.join(codexDir, 'nested'), { recursive: true });
  fs.writeFileSync(
    path.join(codexDir, 'nested', 'session.jsonl'),
    '{"rate_limits":{"primary":{"used_percent":9,"resets_at":4102444800},"secondary":{"used_percent":1,"resets_at":4103049600}}}\n',
  );
  const claudeFile = path.join(root, 'fixtures', 'claude.json');
  fs.writeFileSync(
    claudeFile,
    JSON.stringify({
      five_hour: { used_percentage: 24, resets_at: 4102444800 },
      seven_day: { used_percentage: 41, resets_at: 4103049600 },
    }),
  );

  const logs = [];
  medirUnaVez({
    root,
    codexSessions: codexDir,
    claudeArchivo: claudeFile,
    log: (m) => logs.push(m),
  });

  const yaml = fs.readFileSync(path.join(root, 'config', 'ai-budget.yaml'), 'utf8');
  assert.match(yaml, /codex:[\s\S]*consumo_pct: 9[\s\S]*fuente: medido/);
  assert.match(yaml, /claude-code:[\s\S]*consumo_pct: 24[\s\S]*fuente: medido/);
  assert.ok(logs.length >= 2);

  const histPath = path.join(root, 'config', 'consumo-historial.jsonl');
  const hist1 = fs.existsSync(histPath) ? fs.readFileSync(histPath, 'utf8').trim().split('\n').length : 0;
  assert.ok(hist1 >= 2);

  medirUnaVez({ root, codexSessions: codexDir, claudeArchivo: claudeFile, log: () => {} });
  const hist2 = fs.readFileSync(histPath, 'utf8').trim().split('\n').length;
  assert.equal(hist2, hist1, 'sin cambios no agrega historial');

  medirUnaVez({ root, codexSessions: path.join(root, 'no-existe'), claudeArchivo: path.join(root, 'tampoco'), log: () => {} });

  const yamlCursor = fs.readFileSync(path.join(root, 'config', 'ai-budget.yaml'), 'utf8');
  assert.match(yamlCursor, /cursor:[\s\S]*consumo_pct: 0/);

  fs.rmSync(root, { recursive: true, force: true });
});

test('mapClaudeVentanas', () => {
  const v = mapClaudeVentanas({
    five_hour: { used_percentage: 23.5, resets_at: 4102444800 },
    seven_day: { used_percentage: 41.2, resets_at: 4103049600 },
  });
  assert.equal(v[0].ventana, 'sesion_5h');
  assert.equal(v[1].ventana, 'semanal');
});

test('leerMedirCadaS y consumo.mjs acepta fuente medido', () => {
  const root = kitFixture();
  assert.equal(leerMedirCadaS(root), 90);
  assert.equal(leerMedirCadaS(KIT_ROOT), 180);
  const consumoScript = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'consumo.mjs');
  execFileSync(process.execPath, [
    consumoScript,
    'codex',
    'sesion_5h',
    '11',
    '--fuente',
    'medido',
    '--root',
    root,
  ]);
  assert.match(fs.readFileSync(path.join(root, 'config', 'ai-budget.yaml'), 'utf8'), /fuente: medido/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('Codex: rate_limits anidado como en los logs reales (event_msg → payload)', async () => {
  const { parseCodexRateLimits } = await import('../medir-consumo.mjs');
  const fsm = await import('node:fs');
  const osm = await import('node:os');
  const pathm = await import('node:path');
  const dir = fsm.mkdtempSync(pathm.join(osm.tmpdir(), 'okit-cx-'));
  const f = pathm.join(dir, 'rollout.jsonl');
  const linea = { type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: { used_percent: 9, window_minutes: 300, resets_at: 4102444800 }, secondary: { used_percent: 1, window_minutes: 10080, resets_at: 4103049600 } } } };
  fsm.writeFileSync(f, `{"type":"session_meta"}\n${JSON.stringify(linea)}\n{"type":"event_msg","payload":{"type":"agent_message"}}\n`);
  const rl = parseCodexRateLimits(f);
  assert.equal(rl.primary.used_percent, 9);
  assert.equal(rl.secondary.used_percent, 1);
  fsm.rmSync(dir, { recursive: true, force: true });
});

test('Claude: toma el rate_limit_event de los logs del despachador y gana la fuente más reciente', async () => {
  const { parseClaudeLogs, claudeMasReciente, mapClaudeVentanas } = await import('../medir-consumo.mjs');
  const fsm = await import('node:fs');
  const osm = await import('node:os');
  const pathm = await import('node:path');
  const dir = fsm.mkdtempSync(pathm.join(osm.tmpdir(), 'okit-cl-'));
  const ev = { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.51, resetsAt: 4102444800 }, seven_day: { utilization: 0.2, resetsAt: 4103049600 } } } };
  fsm.writeFileSync(pathm.join(dir, 'T-099-claude-code.log'), `{"type":"system"}\n${JSON.stringify(ev)}\n{"type":"result"}\n`);
  const deLogs = parseClaudeLogs(dir);
  assert.equal(deLogs.five_hour.used_percentage, 51);
  assert.equal(deLogs.seven_day.used_percentage, 20);
  const viejo = { fecha: '2000-01-01T00:00:00Z', five_hour: { used_percentage: 5, resets_at: 1 } };
  assert.equal(claudeMasReciente(viejo, deLogs), deLogs);
  assert.deepEqual(mapClaudeVentanas(deLogs).map((v) => [v.ventana, v.pct]), [['sesion_5h', 51], ['semanal', 20]]);
  fsm.rmSync(dir, { recursive: true, force: true });
});

test('una medición vieja no pisa un dato cargado después (p. ej. desde el panel)', () => {
  const root = kitFixture();
  execFileSync(process.execPath, [path.join(KIT_ROOT, 'scripts', 'consumo.mjs'), 'claude-code', 'sesion_5h', '39', '--fuente', 'panel', '--root', root]);
  const claudeFile = path.join(root, 'claude.json');
  const hace12h = new Date(Date.now() - 12 * 3600e3).toISOString();
  fs.writeFileSync(claudeFile, JSON.stringify({ fecha: hace12h, five_hour: { used_percentage: 98, resets_at: 4102444800 } }));
  medirUnaVez({ root, codexSessions: path.join(root, 'no-existe'), claudeArchivo: claudeFile, claudeLogs: path.join(root, 'no-existe'), log: () => {} });
  assert.match(fs.readFileSync(path.join(root, 'config', 'ai-budget.yaml'), 'utf8'), /claude-code:[\s\S]*?consumo_pct: 39/);

  // Una medición posterior sí actualiza.
  fs.writeFileSync(claudeFile, JSON.stringify({ fecha: new Date(Date.now() + 120e3).toISOString(), five_hour: { used_percentage: 45, resets_at: 4102444800 } }));
  medirUnaVez({ root, codexSessions: path.join(root, 'no-existe'), claudeArchivo: claudeFile, claudeLogs: path.join(root, 'no-existe'), log: () => {} });
  assert.match(fs.readFileSync(path.join(root, 'config', 'ai-budget.yaml'), 'utf8'), /claude-code:[\s\S]*?consumo_pct: 45/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('Codex: gana la línea con fecha más nueva aunque otro archivo se haya tocado después; ventanas vencidas se descartan', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-cx-'));
  const linea = (ts, p5, reset5) => JSON.stringify({ timestamp: ts, type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: { used_percent: p5, resets_at: reset5 }, secondary: { used_percent: 1, resets_at: 4103049600 } } } });
  fs.writeFileSync(path.join(dir, 'nuevo.jsonl'), linea('2026-10-04T05:58:41Z', 9, 4102444800) + '\n');
  fs.writeFileSync(path.join(dir, 'viejo-tocado.jsonl'), linea('2026-10-02T16:48:04Z', 77, 4102444800) + '\n');
  const ahoraS = Date.now() / 1000;
  fs.utimesSync(path.join(dir, 'viejo-tocado.jsonl'), ahoraS, ahoraS); // modificado último
  const r = codexMasReciente(dir);
  assert.equal(r.rate_limits.primary.used_percent, 9);
  assert.equal(r.fecha, Date.parse('2026-10-04T05:58:41Z'));
  // Si el reinicio de 5 h ya pasó, esa ventana no se informa.
  const v = mapCodexVentanas({ primary: { used_percent: 9, resets_at: 1 }, secondary: { used_percent: 1, resets_at: 4103049600 } });
  assert.deepEqual(v.map((x) => x.ventana), ['semanal']);
  fs.rmSync(dir, { recursive: true, force: true });
});
