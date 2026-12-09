import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { skillsDelRepo } from '../despachar.mjs';
import { GRAPHIFY_DESCRIPCION, ajustarGraphify, graphifyAjustada } from '../lib/skills-ajustes.mjs';
import { revisarSkills } from '../skills-revisar.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'okit-sk-'));
const escribir = (f, t) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, t);
};
// Como la deja `graphify install`: sin disable y con la descripción que invita a usarla siempre.
const GRAPHIFY_ORIGINAL = '---\nname: graphify\ndescription: "Use for any question about a codebase, especially when graphify-out/ exists."\n---\n\n# /graphify\n\nTry --mode deep for semantic extraction.\n';
const skill = (nombre) => `---\nname: ${nombre}\ndescription: Hace algo útil.\n---\n\n# ${nombre}\n`;

test('despachador: a Claude solo le habilita las skills del lock que tiene en .claude/skills', () => {
  const root = tmp();
  escribir(path.join(root, 'skills-lock.json'), JSON.stringify({ version: 1, skills: { 'design-taste-frontend': {}, 'imagegen-frontend-web': {}, 'Mal Nombre': {} } }));
  escribir(path.join(root, '.claude', 'skills', 'design-taste-frontend', 'SKILL.md'), skill('design-taste-frontend'));
  escribir(path.join(root, '.agents', 'skills', 'imagegen-frontend-web', 'SKILL.md'), skill('imagegen-frontend-web')); // solo Codex
  assert.deepEqual(skillsDelRepo(root), ['design-taste-frontend']);
  fs.rmSync(root, { recursive: true, force: true });
});

