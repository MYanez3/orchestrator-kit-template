#!/usr/bin/env node
// Lector de consumo + publicador corriendo en segundo plano, sin ventanas ni panel abierto.
//
//   node scripts/segundo-plano.mjs instalar   lo registra en el Programador de tareas (al iniciar sesión) y lo arranca
//   node scripts/segundo-plano.mjs quitar     lo saca del inicio y frena el que esté corriendo
//   node scripts/segundo-plano.mjs estado     dice si está instalado y corriendo
//   node scripts/segundo-plano.mjs            lo corre (es lo que lanza Windows al iniciar sesión)
//
// No usa IA. Todo lo local (lanzador .vbs, PID, log) queda en ~/.orq, fuera del repo.
// Solo funciona en Windows; en otros sistemas usá `npm run panel`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KIT_ROOT } from './lib/kit.mjs';

const ORQ = path.join(os.homedir(), '.orq');
const PID = path.join(ORQ, 'segundo-plano.pid');
const LOG = path.join(ORQ, 'segundo-plano.log');
const VBS = path.join(ORQ, 'segundo-plano.vbs');
const TAREA = 'Orquestador - lector y publicador';
const HIJOS = ['medir-consumo.mjs', 'publicar.mjs'];
const LOG_MAX = 512 * 1024;

function vivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Lo usa serve.mjs para no duplicar el lector y el publicador.
export const segundoPlanoActivo = () => pidActual();

function pidActual() {
  const pid = Number(fs.existsSync(PID) ? fs.readFileSync(PID, 'utf8').trim() : NaN);
  return Number.isInteger(pid) && vivo(pid) ? pid : null;
}

function anotar(texto) {
  fs.mkdirSync(ORQ, { recursive: true });
  if (fs.existsSync(LOG) && fs.statSync(LOG).size > LOG_MAX) fs.renameSync(LOG, `${LOG}.1`); // sin crecer para siempre
  fs.appendFileSync(LOG, `${new Date().toISOString()} ${texto}\n`);
}

function powershell(script) {
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true });
}

function correr() {
  const otro = pidActual();
  if (otro) return anotar(`ya hay uno corriendo (PID ${otro}); no arranco otro`);
  fs.mkdirSync(ORQ, { recursive: true });
  fs.writeFileSync(PID, String(process.pid));
  anotar(`arranca (PID ${process.pid}, kit ${KIT_ROOT})`);
  const salida = fs.openSync(LOG, 'a');
  const lanzar = (script, espera = 5000) => {
    const hijo = spawn(process.execPath, [path.join(KIT_ROOT, 'scripts', script), '--watch'], {
      cwd: KIT_ROOT,
      stdio: ['ignore', salida, salida],
      windowsHide: true,
    });
    hijo.on('exit', (code) => {
      // Si se cae, se relanza con espera creciente (tope 10 min) para no girar en falso.
      anotar(`${script} terminó (código ${code}); relanzo en ${Math.round(espera / 1000)} s`);
      setTimeout(() => lanzar(script, Math.min(espera * 2, 10 * 60 * 1000)), espera);
    });
  };
  HIJOS.forEach((s) => lanzar(s));
  const fin = () => {
    try {
      if (fs.readFileSync(PID, 'utf8').trim() === String(process.pid)) fs.rmSync(PID);
    } catch {}
    process.exit(0);
  };
  process.on('SIGINT', fin);
  process.on('SIGTERM', fin);
}

function instalar() {
  if (process.platform !== 'win32') throw new Error('solo Windows: en otros sistemas usá npm run panel');
  fs.mkdirSync(ORQ, { recursive: true });
  // wscript con estilo 0 = sin ventana. El .vbs lleva rutas de esta PC: por eso vive en ~/.orq y no en el repo.
  const q = (s) => s.replace(/"/g, '""');
  fs.writeFileSync(
    VBS,
    `CreateObject("WScript.Shell").Run """${q(process.execPath)}"" ""${q(path.join(KIT_ROOT, 'scripts', 'segundo-plano.mjs'))}""", 0, False\r\n`,
  );
  const r = powershell(
    [
      `$a = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument '"${VBS}"'`,
      `$t = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME`,
      `$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)`,
      `Register-ScheduledTask -TaskName '${TAREA}' -Action $a -Trigger $t -Settings $s -Description 'orchestrator-kit: mide consumo y publica el panel. Quitar: node scripts/segundo-plano.mjs quitar' -Force | Out-Null`,
      `Start-ScheduledTask -TaskName '${TAREA}'`,
    ].join('; '),
  );
  if (r.status !== 0) throw new Error(`no se pudo registrar la tarea: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
  console.log(`✓ instalado: arranca solo al iniciar sesión ("${TAREA}") y ya quedó corriendo`);
  console.log(`  log: ${LOG} · quitar: node scripts/segundo-plano.mjs quitar`);
}

function quitar() {
  const r = powershell(`Unregister-ScheduledTask -TaskName '${TAREA}' -Confirm:$false -ErrorAction SilentlyContinue`);
  const pid = pidActual();
  if (pid) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }); // /T: también los hijos
  for (const f of [PID, VBS]) fs.rmSync(f, { force: true });
  console.log(`✓ quitado del inicio${pid ? ` y frenado (PID ${pid})` : ''}${r.status ? ' (la tarea no existía)' : ''}`);
}

function estado() {
  const r = powershell(`(Get-ScheduledTask -TaskName '${TAREA}' -ErrorAction SilentlyContinue).State`);
  const tarea = r.stdout.trim();
  const pid = pidActual();
  console.log(`inicio de Windows: ${tarea ? `instalado (${tarea})` : 'no instalado'} · corriendo: ${pid ? `sí (PID ${pid})` : 'no'}`);
}

const esMain = path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] ?? '');
const orden = process.argv[2];
if (esMain) try {
  if (orden === 'instalar') instalar();
  else if (orden === 'quitar') quitar();
  else if (orden === 'estado') estado();
  else if (!orden) correr();
  else throw new Error('uso: node scripts/segundo-plano.mjs [instalar|quitar|estado]');
} catch (e) {
  console.error(`✗ ${e.message}`);
  process.exitCode = 1;
}
