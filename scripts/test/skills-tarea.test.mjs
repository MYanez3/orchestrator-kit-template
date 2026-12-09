import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildState } from '../build-state.mjs';
import { prompt } from '../despachar.mjs';
import { carpetaSkill, skillsPorTipo, skillsUsadas } from '../lib/skills-tarea.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'okit-skt-'));
const escribir = (f, t) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, t);
};
const skill = (root, dir, s) => escribir(path.join(root, dir, 'skills', s, 'SKILL.md'), `---\nname: ${s}\ndescription: x\n---\n`);

// Eventos con la forma real de cada registro (vista en logs/ de otro proyecto y del kit).
const codexCmd = (command, salida = '') => JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command, aggregated_output: salida } });
const cursorRead = (p, resultado = '') => JSON.stringify({ type: 'tool_call', subtype: 'completed', tool_call: { readToolCall: { args: { path: p }, result: { success: { content: resultado } } } } });
const claudeUsa = (name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name, input }] } });
const claudeResultado = (content) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content }] } });

test('skills de una tarea: detecta el uso en los registros de Codex, Cursor y Claude', () => {
  const registro = [
    codexCmd('powershell -Command \'Get-Content AGENTS.md; Get-Content .agents\\skills\\animate\\SKILL.md\''),
    cursorRead('E:\\wt\\.agents\\skills\\test-driven-development\\SKILL.md'),
    claudeUsa('Skill', { skill: 'web-design-guidelines' }),
    claudeUsa('Read', { file_path: 'E:\\wt\\.claude\\skills\\minimalist-ui\\SKILL.md' }),
    'ERROR rmcp::transport::worker: línea suelta que no es JSON',
  ].join('\n');
  const todas = ['animate', 'test-driven-development', 'web-design-guidelines', 'minimalist-ui', 'review-animations'];
  assert.deepEqual(skillsUsadas(registro, todas), todas.slice(0, 4));
  assert.deepEqual(skillsUsadas(registro, ['anim', 'animate-expo']), [], 'un nombre parecido no cuenta');
});

test('skills de una tarea: leer un archivo que nombra la ruta de una skill no cuenta como usarla', () => {
  // La tarea (o AGENTS.md) menciona .agents/skills/postular/SKILL.md y la IA la lee: eso aparece en la SALIDA.
  const texto = 'Criterio: crear .agents/skills/postular/SKILL.md siguiendo .claude/skills/animate/SKILL.md';
  const registro = [
    codexCmd('Get-Content tasks/T-021-crear-la-skill-postular.md', texto),
    cursorRead('E:\\wt\\tasks\\T-021.md', texto),
    claudeResultado(texto),
  ].join('\n');
  assert.deepEqual(skillsUsadas(registro, ['postular', 'animate']), []);
});

test('skills de una tarea: el mensaje inicial del despachador las pide pero no cuenta como uso', () => {
  const tarea = { id: 'T-009', titulo: 'Pantalla', archivo: 'tasks/T-009-x.md' };
  const pedidas = [{ nombre: 'animate', carpeta: '.agents/skills/animate/' }, { nombre: 'test-driven-development', carpeta: '.agents/skills/test-driven-development/' }];
  const texto = prompt(tarea, 'codex', 'orq/T-009', pedidas);
  assert.match(texto, /animate/);
  assert.match(texto, /SKILL\.md/);
  assert.deepEqual(skillsUsadas(texto, ['animate', 'test-driven-development']), []);
  assert.doesNotMatch(prompt(tarea, 'codex', 'orq/T-009'), /SKILL\.md/, 'sin skills, el mensaje no las menciona');
});