test('graphify: el ajuste deja solo /graphify, el aviso de la regla 8 y disable; es idempotente y respeta CRLF', () => {
  const root = tmp();
  const f = path.join(root, 'SKILL.md');
  escribir(f, GRAPHIFY_ORIGINAL.replace(/\n/g, '\r\n'));
  assert.equal(graphifyAjustada(f), false);
  ajustarGraphify(f);
  const t = fs.readFileSync(f, 'utf8');
  assert.ok(graphifyAjustada(f));
  assert.match(t, /^---\r\ndisable-model-invocation: true\r\n/);
  assert.ok(t.includes(GRAPHIFY_DESCRIPCION));
  assert.doesNotMatch(t, /Use for any question about a codebase/);
  assert.match(t, /Regla 8 de AGENTS\.md[\s\S]*--mode deep[\s\S]*# \/graphify/, 'el aviso va antes del contenido de la skill');
  assert.doesNotMatch(t, /[^\r]\n/, 'mantiene los finales de línea CRLF');
  ajustarGraphify(f);
  assert.equal(fs.readFileSync(f, 'utf8'), t, 'correrlo dos veces no cambia nada');
  fs.rmSync(root, { recursive: true, force: true });
});

test('skills-revisar: detecta lo que deshizo una actualización y --arreglar lo repara sin tocar .agents/skills', () => {
  const root = tmp();
  escribir(path.join(root, 'config', 'skills.yaml'), 'solo_codex: [imagegen-frontend-web, sin-copia]\nsolo_a_pedido: [full-output-enforcement]\n');
  // Lo que deja `npx skills update`: las de imágenes de vuelta en .claude, full-output sin disable, graphify reinstalado.
  for (const dir of ['.claude', '.agents']) {
    escribir(path.join(root, dir, 'skills', 'imagegen-frontend-web', 'SKILL.md'), skill('imagegen-frontend-web'));
    escribir(path.join(root, dir, 'skills', 'full-output-enforcement', 'SKILL.md'), skill('full-output-enforcement'));
  }
  escribir(path.join(root, '.claude', 'skills', 'sin-copia', 'SKILL.md'), skill('sin-copia')); // no tiene copia de Codex
  escribir(path.join(root, '.claude', 'skills', 'graphify', 'SKILL.md'), GRAPHIFY_ORIGINAL);
  escribir(path.join(root, '.codex', 'skills', 'graphify', 'SKILL.md'), GRAPHIFY_ORIGINAL);
  const codexAntes = fs.readFileSync(path.join(root, '.agents', 'skills', 'imagegen-frontend-web', 'SKILL.md'), 'utf8');

  const revision = revisarSkills(root);
  assert.equal(revision.problemas.length, 6, revision.problemas.join('\n')); // 2 solo_codex + 2 full-output + 2 graphify
  assert.ok(fs.existsSync(path.join(root, '.claude', 'skills', 'imagegen-frontend-web')), 'sin --arreglar no toca nada');

  const r = revisarSkills(root, { arreglar: true });
  assert.ok(!fs.existsSync(path.join(root, '.claude', 'skills', 'imagegen-frontend-web')), 'la de imágenes sale de .claude');
  assert.equal(fs.readFileSync(path.join(root, '.agents', 'skills', 'imagegen-frontend-web', 'SKILL.md'), 'utf8'), codexAntes, 'la copia de Codex queda igual');
  assert.ok(fs.existsSync(path.join(root, '.claude', 'skills', 'sin-copia')), 'sin copia de Codex no se borra');
  assert.deepEqual(r.problemas.length, 1, 'queda avisado el caso sin copia');
  for (const dir of ['.claude', '.agents']) assert.match(fs.readFileSync(path.join(root, dir, 'skills', 'full-output-enforcement', 'SKILL.md'), 'utf8'), /disable-model-invocation: true/);
  assert.ok(graphifyAjustada(path.join(root, '.claude', 'skills', 'graphify', 'SKILL.md')));
  assert.ok(graphifyAjustada(path.join(root, '.codex', 'skills', 'graphify', 'SKILL.md')));
  assert.equal(revisarSkills(root).problemas.length, 1, 'después de arreglar solo queda el caso sin copia');
  fs.rmSync(root, { recursive: true, force: true });
});

test('skills-revisar: el kit real está como lo quiere su política', () => {
  assert.deepEqual(revisarSkills().problemas, []);
});

test('skills-revisar: archivos locales y reemplazos de texto sobreviven a una actualización', () => {
  const root = tmp();
  escribir(path.join(root, 'config', 'skills.yaml'), [
    'archivos:',
    '  guias: [command.md]',
    'reemplazos:',
    '  guias:',
    '    - de: "Use WebFetch on https://example.com/command.md"',
    '      a: "Read command.md from this folder"',
    '  dashboards:',
    '    - de: "${CLAUDE_PLUGIN_ROOT}/.claude/skills/dashboards/"',
    '      a: ".agents/skills/dashboards/"',
    '',
  ].join('\n'));
  escribir(path.join(root, 'config', 'skills-archivos', 'guias', 'command.md'), '# reglas\n- regla 1\n');
  // Como la deja `npx skills update`: sin el archivo local y con el texto original.
  for (const dir of ['.claude', '.agents']) escribir(path.join(root, dir, 'skills', 'guias', 'SKILL.md'), '---\nname: guias\n---\n\nUse WebFetch on https://example.com/command.md\n');
  escribir(path.join(root, '.agents', 'skills', 'dashboards', 'SKILL.md'), '---\nname: dashboards\n---\n\npython "${CLAUDE_PLUGIN_ROOT}/.claude/skills/dashboards/scripts/search.py" "x"\n');

  assert.equal(revisarSkills(root).problemas.length, 5); // 2 archivos + 2 reemplazos en guias + 1 en dashboards
  revisarSkills(root, { arreglar: true });
  for (const dir of ['.claude', '.agents']) {
    assert.equal(fs.readFileSync(path.join(root, dir, 'skills', 'guias', 'command.md'), 'utf8'), '# reglas\n- regla 1\n');
    const t = fs.readFileSync(path.join(root, dir, 'skills', 'guias', 'SKILL.md'), 'utf8');
    assert.match(t, /Read command\.md from this folder/);
    assert.doesNotMatch(t, /WebFetch|https:/);
  }
  assert.match(fs.readFileSync(path.join(root, '.agents', 'skills', 'dashboards', 'SKILL.md'), 'utf8'), /python "\.agents\/skills\/dashboards\/scripts\/search\.py"/);
  assert.deepEqual(revisarSkills(root).problemas, []);
  const antes = fs.readFileSync(path.join(root, '.claude', 'skills', 'guias', 'SKILL.md'), 'utf8');
  revisarSkills(root, { arreglar: true });
  assert.equal(fs.readFileSync(path.join(root, '.claude', 'skills', 'guias', 'SKILL.md'), 'utf8'), antes, 'idempotente');
  // Un command.md tocado a mano vuelve a la copia buena.
  fs.writeFileSync(path.join(root, '.agents', 'skills', 'guias', 'command.md'), 'otra cosa');
  assert.equal(revisarSkills(root).problemas.length, 1);
  fs.rmSync(root, { recursive: true, force: true });
});

test('skills-revisar: reemplazos_comunes aplica el mismo par a varias skills y se suma a los propios', () => {
  const root = tmp();
  escribir(path.join(root, 'config', 'skills.yaml'), [
    'reemplazos:',
    '  uno:',
    '    - de: "Max.max("',
    '      a: "Math.max("',
    'reemplazos_comunes:',
    '  - skills: [uno, dos, falta]',
    '    de: "respond only with:"',
    '    a: "only in an interactive chat, greet with:"',
    '',
  ].join('\n'));
  for (const s of ['uno', 'dos']) escribir(path.join(root, '.claude', 'skills', s, 'SKILL.md'), `---\nname: ${s}\n---\n\nrespond only with:\nMax.max(1, 2)\n`);
  assert.equal(revisarSkills(root).problemas.length, 2); // uno: 2 pares en un archivo; dos: 1; falta no existe
  revisarSkills(root, { arreglar: true });
  const uno = fs.readFileSync(path.join(root, '.claude', 'skills', 'uno', 'SKILL.md'), 'utf8');
  const dos = fs.readFileSync(path.join(root, '.claude', 'skills', 'dos', 'SKILL.md'), 'utf8');
  assert.match(uno, /only in an interactive chat, greet with:\nMath\.max\(1, 2\)/);
  assert.match(dos, /only in an interactive chat, greet with:\nMax\.max\(1, 2\)/, 'a dos solo le toca el común');
  assert.deepEqual(revisarSkills(root).problemas, []);
  fs.rmSync(root, { recursive: true, force: true });
});
