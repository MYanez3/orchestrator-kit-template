// Repos remotos de un proyecto (config/proyecto.yaml → repos). Los usan remotos.mjs y build-state.mjs.
export const ROLES = ['principal', 'origen', 'tesis', 'otro'];
export const VISIBILIDADES = ['privado', 'publico'];
const URL_GITHUB = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+?(\.git)?\/?$/;

export function validarRepo(r) {
  const errores = [];
  if (!URL_GITHUB.test(String(r?.url ?? ''))) errores.push(`url inválida: ${r?.url} (tiene que ser https://github.com/<dueño>/<repo>)`);
  if (!ROLES.includes(r?.rol)) errores.push(`rol inválido: ${r?.rol} (${ROLES.join(', ')})`);
  if (!VISIBILIDADES.includes(r?.visibilidad)) errores.push(`visibilidad inválida: ${r?.visibilidad} (${VISIBILIDADES.join(', ')})`);
  return errores;
}
