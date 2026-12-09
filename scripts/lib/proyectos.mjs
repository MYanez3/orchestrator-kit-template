// Registro de proyectos del panel multiproyecto (config/proyectos.yaml del kit).
import fs from 'node:fs';
import path from 'node:path';
import { readYamlFile, slugify } from './kit.mjs';
import { formatScalar } from './yaml-lite.mjs';

// Agrega un proyecto al registro si su ruta no estaba. Devuelve el id usado, o null si ya estaba.
export function registrarProyecto(kitRoot, { nombre, destino }) {
  const file = path.join(kitRoot, 'config', 'proyectos.yaml');
  const ruta = path.relative(kitRoot, destino).split(path.sep).join('/') || '.';
  const actuales = fs.existsSync(file) ? (readYamlFile(file)?.proyectos ?? []) : [];
  if (actuales.some((p) => path.resolve(kitRoot, String(p.ruta)) === path.resolve(destino))) return null;
  const base = slugify(nombre) || 'proyecto';
  let id = base;
  for (let n = 2; actuales.some((p) => p.id === id); n++) id = `${base}-${n}`;
  const previo = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : 'proyectos:\n';
  const nl = previo.includes('\r\n') ? '\r\n' : '\n';
  const bloque = [`  - id: ${formatScalar(id)}`, `    nombre: ${formatScalar(nombre)}`, `    ruta: ${formatScalar(ruta)}`].join(nl);
  fs.writeFileSync(file, `${previo.replace(/\s*$/, '')}${nl}${bloque}${nl}`, 'utf8');
  return id;
}
