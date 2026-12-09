#!/usr/bin/env node
// Configura Graphify en este repo en modo "solo código": AST local, 0 tokens, 0 API keys.
//
//   node scripts/graphify-setup.mjs           grafo + skills de proyecto (Claude Code, Codex, Cursor) + hooks de git
//   node scripts/graphify-setup.mjs --solo-skills   solo reajusta las copias de la skill (regla 8, /graphify explícito)
//   node scripts/graphify-setup.mjs --check   solo verifica que todo esté en su lugar
//
// Requiere el CLI instalado una vez por máquina: `uv tool install graphifyy` (ver docs/graphify.md).
// Nunca corre la pasada semántica sobre docs (esa sí gasta tokens del plan o de una API).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { KIT_ROOT, fail, parseArgs } from './lib/kit.mjs';
import { ajustarGraphify, graphifyAjustada, graphifySkills } from './lib/skills-ajustes.mjs';

const args = parseArgs(process.argv.slice(2));
const CLAUDE_SKILL = path.join(KIT_ROOT, '.claude', 'skills', 'graphify', 'SKILL.md');

function run(cmd, ...cmdArgs) {
  const r = spawnSync(cmd, cmdArgs, { cwd: KIT_ROOT, encoding: 'utf8', shell: process.platform === 'win32' });
  if (r.error || r.status !== 0) fail(`falló: ${cmd} ${cmdArgs.join(' ')}\n${r.stderr || r.stdout || r.error?.message}`);
  return r.stdout.trim();
}

// Las API keys harían que Graphify pueda facturar fuera de los planes. En modo código no las usa,
// pero avisamos igual para que nadie corra `graphify extract` sin --code-only por error.
const claves = Object.keys(process.env).filter((k) => /(_API_KEY|OLLAMA_BASE_URL)$/.test(k));
if (claves.length) console.log(`! hay variables de API en el entorno (${claves.join(', ')}): no corras extract sin --code-only`);

// `graphify install` reescribe las copias de la skill: después de cada instalación se reajustan (ver lib/skills-ajustes.mjs).
const SKILLS = graphifySkills(KIT_ROOT);
const ajustada = graphifyAjustada;
function limitarSkill() {
  return SKILLS.map(ajustarGraphify).some(Boolean);
}
if (args['solo-skills']) {
  limitarSkill();
  console.log(SKILLS.map((f) => `${path.relative(KIT_ROOT, f)}: ${ajustada(f) ? 'ajustada' : 'no existe'}`).join('\n'));
  process.exit(0);
}

if (args.check) {
  const version = run('graphify', '--version');
  const grafo = fs.existsSync(path.join(KIT_ROOT, 'graphify-out', 'graph.json'));
  const skill = SKILLS.filter((f) => fs.existsSync(f)).every(ajustada);
  const hooks = run('graphify', 'hook', 'status');
  console.log(`${version}\n  grafo: ${grafo ? 'ok' : 'falta'}\n  skill limitada a /graphify: ${skill ? 'ok' : 'NO'}\n  hooks: ${hooks.split('\n').join(' · ')}`);
  process.exit(grafo && skill ? 0 : 1);
}

console.log(run('graphify', '--version'));
console.log(run('graphify', 'extract', '.', '--code-only').split('\n').filter((l) => /wrote|found/.test(l)).join('\n'));
run('graphify', 'cluster-only', '.', '--no-label'); // nombres "Community N": no llama a ningún LLM
run('graphify', 'install', '--project');
run('graphify', 'install', '--project', '--platform', 'codex');
run('graphify', 'cursor', 'install');
run('graphify', 'hook', 'install');
console.log(limitarSkill() ? '✓ skill /graphify solo por invocación manual' : '! no encontré la skill de Claude Code');
console.log('✓ Graphify listo: graphify query "<pregunta>" · después de tocar código: graphify update .');
