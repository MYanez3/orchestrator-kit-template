// K-002: el sandbox de Codex en Windows (`[windows] sandbox = "elevated"`) corre los comandos con otros usuarios
// (grupo CodexSandboxUsers). Un venv cuyo Python base está en el perfil del humano (por ejemplo
// AppData\Local\Programs\Python) no se puede ejecutar ahí: esa carpeta solo le da permiso a su dueño y el python.exe
// del venv apenas redirige al base → "Access is denied". Los .exe propios del venv (ruff.exe) y node sí corren.
// El despachador lo prueba con `codex sandbox` (no usa el modelo ni cuota) antes de lanzar a Codex.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SALTEAR = new Set(['node_modules', '.git', 'private', 'seguro', 'graphify-out', 'logs', '.orq-worktrees']);

// Venvs del proyecto (carpetas con pyvenv.cfg), hasta `niveles` de profundidad: [{ carpeta, home }].
export function venvsDelProyecto(root, niveles = 3) {
  const out = [];
  const recorrer = (rel, nivel) => {
    const abs = path.join(root, rel);
    const cfg = path.join(abs, 'pyvenv.cfg');
    if (rel && fs.existsSync(cfg)) {
      const home = fs.readFileSync(cfg, 'utf8').match(/^\s*home\s*=\s*(.+?)\s*$/m)?.[1] ?? null;
      out.push({ carpeta: rel.split(path.sep).join('/'), home });
      return; // adentro de un venv no hay otro
    }
    if (nivel >= niveles) return;
    let items = [];
    try {
      items = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of items.sort((a, b) => a.name.localeCompare(b.name))) {
      if (d.isDirectory() && !SALTEAR.has(d.name)) recorrer(path.join(rel, d.name), nivel + 1);
    }
  };
  recorrer('', 0);
  return out;
}

// Resultado de correr `<python> --version` en el sandbox: 'ok' | 'bloqueado' | 'desconocido' (la prueba misma falló).
export function clasificarPrueba({ status, salida }) {
  if (status === 0) return 'ok';
  return /Access is denied|CreateProcessAsUserW failed: 5\b/i.test(String(salida ?? '')) ? 'bloqueado' : 'desconocido';
}

// `probar(exe)` → { status, salida }. Devuelve los venvs cuyo python el sandbox no puede ejecutar.
export function pythonsBloqueados(root, probar) {
  const exe = process.platform === 'win32' ? path.join('Scripts', 'python.exe') : path.join('bin', 'python');
  return venvsDelProyecto(root).filter((v) => clasificarPrueba(probar(path.join(root, v.carpeta, exe))) === 'bloqueado');
}

// Prueba real con la CLI de Codex: mismo sandbox que `codex exec --sandbox workspace-write`, sin modelo.
export function probarConCodex(codexExe, cwd) {
  return (exe) => {
    const r = spawnSync(codexExe, ['sandbox', '-P', ':workspace', '-C', cwd, '--', exe, '--version'], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    return { status: r.status, salida: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error?.message ?? ''}` };
  };
}

// Texto para el log del despachador (qué hacer, una vez) y para el mensaje a Codex.
export function avisoPython(bloqueados) {
  const lista = bloqueados.map((b) => b.carpeta).join(', ');
  const comandos = [...new Set(bloqueados.map((b) => b.home).filter(Boolean))]
    .map((h) => `icacls "${h}" /grant "CodexSandboxUsers:(OI)(CI)RX"`);
  return {
    humano: `Codex no puede ejecutar el Python de ${lista} desde su sandbox (el Python base está en una carpeta que solo puede leer tu usuario). Para habilitarlo, una vez, en PowerShell: ${comandos.join(' ; ') || 'recreá el venv con un Python instalado para todos los usuarios'}`,
    ia: `- El Python de ${lista} no se puede ejecutar desde tu sandbox (permiso de Windows; no lo vas a poder arreglar vos). Si un criterio pide correr pytest, ruff con python -m u otro comando de ese Python, no lo tildes: anotalo en la nota de cierre. Los .exe propios del venv (por ejemplo Scripts/ruff.exe) sí corren. El despachador corre comando_tests al integrar.`,
  };
}
