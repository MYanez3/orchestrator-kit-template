// Qué archivos son "del kit": los copia scaffold a un proyecto nuevo y los actualiza sincronizar.
// Las carpetas se toman enteras salvo lo que filtra `incluir`.
export const ENTRADAS = [
  'AGENTS.md',
  'CLAUDE.md',
  '.gitignore',
  'package.json',
  'config/model-routing.md',
  'config/ruteo.yaml', // lo necesita el despachador
  'config/skills.yaml', // ajustes del kit sobre las skills (scripts/skills-revisar.mjs)
  'config/skills-archivos', // archivos que el kit guarda dentro de skills (p. ej. command.md de web-design-guidelines)
  'config/despacho.yaml',
  'specs/_plantilla.md',
  'tasks/_plantilla.md',
  'handoffs/_plantilla.md',
  'private/README.md',
  'config/datos.plantilla.yaml', // plantilla de datos personales (se completa en ~/.orq/datos.yaml)
  'seguro/README.md',
  '.graphifyignore',
  '.cursorignore',
  '.claude/settings.json',
  'docs',
  'scripts',
  'modules',
  'functions', // clave del panel web en Cloudflare Pages
  '.claude/skills',
  '.agents/skills', // skills para Codex y Cursor
  '.claude/references', // anexos que citan las skills (../../references/*.md)
  '.agents/references',
  'skills-lock.json',
  '.claude/launch.json',
];

// Archivos que están dentro de una carpeta del kit pero son contenido propio de cada proyecto: ni scaffold ni
// sincronizar los copian ni los tocan. En el kit son su propio mapa; en un proyecto, el del proyecto.
// scaffold lo crea desde docs/_plantilla-producto.md (T-034).
export const PROPIOS_DEL_PROYECTO = ['docs/producto.md'];

// relPath con barras normales.
export function incluir(relPath) {
  if (PROPIOS_DEL_PROYECTO.includes(relPath)) return false;
  const parts = relPath.split('/');
  if (parts.includes('node_modules') || parts.includes('.obsidian')) return false;
  if (relPath.startsWith('docs/investigacion/')) return false; // investigación propia del kit
  if (/\.(tmp|bak|graphify-bak)$/.test(relPath)) return false;
  return true;
}

// ¿relPath está dentro de alguna entrada? (archivo exacto o carpeta).
export const esDelKit = (relPath) => incluir(relPath) && ENTRADAS.some((e) => relPath === e || relPath.startsWith(`${e}/`));
