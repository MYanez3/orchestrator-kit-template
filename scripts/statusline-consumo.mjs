#!/usr/bin/env node
// Barra de estado de Claude Code que además deja el consumo REAL del plan en un archivo, para que
// scripts/medir-consumo.mjs lo cargue en config/ai-budget.yaml (sin estimar).
//
// Claude Code le pasa por stdin un JSON con rate_limits.five_hour / seven_day (used_percentage, resets_at).
// Se configura en ~/.claude/settings.json → statusLine (con refreshInterval para que corra cada N s):
//   { "type": "command", "command": "node C:/ruta/al/kit/scripts/statusline-consumo.mjs", "refreshInterval": 180 }
//
// Escribe ~/.orq/consumo-claude.json (fuera del repo: es estado de la cuenta, no del proyecto).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ARCHIVO = path.join(os.homedir(), '.orq', 'consumo-claude.json');

const pct = (n) => (Number.isFinite(Number(n)) ? Math.round(Number(n)) : null);
const hora = (epoch) => {
  if (!epoch) return '';
  const d = new Date(Number(epoch) * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function procesar(entrada, archivo = ARCHIVO) {
  let data = {};
  try {
    data = JSON.parse(entrada || '{}');
  } catch {
    data = {};
  }
  const rl = data.rate_limits ?? {};
  const cinco = rl.five_hour;
  const semana = rl.seven_day;
  if (cinco || semana) {
    const registro = {
      fecha: new Date().toISOString(),
      five_hour: cinco ? { used_percentage: cinco.used_percentage ?? null, resets_at: cinco.resets_at ?? null } : null,
      seven_day: semana ? { used_percentage: semana.used_percentage ?? null, resets_at: semana.resets_at ?? null } : null,
    };
    try {
      fs.mkdirSync(path.dirname(archivo), { recursive: true });
      const tmp = `${archivo}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(registro)}\n`);
      fs.renameSync(tmp, archivo);
    } catch {
      // la barra de estado nunca tiene que fallar por no poder escribir
    }
  }
  const partes = [data.model?.display_name ?? 'Claude'];
  if (cinco) partes.push(`5 h ${pct(cinco.used_percentage)}%${cinco.resets_at ? ` (reinicia ${hora(cinco.resets_at)})` : ''}`);
  if (semana) partes.push(`semana ${pct(semana.used_percentage)}%`);
  if (!cinco && !semana && data.context_window?.used_percentage != null) partes.push(`contexto ${pct(data.context_window.used_percentage)}%`);
  return partes.join(' · ');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  let entrada = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => (entrada += c));
  process.stdin.on('end', () => process.stdout.write(procesar(entrada)));
}