test('skills de una tarea: carpeta según la herramienta y tabla por tipo con solo las instaladas', () => {
  const root = tmp();
  skill(root, '.claude', 'animate');
  skill(root, '.agents', 'animate');
  skill(root, '.agents', 'ui-ux-pro-max'); // solo Codex
  escribir(path.join(root, 'config', 'skills.yaml'), 'por_tipo:\n  animacion: [animate, review-animations]\n  pantalla: [ui-ux-pro-max, animate]\n');
  assert.equal(carpetaSkill(root, 'animate', 'claude-code'), '.claude/skills/animate/');
  assert.equal(carpetaSkill(root, 'ui-ux-pro-max', 'codex'), '.agents/skills/ui-ux-pro-max/');
  assert.equal(carpetaSkill(root, 'ui-ux-pro-max', 'claude-code'), null);
  const r = skillsPorTipo(root, ['animacion', 'pantalla', 'otro']);
  assert.deepEqual(r.skills, ['animate', 'ui-ux-pro-max']);
  assert.deepEqual(r.noInstaladas, ['review-animations']);
  assert.deepEqual(r.desconocidos, ['otro']);
  fs.rmSync(root, { recursive: true, force: true });
});

test('skills de una tarea: build-state las lee y avisa si una no está instalada', () => {
  const root = tmp();
  skill(root, '.claude', 'animate');
  const tarea = (id, skills) =>
    `---\nid: ${id}\ntitulo: X\nestado: pendiente\ndueño: codex\ncomplejidad: rutina\nmodelo: gpt-6.1-sol\nskills: ${skills}\n---\n\n## Criterios de aceptación\n\n- [ ] a\n`;
  escribir(path.join(root, 'tasks', 'T-001-a.md'), tarea('T-001', '[animate]'));
  escribir(path.join(root, 'tasks', 'T-002-b.md'), tarea('T-002', '[no-existe]'));
  const s = buildState(root);
  assert.deepEqual(s.tareas.find((t) => t.id === 'T-001').skills, ['animate']);
  assert.ok(s.errores.some((e) => /T-002/.test(e.archivo) && /no-existe/.test(e.error)), JSON.stringify(s.errores));
  fs.rmSync(root, { recursive: true, force: true });
});

test('skills de una tarea: new.mjs --tipo las toma de la tabla y --skills las suma', () => {
  const root = tmp();
  fs.cpSync(path.join(KIT, 'tasks', '_plantilla.md'), path.join(root, 'tasks', '_plantilla.md'));
  skill(root, '.claude', 'animate');
  skill(root, '.claude', 'test-driven-development');
  escribir(path.join(root, 'config', 'skills.yaml'), 'por_tipo:\n  animacion: [animate, review-animations]\n');
  const r = spawnSync(process.execPath, [path.join(KIT, 'scripts', 'new.mjs'), 'task', '--titulo', 'Animar el menú', '--dueño', 'codex', '--complejidad', 'rutina', '--modelo', 'gpt-6.1-sol', '--tipo', 'animacion', '--skills', 'test-driven-development', '--root', root], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /review-animations/, 'avisa la que no está instalada');
  const t = buildState(root).tareas[0];
  assert.deepEqual(t.skills, ['animate', 'test-driven-development']);
  const mal = spawnSync(process.execPath, [path.join(KIT, 'scripts', 'new.mjs'), 'task', '--titulo', 'Otra', '--dueño', 'codex', '--complejidad', 'rutina', '--modelo', 'gpt-6.1-sol', '--skills', 'no-existe', '--root', root], { encoding: 'utf8' });
  assert.notEqual(mal.status, 0, 'una skill pedida a mano que no está instalada es un error');
  fs.rmSync(root, { recursive: true, force: true });
});

// Solo en el kit (el único con config/proyectos.yaml): cada proyecto instala un subconjunto de skills y
// new.mjs ya se saltea las que no tiene.
const enElKit = fs.existsSync(path.join(KIT, 'config', 'proyectos.yaml'));
test('skills de una tarea: la tabla por tipo del kit solo nombra skills que existen en algún pack instalado', { skip: !enElKit && 'solo en el kit' }, () => {
  const { tipos, skills, noInstaladas } = skillsPorTipo(KIT, ['pantalla', 'rediseno', 'animacion', 'bug', 'logica', 'seguridad', 'revision']);
  assert.ok(tipos.length >= 7, `tipos: ${tipos}`);
  assert.deepEqual(noInstaladas, []);
  assert.ok(skills.includes('test-driven-development'));
  assert.ok(skills.includes('security-and-hardening') && skills.includes('ponytail-review'));
});
