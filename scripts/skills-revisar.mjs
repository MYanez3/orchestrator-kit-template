#!/usr/bin/env node
// Revisa que las skills respeten los ajustes del kit (config/skills.yaml y la skill de Graphify).
//
//   node scripts/skills-revisar.mjs             informa; sale con 1 si algo no está como debe
//   node scripts/skills-revisar.mjs --arreglar  lo vuelve a dejar bien (lo corre npm run skills:actualizar)
//
// Nunca toca .agents/skills/ de las skills solo para Codex: es la copia que usa Codex.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KIT_ROOT, parseArgs, readYamlFile } from './lib/kit.mjs';
import {
  ajustarGraphify,
  aplicarReemplazos,
  graphifyAjustada,
  graphifySkills,
  marcarSoloAPedido,
  reemplazosPendientes,
  soloAPedido,
} from './lib/skills-ajustes.mjs';

const COPIAS = ['.claude', '.agents'];

// reemplazos (por skill) + reemplazos_comunes (un mismo par para varias skills: { skills: [...], de, a }).
export function reemplazosPorSkill(politica = {}) {
  const todos = {};
  for (const [s, pares] of Object.entries(politica.reemplazos ?? {})) todos[s] = [...(pares ?? [])];
  for (const { skills = [], de, a } of politica.reemplazos_comunes ?? []) {
    for (const s of skills) (todos[s] ??= []).push({ de, a });
  }
  return todos;
}

export function revisarSkills(root = KIT_ROOT, { arreglar = false } = {}) {
  const politica = fs.existsSync(path.join(root, 'config', 'skills.yaml')) ? (readYamlFile(path.join(root, 'config', 'skills.yaml')) ?? {}) : {};
  const problemas = [];
  const arreglados = [];

  for (const s of politica.solo_codex ?? []) {
    const enClaude = path.join(root, '.claude', 'skills', s);
    if (!fs.existsSync(enClaude)) continue;
    const enCodex = fs.existsSync(path.join(root, '.agents', 'skills', s, 'SKILL.md'));
    if (arreglar && enCodex) {
      fs.rmSync(enClaude, { recursive: true, force: true });
      arreglados.push(`${s}: sacada de .claude/skills (queda en .agents/skills para Codex)`);
    } else {
      problemas.push(`${s} está en .claude/skills y es solo para Codex${enCodex ? '' : ' (y falta su copia en .agents/skills: no la saco)'}`);
    }
  }

  for (const s of politica.solo_a_pedido ?? []) {
    for (const dir of ['.claude', '.agents']) {
      const f = path.join(root, dir, 'skills', s, 'SKILL.md');
      if (!fs.existsSync(f) || soloAPedido(f)) continue;
      if (arreglar) {
        marcarSoloAPedido(f);
        arreglados.push(`${s} (${dir}): vuelve a ser solo a pedido`);
      } else problemas.push(`${s} (${dir}) se puede activar sola: falta disable-model-invocation`);
    }
  }

  // Archivos que el kit guarda dentro de una skill (la copia buena está en config/skills-archivos/<skill>/).
  for (const [s, archivos] of Object.entries(politica.archivos ?? {})) {
    for (const nombre of archivos ?? []) {
      const bueno = path.join(root, 'config', 'skills-archivos', s, nombre);
      for (const dir of COPIAS) {
        const carpeta = path.join(root, dir, 'skills', s);
        if (!fs.existsSync(carpeta)) continue;
        if (!fs.existsSync(bueno)) {
          problemas.push(`${s}: falta config/skills-archivos/${s}/${nombre}`);
          continue;
        }
        const destino = path.join(carpeta, nombre);
        if (fs.existsSync(destino) && fs.readFileSync(destino).equals(fs.readFileSync(bueno))) continue;
        if (arreglar) {
          fs.copyFileSync(bueno, destino);
          arreglados.push(`${s} (${dir}): ${nombre} local restaurado`);
        } else problemas.push(`${s} (${dir}): falta ${nombre} local o es distinto de config/skills-archivos/`);
      }
    }
  }

  // Cambios de texto en el SKILL.md (por ejemplo, leer un archivo local en vez de bajarlo de internet).
  for (const [s, pares] of Object.entries(reemplazosPorSkill(politica))) {
    for (const dir of COPIAS) {
      const f = path.join(root, dir, 'skills', s, 'SKILL.md');
      const n = reemplazosPendientes(f, pares);
      if (!n) continue;
      if (arreglar) {
        aplicarReemplazos(f, pares);
        arreglados.push(`${s} (${dir}): ${n} reemplazo(s) de texto aplicados`);
      } else problemas.push(`${s} (${dir}): le faltan ${n} reemplazo(s) de texto del kit`);
    }
  }

  for (const f of graphifySkills(root)) {
    if (!fs.existsSync(f) || graphifyAjustada(f)) continue;
    const rel = path.relative(root, f);
    if (arreglar) {
      ajustarGraphify(f);
      arreglados.push(`${rel}: solo con /graphify y con el aviso de la regla 8`);
    } else problemas.push(`${rel}: le falta el ajuste (solo /graphify y aviso de la regla 8)`);
  }
  return { problemas, arreglados };
}

const esMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (esMain) {
  const args = parseArgs(process.argv.slice(2));
  const root = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
  const { problemas, arreglados } = revisarSkills(root, { arreglar: Boolean(args.arreglar) });
  for (const a of arreglados) console.log(`✓ ${a}`);
  for (const p of problemas) console.log(`✗ ${p}`);
  if (!problemas.length && !arreglados.length) console.log('✓ skills como las quiere el kit');
  if (problemas.length) {
    if (!args.arreglar) console.log('  → node scripts/skills-revisar.mjs --arreglar');
    process.exitCode = 1;
  }
}
