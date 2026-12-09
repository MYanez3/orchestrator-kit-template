#!/usr/bin/env node
// Publica el estado auditado en KV. Las credenciales nunca salen de ~/.orq.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { auditarTextoPublicable, conEstiloMobile } from './build-web.mjs';
import { estadoGlobal, leerRegistro } from './estado-global.mjs';
import { KIT_ROOT, parseArgs, readYamlFile, writeAtomic } from './lib/kit.mjs';

export const TOPE_DIARIO = 450;
const ORQ_DIR = path.join(os.homedir(), '.orq');

function canonico(value) {
  if (Array.isArray(value)) return value.map(canonico);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort()
      .filter((key) => key !== 'generado').map((key) => [key, canonico(value[key])]));
  }
  return value;
}

export const hashEstado = (json) => createHash('sha256').update(JSON.stringify(canonico(json))).digest('hex');

export function leerPublicarCadaS(root = KIT_ROOT) {
  const file = path.join(root, 'config', 'despacho.yaml');
  if (!fs.existsSync(file)) return 180;
  const n = Number(readYamlFile(file)?.publicar_cada_s);
  return Number.isFinite(n) && n > 0 ? Math.max(1, n) : 180;
}

function leerContador(file, dia) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    if (e.code === 'ENOENT') return { dia, escrituras: 0, hash: null, destino: null };
    throw new Error('contador inválido'); // Fallar cerrado: no reiniciar la cuota por corrupción.
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data?.dia) || !Number.isSafeInteger(data.escrituras) || data.escrituras < 0) {
    throw new Error('contador inválido');
  }
  // No reiniciar si el reloj retrocedió.
  return data.dia < dia ? { ...data, dia, escrituras: 0 } : data;
}

export async function publicarUnaVez({
  root = KIT_ROOT, orqDir = ORQ_DIR, seco = false,
  construir = estadoGlobal, fetchFn = globalThis.fetch,
  ahora = () => new Date(), log = console.log,
} = {}) {
  let cred;
  try {
    cred = JSON.parse(fs.readFileSync(path.join(orqDir, 'cloudflare.json'), 'utf8'));
    if (!['account_id', 'namespace_id', 'token'].every((k) => typeof cred?.[k] === 'string' && cred[k].trim())) throw new Error();
  } catch {
    log('Publicador: falta ~/.orq/cloudflare.json o su configuración es inválida; no se publica.');
    return { estado: 'sin-credenciales' };
  }

  const file = path.join(orqDir, 'publicar.json');
  const lock = `${file}.lock`;
  let fd;
  try {
    if (!seco) {
      try { fd = fs.openSync(lock, 'wx'); }
      catch (e) {
        if (e.code === 'EEXIST') return { estado: 'ocupado' };
        throw e;
      }
    }
    const fecha = ahora();
    const contador = leerContador(file, fecha.toISOString().slice(0, 10));
    // --seco tampoco escribe la caché del lector de tokens.
    const json = construir(root, seco ? { tokensOpts: { cache: false } } : {});
    const hash = hashEstado(json);
    const destino = hashEstado([cred.account_id, cred.namespace_id]);
    const pendientes = [];
    if (contador.hash !== hash || contador.destino !== destino) {
      pendientes.push({ key: 'estado-global', body: JSON.stringify(json), hash, tipo: 'application/json' });
    }
    const registro = fs.existsSync(path.join(root, 'config', 'proyectos.yaml')) ? leerRegistro(root) : [];
    for (const { id, ruta } of registro) {
      const graphFile = path.resolve(root, ruta, 'graphify-out', 'graph.html');
      if (!fs.existsSync(graphFile)) continue;
      try {
        const body = conEstiloMobile(fs.readFileSync(graphFile, 'utf8'));
        const problemas = auditarTextoPublicable(body, `grafo:${id}`, { rutasAbsolutas: true });
        if (problemas.length) {
          log(`Publicador: grafo:${id} no pasó la auditoría; se omite (${problemas.join('; ')}).`);
          continue;
        }
        const graphHash = createHash('sha256').update(body).digest('hex');
        const previo = contador.grafos?.[id];
        if (previo?.hash !== graphHash || previo?.destino !== destino) {
          pendientes.push({ key: `grafo:${id}`, id, body, hash: graphHash, tipo: 'text/html; charset=utf-8' });
        }
      } catch {
        log(`Publicador: no se pudo leer grafo:${id}; se omite.`);
      }
    }
    if (!pendientes.length) return { estado: 'sin-cambios' };
    let resultado = seco ? 'seco' : 'publicado';
    for (const item of pendientes) {
      if (contador.escrituras >= TOPE_DIARIO) {
        log('Publicador: alcanzado el tope de 450 intentos de escritura por día UTC.');
        return { estado: 'tope' };
      }
      if (seco) {
        log(`Publicador [seco]: subiría ${item.key} (${Buffer.byteLength(item.body)} bytes), hash ${item.hash}, intento ${contador.escrituras + 1}/450.`);
        contador.escrituras++;
        continue;
      }
      // Reservar ANTES del PUT: un timeout puede haber escrito en Cloudflare.
      contador.escrituras++;
      writeAtomic(file, `${JSON.stringify(contador, null, 2)}\n`);
      try {
        const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cred.account_id)}/storage/kv/namespaces/${encodeURIComponent(cred.namespace_id)}/values/${encodeURIComponent(item.key)}`;
        const response = await fetchFn(url, {
          method: 'PUT', headers: { Authorization: `Bearer ${cred.token}`, 'Content-Type': item.tipo },
          body: item.body, redirect: 'error', signal: AbortSignal.timeout(30_000),
        });
        const result = response.ok ? await response.json() : null;
        if (!response.ok || result?.success !== true) throw new Error();
        if (item.id) {
          contador.grafos = { ...contador.grafos, [item.id]: { hash: item.hash, destino } };
        } else {
          contador.hash = hash;
          contador.destino = destino;
        }
        writeAtomic(file, `${JSON.stringify(contador, null, 2)}\n`);
        log(`Publicador: ${item.key} publicado (${contador.escrituras}/450 intentos hoy UTC).`);
      } catch {
        // No loguear cuerpos remotos ni excepciones: pueden contener el token.
        log(`Publicador: no se pudo publicar ${item.key}; se reintentará en la próxima corrida.`);
        resultado = 'error';
      }
    }
    return { estado: resultado, hash };
  } catch {
    log('Publicador: no se pudo publicar; revisá la configuración, el contador y la conexión.');
    return { estado: 'error' };
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
      fs.rmSync(lock, { force: true });
    }
  }
}

// Corridas secuenciales: nunca superponer un PUT lento con el siguiente tick.
export async function vigilarPublicacion({ root = KIT_ROOT, publicar = publicarUnaVez, programar = setTimeout, ...opts } = {}) {
  await publicar({ root, ...opts });
  return programar(() => {
    vigilarPublicacion({ root, publicar, programar, ...opts }).catch(() => console.error('Publicador: falló el vigilante.'));
  }, leerPublicarCadaS(root) * 1000);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const opts = { root: args.root ? path.resolve(String(args.root)) : KIT_ROOT, seco: Boolean(args.seco) };
  if (args.watch) {
    vigilarPublicacion(opts).catch(() => { console.error('Publicador: falló el vigilante.'); process.exitCode = 1; });
  } else {
    const result = await publicarUnaVez(opts);
    if (result.estado === 'error') process.exitCode = 1;
  }
}
