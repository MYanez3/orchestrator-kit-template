// Chequeos del despachador antes de integrar una rama: dependencias nuevas y codificación del texto.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SECCIONES = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

// Paquetes agregados o con versión cambiada entre dos package.json (objetos ya parseados).
export function dependenciasNuevas(antes = {}, despues = {}) {
  const out = [];
  for (const s of SECCIONES) {
    for (const [nombre, version] of Object.entries(despues?.[s] ?? {})) {
      if (antes?.[s]?.[nombre] !== version) out.push(`${nombre}@${version}`);
    }
  }
  return out;
}

// ---------- Manifiestos de dependencias en cualquier carpeta (K-001) ----------

const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|poetry\.lock|uv\.lock|Pipfile\.lock)$/;
const REQUIREMENTS = /(^|\/)requirements[^/]*\.txt$/;
const TOML_DEPS = /(^|\/)(pyproject\.toml|Pipfile)$/;

const sinComentario = (l) => l.replace(/\s+#.*$/, '').trim();
const cadenas = (l) => [...l.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => (m[1] ?? m[2]).trim()).filter(Boolean);

// Dependencias declaradas en un pyproject.toml o un Pipfile, sin un parser de TOML completo:
// arrays de dependencies/requires (PEP 621, build-system, uv), tablas de extras y grupos (cualquier clave con un array)
// y tablas de poetry/Pipfile (`nombre = versión`). Conservador: ante la duda, algo de más se lista.
function depsToml(texto) {
  const out = new Set();
  let tabla = '';
  let enArray = false;
  for (const cruda of String(texto).split(/\r?\n/)) {
    const l = sinComentario(cruda);
    if (!l || l.startsWith('#')) continue;
    if (enArray) {
      cadenas(l).forEach((c) => out.add(c));
      if (l.replace(/"[^"]*"|'[^']*'/g, '').includes(']')) enArray = false;
      continue;
    }
    const cabecera = l.match(/^\[\[?\s*([^\]]+?)\s*\]\]?$/);
    if (cabecera) {
      tabla = cabecera[1].replace(/["']/g, '');
      continue;
    }
    const kv = l.match(/^([A-Za-z0-9_.\-"']+)\s*=\s*(.*)$/);
    if (!kv) continue;
    const clave = kv[1].replace(/["']/g, '');
    const valor = kv[2];
    const tablaDeGrupos = /(^|\.)(optional-dependencies|dependency-groups)$/.test(tabla);
    const tablaDeNombres = /(^|\.)(dependencies|dev-dependencies|packages|dev-packages)$/.test(tabla);
    if (valor.startsWith('[') && (tablaDeGrupos || /^(dependencies|dev-dependencies|requires)$/.test(clave))) {
      cadenas(valor).forEach((c) => out.add(c));
      if (!valor.replace(/"[^"]*"|'[^']*'/g, '').includes(']')) enArray = true;
    } else if (tablaDeNombres && !tablaDeGrupos) {
      out.add(`${clave} = ${valor}`);
    }
  }
  return out;
}

const depsRequirements = (texto) => new Set(String(texto).split(/\r?\n/).map(sinComentario).filter((l) => l && !l.startsWith('#')));

// Dependencias nuevas que trae una rama, mirando todos los manifiestos que cambió (no solo el package.json de la raíz).
// `leer(ref, rel)` devuelve el contenido del archivo en 'HEAD' o en la rama ('rama'), o null si no existe.
// Devuelve { nuevas, raiz, aMano }: raiz = cambió el package.json o el lock de la raíz (los instala el despachador);
// aMano = carpetas con dependencias que el despachador no instala (subcarpetas, Python).
export function revisarDependencias(relativos, leer) {
  const nuevas = [];
  const aMano = new Set();
  const carpeta = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
  const anotar = (rel, lista) => {
    if (!lista.length) return;
    const dir = carpeta(rel);
    const esRaizNpm = dir === '' && /^(package\.json|package-lock\.json)$/.test(rel);
    nuevas.push(...(esRaizNpm && rel === 'package.json' ? lista : lista.map((d) => `${d} (${rel})`)));
    if (!esRaizNpm) aMano.add(dir || '.');
  };
  for (const rel of relativos) {
    if (/(^|\/)node_modules\//.test(rel)) continue;
    if (/(^|\/)package\.json$/.test(rel)) {
      const parse = (t) => {
        try {
          return t ? JSON.parse(t) : {};
        } catch {
          return {};
        }
      };
      anotar(rel, dependenciasNuevas(parse(leer('HEAD', rel)), parse(leer('rama', rel))));
    } else if (LOCKFILE.test(rel)) {
      // Las IAs no instalan: un lockfile cambiado en una rama siempre lo mira el humano.
      anotar(rel, ['lockfile cambiado']);
    } else if (TOML_DEPS.test(rel) || REQUIREMENTS.test(rel)) {
      const extraer = TOML_DEPS.test(rel) ? depsToml : depsRequirements;
      const antes = extraer(leer('HEAD', rel) ?? '');
      anotar(rel, [...extraer(leer('rama', rel) ?? '')].filter((d) => !antes.has(d)));
    }
  }
  const raiz = relativos.some((f) => f === 'package.json' || f === 'package-lock.json');
  return { nuevas, raiz, aMano: [...aMano].sort() };
}

// ---------- BOM y "mojibake" (UTF-8 leído como Windows-1252, típico de PowerShell 5.1) ----------

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
export const MOJIBAKE = /Ã[\u0080-¿]|Â[\u0080-¿]|â€/;

// Windows-1252 en 0x80–0x9F (los huecos quedan como el control del mismo número).
const CP1252 = [0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178];
const A_BYTE = new Map(CP1252.map((cp, i) => [cp, 0x80 + i]));

// Deshace la doble codificación de una línea. Devuelve null si no se puede hacer sin perder nada.
function repararLinea(linea) {
  const bytes = [];
  for (const ch of linea) {
    const cp = ch.codePointAt(0);
    const b = cp < 0x80 || (cp >= 0xa0 && cp <= 0xff) ? cp : A_BYTE.get(cp);
    if (b === undefined) return null; // un carácter que no vino de Windows-1252: no se toca
    bytes.push(b);
  }
  try {
    const texto = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
    return MOJIBAKE.test(texto) ? null : texto;
  } catch {
    return null;
  }
}

const esBinario = (buf) => buf.subarray(0, 8000).includes(0);

/**
 * Revisa un archivo de texto que la rama agregó o cambió.
 * @param {Buffer} buf contenido nuevo
 * @param {Buffer|null} previo contenido en main (null si es nuevo): el mojibake que ya estaba no se toca
 * @returns {{ texto: Buffer|null, bom: boolean, reparadas: number, sinReparar: number }}
 *   texto: el contenido corregido si hubo algo para corregir; null si no hay cambios
 */
export function revisarCodificacion(buf, previo = null) {
  if (esBinario(buf)) return { texto: null, bom: false, reparadas: 0, sinReparar: 0 };
  const bom = buf.subarray(0, 3).equals(BOM);
  let s = (bom ? buf.subarray(3) : buf).toString('utf8');
  let reparadas = 0;
  let sinReparar = 0;
  const yaEstaba = previo && !esBinario(previo) && MOJIBAKE.test(previo.toString('utf8'));
  if (!yaEstaba && MOJIBAKE.test(s)) {
    s = s
      .split('\n')
      .map((l) => {
        if (!MOJIBAKE.test(l)) return l;
        const r = repararLinea(l);
        if (r === null) {
          sinReparar++;
          return l;
        }
        reparadas++;
        return r;
      })
      .join('\n');
  }
  return { texto: bom || reparadas ? Buffer.from(s, 'utf8') : null, bom, reparadas, sinReparar };
}

// ---------- node_modules en los worktrees ----------
// Los worktrees no traen node_modules (git no lo guarda): se enlaza el del repo principal con una
// junction (no pide permisos de administrador en Windows). Siempre se desenlaza antes de borrar un
// worktree, para que el borrado nunca entre al node_modules real.

export function enlazarNodeModules(root, dir) {
  const origen = path.join(root, 'node_modules');
  const destino = path.join(dir, 'node_modules');
  if (!fs.existsSync(origen) || fs.existsSync(destino)) return false;
  // Git ve la junction como archivo: "node_modules/" del .gitignore no la cubre. Se excluye sin barra.
  const comun = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: dir, encoding: 'utf8' }).stdout.trim();
  if (comun) {
    const exclude = path.resolve(dir, comun, 'info', 'exclude');
    const actual = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
    if (!/^\/?node_modules$/m.test(actual)) {
      fs.mkdirSync(path.dirname(exclude), { recursive: true });
      fs.appendFileSync(exclude, `${actual && !actual.endsWith('\n') ? '\n' : ''}/node_modules\n`);
    }
  }
  fs.symlinkSync(origen, destino, 'junction');
  return true;
}

export function desenlazarNodeModules(dir) {
  const destino = path.join(dir, 'node_modules');
  let st;
  try {
    st = fs.lstatSync(destino);
  } catch {
    return false;
  }
  if (!st.isSymbolicLink()) return false; // una carpeta real (la IA instaló algo): la borra git con el worktree
  try {
    fs.unlinkSync(destino);
  } catch {
    fs.rmdirSync(destino); // junctions en algunas versiones de Windows
  }
  return true;
}

// ---------- node_modules en subcarpetas (K-003) ----------
// Un proyecto puede tener sus dependencias en una subcarpeta (web/node_modules). Si el despachador no las enlaza,
// la IA se arma su propio enlace; y si al borrar el worktree alguien recorre ese enlace, vacía el node_modules real.

const NO_RECORRER = new Set(['node_modules', '.git', 'private', 'seguro', 'graphify-out', 'dist', '.next', 'logs', '.orq-worktrees']);

// Carpetas del repo principal (relativas, '' = raíz) con package.json y un node_modules de verdad. Hasta 3 niveles.
export function carpetasConDependencias(root, prof = 3) {
  const out = [];
  const visitar = (rel, nivel) => {
    const abs = path.join(root, rel);
    const nm = path.join(abs, 'node_modules');
    if (fs.existsSync(path.join(abs, 'package.json')) && fs.existsSync(nm) && !fs.lstatSync(nm).isSymbolicLink()) out.push(rel);
    if (nivel >= prof) return;
    let ents = [];
    try {
      ents = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) if (e.isDirectory() && !NO_RECORRER.has(e.name) && !e.name.startsWith('.')) visitar(path.join(rel, e.name), nivel + 1);
  };
  visitar('', 0);
  return out;
}

// ---------- pnpm: node_modules real en el worktree (K-005, K-006, K-007) ----------
// Turbopack (Next 16) rechaza un node_modules que apunta fuera del proyecto: "Symlink [project]/node_modules is
// invalid, it points out of the filesystem root". Si el del repo principal lo armó pnpm, en el worktree se instala
// con --offline --frozen-lockfile: hardlinks desde el store (sin red, sin copiar, sin tocar el real), en segundos.

// Versión de pnpm que armó el node_modules de esa carpeta del repo principal, o null si no fue pnpm.
export function pnpmDe(root, rel) {
  const modulos = path.join(root, rel, 'node_modules', '.modules.yaml');
  if (!fs.existsSync(modulos) || !fs.existsSync(path.join(root, rel, 'pnpm-lock.yaml'))) return null;
  return fs.readFileSync(modulos, 'utf8').match(/^packageManager:\s*['"]?pnpm@(\d[\w.+-]*)/m)?.[1] ?? null;
}

// Sin red (corepack no baja nada) y sin pipes (la salida va al log; un proceso que quede vivo no frena, K-004).
function instalarConPnpm(version, cwd, logFile) {
  const env = { ...process.env, COREPACK_ENABLE_NETWORK: '0', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', CI: '1' };
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const fd = fs.openSync(logFile, 'a');
  try {
    for (const cmd of [`corepack pnpm@${version}`, 'pnpm']) {
      fs.writeSync(fd, `\n$ ${cmd} install --offline --frozen-lockfile   (${cwd})\n`);
      const r = spawnSync(`${cmd} install --offline --frozen-lockfile`, { cwd, env, shell: true, stdio: ['ignore', fd, fd], timeout: 10 * 60_000, windowsHide: true });
      if (r.status === 0) return true;
    }
    return false;
  } finally {
    fs.closeSync(fd);
  }
}

// Prepara cada node_modules del repo principal en el mismo lugar del worktree: instalado con pnpm si se puede,
// si no, enlazado. Devuelve [{ carpeta, modo: 'pnpm' | 'enlace' }].
export function enlazarDependencias(root, dir, { logFile = path.join(root, 'logs', `${path.basename(dir)}-dependencias.log`) } = {}) {
  const hechas = [];
  for (const rel of carpetasConDependencias(root)) {
    const destino = path.join(dir, rel, 'node_modules');
    if (!fs.existsSync(path.join(dir, rel)) || fs.existsSync(destino)) continue;
    excluirDeGit(dir, 'node_modules'); // real o enlace, nunca entra a un commit
    const carpeta = rel.split(path.sep).join('/') || '.';
    const version = pnpmDe(root, rel);
    if (version && fs.existsSync(path.join(dir, rel, 'pnpm-lock.yaml')) && instalarConPnpm(version, path.join(dir, rel), logFile)) {
      hechas.push({ carpeta, modo: 'pnpm' });
      continue;
    }
    if (fs.existsSync(destino)) {
      desenlazarTodo(destino); // lo que haya dejado una instalación a medias, sin entrar a sus enlaces
      fs.rmSync(destino, { recursive: true, force: true });
    }
    fs.symlinkSync(path.join(root, rel, 'node_modules'), destino, 'junction');
    hechas.push({ carpeta, modo: 'enlace' });
  }
  return hechas;
}

// Git ve un enlace como archivo: "node_modules/" del .gitignore no lo cubre. Se excluye sin barras (cualquier nivel).
function excluirDeGit(dir, patron) {
  const comun = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: dir, encoding: 'utf8' }).stdout.trim();
  if (!comun) return;
  const exclude = path.resolve(dir, comun, 'info', 'exclude');
  const actual = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
  if (new RegExp(`^${patron}$`, 'm').test(actual)) return;
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  fs.appendFileSync(exclude, `${actual && !actual.endsWith('\n') ? '\n' : ''}${patron}\n`);
}

// Saca TODOS los enlaces (symlinks y junctions) que haya dentro del worktree, sin recorrerlos, sean de quien sean
// (del despachador o de la IA). Se llama siempre antes de borrar un worktree. Devuelve cuántos sacó.
export function desenlazarTodo(dir) {
  let n = 0;
  const visitar = (abs) => {
    let ents = [];
    try {
      ents = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      const p = path.join(abs, e.name);
      let st;
      try {
        st = fs.lstatSync(p);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) {
        try {
          fs.unlinkSync(p);
        } catch {
          fs.rmdirSync(p); // junctions en algunas versiones de Windows
        }
        n++;
      } else if (st.isDirectory() && e.name !== '.git') visitar(p);
    }
  };
  visitar(dir);
  return n;
}

// Enlaces dentro del worktree que apuntan afuera de él (rutas relativas, con "/"). No se recorren.
export function enlacesHaciaAfuera(dir) {
  const out = [];
  const raiz = path.resolve(dir);
  const visitar = (abs) => {
    let ents = [];
    try {
      ents = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      const p = path.join(abs, e.name);
      let st;
      try {
        st = fs.lstatSync(p);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) {
        let destino = '';
        try {
          destino = path.resolve(path.dirname(p), fs.readlinkSync(p));
        } catch {}
        const r = path.relative(raiz, destino);
        if (!destino || r.startsWith('..') || path.isAbsolute(r)) out.push(path.relative(raiz, p).split(path.sep).join('/'));
      } else if (st.isDirectory() && e.name !== '.git' && e.name !== 'node_modules') visitar(p);
    }
  };
  visitar(raiz);
  return out;
}

// ---------- borrar worktrees sin entrar a los enlaces (K-003) ----------

// Git para Windows entra a las junctions al borrar: `git worktree remove` a mano vacía el node_modules real.
// El despachador traba cada worktree con este motivo, que git muestra si alguien intenta borrarlo así.
export const MOTIVO_BLOQUEO = 'tiene node_modules enlazado al repo principal: borralo con node scripts/limpiar.mjs, no con git worktree remove (vacía el real, K-003)';

const gitSeguro = (cwd, ...a) =>
  spawnSync('git', a, { cwd, encoding: 'utf8', timeout: 5 * 60_000, env: { ...process.env, GRAPHIFY_SKIP_HOOK: '1' } });

export function bloquearWorktree(root, dir) {
  return gitSeguro(root, 'worktree', 'lock', '--reason', MOTIVO_BLOQUEO, dir).status === 0;
}

// Primero saca TODOS los enlaces (también los que armó la IA), después destraba y borra.
export function borrarWorktree(root, dir) {
  desenlazarTodo(dir);
  gitSeguro(root, 'worktree', 'unlock', dir); // si no estaba trabado, falla sin consecuencias
  return gitSeguro(root, 'worktree', 'remove', '--force', dir).status === 0;
}
