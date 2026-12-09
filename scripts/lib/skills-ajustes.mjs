// Ajustes del kit sobre skills que instalan herramientas de terceros (graphify install, npx skills update).
// Los usan scripts/graphify-setup.mjs y scripts/skills-revisar.mjs, y se pueden probar sin correr esas herramientas.
import fs from 'node:fs';
import path from 'node:path';

const DISABLE = /^disable-model-invocation:\s*true\s*$/m;

function editar(file, fn) {
  if (!fs.existsSync(file)) return false;
  const original = fs.readFileSync(file, 'utf8');
  const crlf = original.includes('\r\n');
  const nuevo = fn(original.replace(/\r\n/g, '\n'));
  const final = crlf ? nuevo.replace(/\n/g, '\r\n') : nuevo;
  if (final !== original) fs.writeFileSync(file, final, 'utf8');
  return true;
}

export const soloAPedido = (file) => fs.existsSync(file) && DISABLE.test(fs.readFileSync(file, 'utf8'));

// Que la skill se use solo cuando el humano la pide (/nombre o $nombre), no sola por su descripción.
export function marcarSoloAPedido(file) {
  return editar(file, (t) => (DISABLE.test(t) ? t : t.replace(/^---\n/, '---\ndisable-model-invocation: true\n')));
}

// ---------- graphify ----------

// .claude/skills la lee Claude Code; .codex/skills la lee Cursor (carpeta heredada; Codex lee .agents/skills).
export const graphifySkills = (root) => [
  path.join(root, '.claude', 'skills', 'graphify', 'SKILL.md'),
  path.join(root, '.codex', 'skills', 'graphify', 'SKILL.md'),
];
export const GRAPHIFY_DESCRIPCION = 'Grafo del código con Graphify, solo cuando el humano escribe /graphify. En este kit va siempre en modo solo código (regla 8 de AGENTS.md).';
const MARCA_AVISO = 'Regla 8 de AGENTS.md (orchestrator-kit)';
const AVISO = `> **${MARCA_AVISO}.** Acá Graphify va solo en modo código: \`graphify query/path/explain\` y \`graphify update .\`.
> Prohibido sin OK del humano: \`/graphify\` sobre docs, \`--mode deep\`, \`graphify extract\` sin \`--code-only\`, \`label\` y \`add\`, porque gastan tokens del plan o de una API.
> Nunca indexar \`private/\` ni \`seguro/\`. Si lo que sigue ofrece esos modos, no los uses sin pedir permiso.`;

// La skill pesa ~44 KB y su descripción original invita a usarla ante cualquier pregunta de código.
export function ajustarGraphify(file) {
  return editar(file, (t) => {
    let s = DISABLE.test(t) ? t : t.replace(/^---\n/, '---\ndisable-model-invocation: true\n');
    s = s.replace(/^description:.*$/m, `description: ${JSON.stringify(GRAPHIFY_DESCRIPCION)}`);
    if (!s.includes(MARCA_AVISO)) s = s.replace(/^(---\n[\s\S]*?\n---\n)/, `$1\n${AVISO}\n`);
    return s;
  });
}

export function graphifyAjustada(file) {
  if (!fs.existsSync(file)) return false;
  const t = fs.readFileSync(file, 'utf8');
  return DISABLE.test(t) && t.includes(GRAPHIFY_DESCRIPCION) && t.includes(MARCA_AVISO);
}

// ---------- reemplazos de texto (config/skills.yaml → reemplazos) ----------

// Cuántos "de" siguen en el archivo (0 = ajustado). Cada "a" no debe contener su "de" (si no, no termina nunca).
export function reemplazosPendientes(file, pares = []) {
  if (!fs.existsSync(file)) return 0;
  const t = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  return pares.filter(({ de }) => de && t.includes(de)).length;
}

export function aplicarReemplazos(file, pares = []) {
  return editar(file, (t) => pares.reduce((s, { de, a }) => (de && !String(a ?? '').includes(de) ? s.split(de).join(a ?? '') : s), t));
}
