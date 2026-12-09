#!/usr/bin/env node
// Limpieza para no dejar residuos en disco. El despachador la corre al terminar cada corrida.
//
//   node scripts/limpiar.mjs          worktrees de tareas cerradas, ramas ya integradas, logs viejos
//   node scripts/limpiar.mjs --seco   solo muestra qué borraría
//
// Nunca toca: el repo principal, private/, ni worktrees de tareas abiertas (su avance sigue ahí).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildState } from './build-state.mjs';
import { borrarWorktree } from './lib/integracion.mjs';
import { KIT_ROOT, parseArgs, readYamlFile } from './lib/kit.mjs';

const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8', timeout: 5 * 60_000, env: { ...process.env, GRAPHIFY_SKIP_HOOK: '1' } });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim() };
};

export function limpiar(root = KIT_ROOT, { seco = false } = {}) {
  const cfg = readYamlFile(path.join(root, 'config', 'despacho.yaml')) ?? {};
  const hechas = [];
  const estados = new Map(buildState(root).tareas.map((t) => [t.id, t.estado]));
  const base = path.resolve(root, String(cfg.worktrees ?? '../.orq-worktrees'), path.basename(root));

  // Worktrees de tareas hechas o canceladas cuya rama ya está integrada en la rama actual.
  if (fs.existsSync(base)) {
    for (const id of fs.readdirSync(base)) {
      const estado = estados.get(id);
      const rama = `orq/${id}`;
      const integrada = git(root, 'merge-base', '--is-ancestor', rama, 'HEAD').ok;
      if (!(['hecha', 'cancelada'].includes(estado) && (integrada || estado === 'cancelada'))) continue;
      hechas.push(`worktree ${id} (${estado})`);
      if (!seco) {
        borrarWorktree(root, path.join(base, id)); // primero los enlaces, para que el borrado no entre a carpetas reales (K-003)
        git(root, 'branch', integrada ? '-d' : '-D', rama);
      }
    }
    if (!seco && fs.existsSync(base) && !fs.readdirSync(base).length) fs.rmdirSync(base);
    const padre = path.dirname(base);
    if (!seco && fs.existsSync(padre) && !fs.readdirSync(padre).length) fs.rmdirSync(padre);
  }
  if (!seco) git(root, 'worktree', 'prune');

  // Logs de más de N días. Solo archivos: las carpetas de logs/ (como logs/contexto) las administra su propio
  // script, y rmSync sin recursive tiraba ERR_FS_EISDIR (K-011).
  const dias = Number(cfg.logs_dias ?? 14);
  const logs = path.join(root, 'logs');
  if (fs.existsSync(logs)) {
    for (const e of fs.readdirSync(logs, { withFileTypes: true })) {
      if (!e.isFile()) continue;
      const f = e.name;
      const p = path.join(logs, f);
      if ((Date.now() - fs.statSync(p).mtimeMs) / 86_400_000 > dias) {
        hechas.push(`log ${f}`);
        if (!seco) fs.rmSync(p, { force: true });
      }
    }
  }
  return hechas;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const r = limpiar(args.root ? path.resolve(String(args.root)) : KIT_ROOT, { seco: Boolean(args.seco) });
  console.log(r.length ? `${args.seco ? 'Borraría' : '✓ Borré'}:\n  ${r.join('\n  ')}` : '✓ Nada para limpiar');
}
