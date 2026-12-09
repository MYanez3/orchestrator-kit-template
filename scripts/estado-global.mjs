#!/usr/bin/env node
// Arma el JSON multiproyecto (spec panel-multiproyecto R1 + R3) para publicar y /api/estado.
//
//   node scripts/estado-global.mjs
//   node scripts/estado-global.mjs --salida estado-global.json
//   node scripts/estado-global.mjs --root <kit>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildState } from './build-state.mjs';
import { auditarTextoPublicable } from './build-web.mjs';
import { KIT_ROOT, parseArgs, readYamlFile, rel, writeAtomic } from './lib/kit.mjs';
import { tokensDeProyecto } from './lib/tokens.mjs';

const REGISTRO = 'config/proyectos.yaml';

const tokensVacios = () => ({
  total: 0,
  nuevos: 0,
  por_ia: {
    'claude-code': { entrada: 0, cache_lectura: 0, cache_escritura: 0, salida: 0, total: 0, nuevos: 0 },
    codex: { entrada: 0, cache_lectura: 0, cache_escritura: 0, salida: 0, total: 0, nuevos: 0 },
    cursor: { entrada: 0, cache_lectura: 0, cache_escritura: 0, salida: 0, total: 0, nuevos: 0 },
  },
});

export function leerRegistro(root) {
  const file = path.join(root, REGISTRO);
  if (!fs.existsSync(file)) throw new Error(`falta ${REGISTRO}`);
  const data = readYamlFile(file);
  const lista = data?.proyectos;
  if (!Array.isArray(lista) || !lista.length) throw new Error(`${REGISTRO} debe listar al menos un proyecto en "proyectos"`);
  return lista.map((p, i) => {
    const id = String(p?.id ?? '').trim();
    const nombre = String(p?.nombre ?? '').trim();
    const ruta = String(p?.ruta ?? '').trim();
    if (!/^[a-z0-9-]+$/.test(id) || !nombre || !ruta) throw new Error(`${REGISTRO}: proyecto ${i + 1} necesita id válido, nombre y ruta`);
    return { id, nombre, ruta };
  });
}

function estadoSinPresupuesto(state) {
  const { presupuesto: _p, ...rest } = state;
  return rest;
}

/**
 * @param {string} root Raíz del kit (donde está config/proyectos.yaml).
 * @param {{ buildState?: typeof buildState, tokensDeProyecto?: typeof tokensDeProyecto }} deps
 */
export function estadoGlobal(root = KIT_ROOT, deps = {}) {
  const build = deps.buildState ?? buildState;
  const tokensFn = deps.tokensDeProyecto ?? tokensDeProyecto;

  const kit = build(root);
  const presupuesto = kit.presupuesto;
  const entradas = leerRegistro(root);

  const proyectos = entradas.map(({ id, nombre, ruta }) => {
    const abs = path.resolve(root, ruta);
    const rutaRel = rel(root, abs) || '.';
    if (!fs.existsSync(abs)) {
      return {
        id,
        nombre,
        estado: null,
        error: `no se encontró el proyecto en la ruta relativa "${rutaRel}"`,
        tokens: tokensVacios(),
      };
    }
    const estado = estadoSinPresupuesto(build(abs));
    estado.codigo = {
      ...estado.codigo,
      html: fs.existsSync(path.join(abs, 'graphify-out', 'graph.html')) ? `api/grafo/${id}` : null,
    };
    let tokens;
    try {
      tokens = tokensFn(abs, deps.tokensOpts ?? {});
    } catch {
      tokens = tokensVacios();
    }
    return { id, nombre, estado, tokens };
  });

  const json = {
    version: 1,
    generado: new Date().toISOString(),
    presupuesto,
    proyectos,
  };

  const problemas = auditarTextoPublicable(JSON.stringify(json), 'estado global', { rutasAbsolutas: true });
  if (problemas.length) {
    throw new Error(`estado global no pasó auditoría:\n${problemas.map((p) => `  - ${p}`).join('\n')}`);
  }
  return json;
}

export function auditarEstadoGlobal(json) {
  return auditarTextoPublicable(JSON.stringify(json), 'estado global', { rutasAbsolutas: true });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const root = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
  try {
    const json = estadoGlobal(root);
    const text = `${JSON.stringify(json, null, 2)}\n`;
    if (args.salida) writeAtomic(path.resolve(String(args.salida)), text);
    else process.stdout.write(text);
  } catch (e) {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  }
}
