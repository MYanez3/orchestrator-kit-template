// limpiar.mjs: borra worktrees integrados, ramas y logs viejos sin reventar con lo que no es un log.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { limpiar } from '../limpiar.mjs';

// Adentro de un agente (sandbox de Codex) no se puede usar git en carpetas temporales: lo corre el despachador al integrar.
const salteo = process.env.ORQ_AGENTE ? 'adentro de un agente: la corre el despachador al integrar' : false;

const escribir = (f, t) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, t);
};
const envejecer = (p, dias) => {
  const t = new Date(Date.now() - dias * 86_400_000);
  fs.utimesSync(p, t, t);
};

// K-011: logs/contexto (de contexto.mjs) tenía más de 14 días y rmSync sin recursive tiraba ERR_FS_EISDIR.
test('limpiar: borra los logs viejos y saltea las carpetas de logs/, que administra su propio script', { skip: salteo }, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-limpiar-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  spawnSync('git', ['init', '-q'], { cwd: root });
  escribir(path.join(root, 'config', 'despacho.yaml'), `logs_dias: 14\nworktrees: ${JSON.stringify(path.join(root, 'wt'))}\n`);
  const logs = path.join(root, 'logs');
  escribir(path.join(logs, 'T-001-codex.log'), 'viejo');
  escribir(path.join(logs, 'T-002-codex.log'), 'nuevo');
  escribir(path.join(logs, 'contexto', 'ses.json'), '{}');
  envejecer(path.join(logs, 'T-001-codex.log'), 30);
  envejecer(path.join(logs, 'contexto', 'ses.json'), 30);
  envejecer(path.join(logs, 'contexto'), 30);

  const seco = limpiar(root, { seco: true });
  assert.deepEqual(seco, ['log T-001-codex.log'], 'en seco tampoco anuncia la carpeta');

  const hechas = limpiar(root);
  assert.deepEqual(hechas, ['log T-001-codex.log']);
  assert.ok(!fs.existsSync(path.join(logs, 'T-001-codex.log')));
  assert.ok(fs.existsSync(path.join(logs, 'T-002-codex.log')), 'el log reciente queda');
  assert.ok(fs.existsSync(path.join(logs, 'contexto', 'ses.json')), 'la carpeta y su contenido quedan');
});
