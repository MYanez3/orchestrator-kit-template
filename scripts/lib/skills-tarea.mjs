// Skills que pide cada tarea (campo `skills:` del frontmatter). La orquestadora las elige por tipo de tarea
// (config/skills.yaml → por_tipo), el despachador se las pide a la IA y, al cerrar, verifica en el log que
// las haya abierto: si falta alguna, la tarea no se integra.
import fs from 'node:fs';
import path from 'node:path';
import { readYamlFile } from './kit.mjs';

const NOMBRE = /^[a-z0-9-]+$/;
const hay = (root, dir, s) => fs.existsSync(path.join(root, dir, 'skills', s, 'SKILL.md'));

// Instalada en alguna copia del repo: .claude/skills (Claude) o .agents/skills (Codex y Cursor).
export const skillInstalada = (root, s) => NOMBRE.test(s) && (hay(root, '.claude', s) || hay(root, '.agents', s));

// Carpeta de la skill para esa herramienta, o null si no la tiene instalada.
export function carpetaSkill(root, s, herramienta) {
  if (!NOMBRE.test(s)) return null;
  const dir = herramienta === 'claude-code' ? '.claude' : '.agents';
  return hay(root, dir, s) ? `${dir}/skills/${s}/` : null;
}

// Skills de config/skills.yaml → por_tipo para esos tipos, sin repetir. Devuelve también las que no están instaladas.
export function skillsPorTipo(root, tipos) {
  const file = path.join(root, 'config', 'skills.yaml');
  const tabla = (fs.existsSync(file) ? readYamlFile(file)?.por_tipo : null) ?? {};
  const desconocidos = tipos.filter((t) => !Object.hasOwn(tabla, t));
  const todas = [...new Set(tipos.flatMap((t) => tabla[t] ?? []).map(String))];
  return {
    skills: todas.filter((s) => skillInstalada(root, s)),
    noInstaladas: todas.filter((s) => !skillInstalada(root, s)),
    desconocidos,
    tipos: Object.keys(tabla),
  };
}

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Lo que la IA HIZO según su registro (comandos y llamadas a herramientas), sin lo que leyó: si una tarea o
// AGENTS.md nombra la ruta de una skill, leerlos no cuenta como abrir la skill. Un evento JSON por línea:
// - Codex (--json): item command_execution → item.command (la salida va aparte, en aggregated_output).
// - Cursor (stream-json): tool_call → los args de la herramienta (el resultado va aparte).
// - Claude (stream-json): mensajes del asistente → cada tool_use con su input (los resultados vienen en otras líneas).
export function accionesDelRegistro(texto) {
  const out = [];
  for (const linea of texto.split('\n')) {
    if (!linea.startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(linea);
    } catch {
      continue;
    }
    if (o?.item?.type === 'command_execution' && typeof o.item.command === 'string') out.push(o.item.command);
    else if (o?.type === 'tool_call' && o.tool_call) for (const c of Object.values(o.tool_call)) out.push(JSON.stringify(c?.args ?? {}));
    else if (o?.type === 'assistant') {
      for (const c of o.message?.content ?? []) if (c?.type === 'tool_use') out.push(JSON.stringify({ name: c.name, input: c.input }));
    }
  }
  return out.join('\n');
}

// Cuáles de esas skills abrió la IA: leyó su SKILL.md (Codex, Cursor, Read de Claude) o usó la herramienta
// Skill de Claude. El mensaje inicial del despachador no está en el registro, y además nombra la carpeta sin "SKILL.md".
export function skillsUsadas(texto, skills) {
  const acciones = accionesDelRegistro(texto);
  return skills.filter((s) => {
    const n = escapar(s);
    return (
      new RegExp(`skills[\\\\/]+${n}[\\\\/]+SKILL\\.md`).test(acciones) ||
      new RegExp(`"name":"Skill","input":\\{[^{}]*?"skill":"${n}"`).test(acciones)
    );
  });
}
