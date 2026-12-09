#!/usr/bin/env node
// Despachador: lanza solas las tareas listas a la CLI de su dueño (Codex, Cursor, Claude Code),
// cada una en su propio git worktree, respetando presupuesto, ruteo y aprobaciones.
//
//   node scripts/despachar.mjs --seco          muestra qué lanzaría, con qué modelo y por qué (no toca nada)
//   node scripts/despachar.mjs                 corre hasta vaciar la cola lista (o hasta max_tareas)
//   node scripts/despachar.mjs --una T-009     lanza solo esa tarea
//   node scripts/despachar.mjs --integrar T-009   integra una tarea que quedó esperando por dependencias nuevas
//                                                 (después de revisarlas: merge, npm ci y tests en main)
//
// Configuración: config/despacho.yaml (interruptor, topes, integración) y config/ruteo.yaml.
// El estado vive en el repo principal: las IAs lo actualizan con los scripts (ORQ_ROOT apunta acá).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildState } from './build-state.mjs';
import { limpiar } from './limpiar.mjs';
import { avisoPython, probarConCodex, pythonsBloqueados } from './lib/sandbox-codex.mjs';
import { bloquearWorktree, borrarWorktree, enlacesHaciaAfuera, enlazarDependencias, revisarCodificacion, revisarDependencias } from './lib/integracion.mjs';
import { HERRAMIENTAS, KIT_ROOT, NOMBRES, ahora, norm, parseArgs, readYamlFile, writeAtomic } from './lib/kit.mjs';
import { carpetaSkill, skillsUsadas } from './lib/skills-tarea.mjs';

const ESFUERZO_CODEX = { light: 'low', low: 'low', medium: 'medium', high: 'high', 'extra-high': 'xhigh', xhigh: 'xhigh' };
const ESFUERZO_CURSOR = { light: 'low', low: 'low', medium: 'medium', high: 'high', 'extra-high': 'xhigh', xhigh: 'xhigh' };
const MODELOS_CLAUDE = ['haiku', 'sonnet', 'opus', 'opusplan'];
const LIMITE_RE = /usage limit|rate limit|limit reached|hit your (usage )?limit|quota|too many requests|\b429\b|out of credits|limit will reset/i;

// ---------- decisiones (funciones puras, testeadas) ----------

// Dependencias de la tarea que ya están hechas pero cuya rama todavía no entró a main. Solo si la tarea está
// pendiente y todas sus dependencias están hechas: es el rato entre que la IA cierra y el despachador integra.
export function esperandoIntegracion(state, id) {
  const porId = new Map(state.tareas.map((t) => [t.id, t]));
  const t = porId.get(id);
  if (t?.estado !== 'pendiente' || !t.depende_de.length || !t.depende_de.every((d) => porId.get(d)?.estado === 'hecha')) return [];
  return t.depende_de.filter((d) => porId.get(d)?.sin_integrar);
}

// Las dependencias las resuelve build-state (dependencias_listas): "hecha" y, si pasó por el despachador, ya en main (K-008).
export function tareasListas(state) {
  const porId = new Map(state.tareas.map((t) => [t.id, t]));
  const listas = (t) => t.dependencias_listas ?? t.depende_de.every((d) => porId.get(d)?.estado === 'hecha' && !porId.get(d)?.sin_integrar);
  return state.tareas
    .filter((t) => t.estado === 'pendiente' && HERRAMIENTAS.includes(t.dueño))
    .filter(listas)
    .sort((a, b) => a.prioridad - b.prioridad || a.id.localeCompare(b.id, 'es', { numeric: true }));
}

const prohibido = (herramienta, modelo, ruteo) =>
  (ruteo.prohibidos?.[herramienta] ?? []).some((frag) => norm(modelo).includes(norm(frag)));

// Qué herramienta y modelo usar según el presupuesto (AGENTS.md regla 1: bajar, repartir o pausar).
export function decidir(tarea, presupuesto, ruteo) {
  const estado = (h) => presupuesto.herramientas?.[h]?.estado ?? 'sin-datos';
  const base = { herramienta: tarea.dueño, modelo: tarea.modelo, esfuerzo: tarea.esfuerzo ?? null, cambios: [] };
  if (prohibido(base.herramienta, base.modelo, ruteo)) {
    return { error: `el modelo "${base.modelo}" está prohibido para ${NOMBRES[base.herramienta]} (model-routing §4)` };
  }
  const e = estado(base.herramienta);
  if (e === 'aviso') {
    const escalera = ruteo.escaleras?.[base.herramienta] ?? [];
    // Sin esfuerzo explícito, Codex corre en light (config del kit): no confundirlo con el escalón más pesado.
    const esf = norm(base.esfuerzo ?? (base.herramienta === 'codex' ? 'light' : ''));
    const actual = escalera.findIndex((x) => norm(x.split('|')[0]) === norm(base.modelo) && (!x.includes('|') || norm(x.split('|')[1]) === esf));
    if (actual !== -1 && actual < escalera.length - 1) {
      const [modelo, esfuerzo] = escalera[actual + 1].split('|');
      return { ...base, modelo, esfuerzo: esfuerzo ?? base.esfuerzo, cambios: [`${NOMBRES[base.herramienta]} en aviso: bajo de ${base.modelo} a ${modelo}${esfuerzo ? ` (${esfuerzo})` : ''}`] };
    }
  }
  if (e === 'critico' || e === 'aviso') {
    const alternativas = (ruteo.opciones?.[tarea.complejidad] ?? []).filter((o) => o.herramienta !== base.herramienta);
    const libre = alternativas.find((o) => estado(o.herramienta) === 'ok') ?? (e === 'critico' ? alternativas.find((o) => estado(o.herramienta) === 'aviso') : null);
    if (libre) {
      return {
        herramienta: libre.herramienta,
        modelo: libre.modelo,
        esfuerzo: libre.esfuerzo ?? null,
        cambios: [`${NOMBRES[base.herramienta]} en ${e}: reasigno a ${NOMBRES[libre.herramienta]} (${libre.modelo})`],
      };
    }
    if (e === 'critico') {
      const reinicios = (presupuesto.herramientas?.[base.herramienta]?.ventanas ?? []).map((v) => v.proximo_reinicio).filter(Boolean).sort();
      return { pausa: true, motivo: `${NOMBRES[base.herramienta]} en crítico y sin alternativa libre`, reinicio: reinicios[0] ?? null };
    }
  }
  return base;
}

// "Composer 2.5" → "composer-2.5"; "Grok 4.7" + medium → "grok-4.7-medium". Nunca variantes fast ni Fable.
export function idModeloCursor(nombre, esfuerzo, listado) {
  const modelos = listado
    .map((l) => l.match(/^([\w.-]+)\s+-\s+(.+)$/))
    .filter(Boolean)
    .map(([, id, desc]) => ({ id, desc: norm(desc).replace(/\s+/g, ' ') }))
    .filter((m) => !/fast|fable/.test(m.id + m.desc) && m.id !== 'auto');
  const buscado = norm(nombre);
  const candidatos = modelos.filter((m) => m.desc.startsWith(buscado) || m.id === buscado);
  if (!candidatos.length) return null;
  const nivel = ESFUERZO_CURSOR[norm(esfuerzo)] ?? 'medium';
  return (candidatos.find((m) => m.id.endsWith(`-${nivel}`)) ?? candidatos.find((m) => m.desc === buscado) ?? candidatos[0]).id;
}

export const esLimiteDeCuota = (texto) => LIMITE_RE.test(texto);

// Solo las partes del log que son errores (eventos JSON de error/falla, resultados con is_error y
// líneas sueltas de stderr). Así una tarea que *habla* de "usage limit" no se confunde con una real.
export function textoDeFalla(texto) {
  const partes = [];
  for (const linea of String(texto).split(/\r?\n/)) {
    const t = linea.trim();
    if (!t) continue;
    if (!t.startsWith('{')) {
      partes.push(t);
      continue;
    }
    try {
      const e = JSON.parse(t);
      if (/error|fail/i.test(String(e.type ?? '')) || e.is_error === true || /error/i.test(String(e.subtype ?? ''))) partes.push(t);
    } catch {
      partes.push(t);
    }
  }
  return partes.slice(-40).join('\n');
}

// ---------- CLIs ----------

function ultimo(dir, filtro = () => true) {
  if (!fs.existsSync(dir)) return null;
  const items = fs.readdirSync(dir).filter(filtro).map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs }));
  return items.sort((a, b) => b.t - a.t)[0]?.n ?? null;
}

export function encontrarClis() {
  const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  const codexDir = path.join(local, 'OpenAI', 'Codex', 'bin');
  const codexHash = ultimo(codexDir, (n) => fs.existsSync(path.join(codexDir, n, 'codex.exe')));
  const cursorVers = path.join(os.homedir(), '.local', 'share', 'cursor-agent', 'versions');
  const cursorVer = ultimo(cursorVers);
  const claude = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
  return {
    codex: codexHash ? path.join(codexDir, codexHash, 'codex.exe') : null,
    cursor: cursorVer ? { node: path.join(cursorVers, cursorVer, 'node.exe'), index: path.join(cursorVers, cursorVer, 'index.js') } : null,
    'claude-code': fs.existsSync(claude) ? claude : null,
  };
}

let cacheCursor = null;
function listadoCursor(clis) {
  if (cacheCursor) return cacheCursor;
  const r = spawnSync(clis.cursor.node, [clis.cursor.index, '--list-models'], { encoding: 'utf8', env: entornoHijo(process.env, { CURSOR_INVOKED_AS: 'agent' }), cwd: os.homedir() });
  cacheCursor = (r.stdout ?? '').split(/\r?\n/);
  return cacheCursor;
}

// skills: [{ nombre, carpeta }] de la tarea. La carpeta va sin "SKILL.md" pegado: así este mensaje no cuenta como uso.
// root: el repo principal. La tarea vigente vive ahí: la copia que trae el worktree puede ser vieja si la tarea se
// reescribió y se relanzó con el worktree abierto (K-009), y editarla acá daría conflicto al integrar.
export function prompt(tarea, herramienta, rama, skills = [], root = null, avisos = []) {
  const actor = herramienta;
  const archivo = root ? path.join(root, tarea.archivo) : tarea.archivo;
  const nota = root ? ` Es la versión vigente (en el repo principal): la copia de tasks/ que haya en este worktree puede estar desactualizada, ignorala.` : '';
  const bloqueSkills = skills.length
    ? `
Skills de esta tarea (obligatorias): antes de empezar, leé completo el archivo SKILL.md de cada una y seguilo mientras trabajás.${herramienta === 'claude-code' ? ' Podés usar la herramienta Skill o leer el archivo.' : ''}
${skills.map((s) => `- ${s.nombre}: carpeta ${s.carpeta}`).join('\n')}
El despachador revisa en tu registro que las hayas abierto: si falta alguna, la tarea no se integra.
`
    : '';
  return `${tarea.id} · ${tarea.titulo}

Sos ${NOMBRES[herramienta]}, lanzado por el despachador del orchestrator-kit. Trabajás en un worktree aislado (esta carpeta, rama ${rama}). Leé AGENTS.md y hacé la tarea ${tarea.id}: ${archivo}. El objetivo, los criterios y el contexto están en ese archivo.${nota}
${bloqueSkills}
Reglas del despacho:
- La tarea ya está en-curso. El estado, los criterios y el consumo se registran SOLO con los scripts, que escriben en el repo principal (ORQ_ROOT):
  node scripts/tildar.mjs ${tarea.id} <n>          (criterio n cumplido; podés pasar varios)
  node scripts/move.mjs ${tarea.id} hecha --actor ${actor} --nota "<qué quedó>"
${herramienta === 'codex'
    ? '  (Consumo: el de Codex se mide solo desde tus sesiones. No corras consumo.mjs: tu sandbox no puede escribir el presupuesto.)'
    : `  node scripts/consumo.mjs ${actor} <ventana> +N --actor ${actor}   (estimación según config/model-routing.md §5)`}
  Si te trabás: node scripts/move.mjs ${tarea.id} bloqueada --actor ${actor} --motivo "<por qué>"
- No edites tasks/, handoffs/ ni config/ a mano. Tu trabajo (código, docs) va en este worktree: el despachador lo commitea y lo integra.
- Prohibido: git (ni commit ni push), instalar, iniciar sesión, borrar fuera de lo que pide la tarea, leer private/.
- Archivos en UTF-8 sin BOM. En Windows no escribas con Set-Content, Out-File ni > de PowerShell (rompen tildes y agregan BOM): usá tu herramienta de edición o node (fs.writeFileSync).
- Si necesitás una dependencia nueva, agregala al manifiesto igual (package.json, pyproject.toml, requirements.txt), sin tocar los lockfiles: el humano la revisa y la instala antes de integrar.
- Tildá un criterio solo si lo comprobaste. Si pide algo que acá no podés correr (build, tests de otra carpeta, otra versión de Python, dependencias sin instalar), dejalo sin tildar y decilo en la nota de cierre.
- La suite completa (npm test) la vuelve a correr el despachador al integrar, fuera de tu entorno. Si acá falla un test que no tiene que ver con tu tarea (por ejemplo, por restricciones del sandbox), anotalo en la nota de cierre y cerrá igual: no bloquees la tarea por eso.
${avisos.length ? `${avisos.join('\n')}\n` : ''}
Respondé en español rioplatense.`;
}

// Las del skills-lock.json que Claude tiene instaladas (.claude/skills): las de imágenes viven solo en .agents/skills.
export function skillsDelRepo(root) {
  try {
    return Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'skills-lock.json'), 'utf8')).skills ?? {})
      .filter((s) => /^[a-z0-9-]+$/.test(s))
      .filter((s) => fs.existsSync(path.join(root, '.claude', 'skills', s, 'SKILL.md')));
  } catch {
    return [];
  }
}

export function comando({ herramienta, modelo, esfuerzo }, texto, wt, root, clis) {
  // Solo para tests: una CLI falsa (un .mjs) reemplaza a las tres herramientas.
  if (process.env.ORQ_CLI_FALSO) return { exe: process.execPath, args: [path.resolve(process.env.ORQ_CLI_FALSO), texto], env: {} };
  if (herramienta === 'codex') {
    if (!clis.codex) throw new Error('no encontré codex.exe');
    const e = ESFUERZO_CODEX[norm(esfuerzo)] ?? 'low';
    return {
      exe: clis.codex,
      args: ['--search', 'exec', '-C', wt, '--add-dir', root, '--model', modelo, '-c', `model_reasoning_effort=${e}`, '-c', 'forced_login_method=chatgpt', '-c', 'service_tier=default', '--sandbox', 'workspace-write', '--json', texto],
      env: {},
    };
  }
  if (herramienta === 'cursor') {
    if (!clis.cursor) throw new Error('no encontré la CLI de Cursor (agent)');
    const id = idModeloCursor(modelo, esfuerzo, listadoCursor(clis));
    if (!id) throw new Error(`"${modelo}" no está en agent --list-models`);
    return { exe: clis.cursor.node, args: [clis.cursor.index, '-p', '--force', '--output-format', 'stream-json', '--model', id, texto], env: { CURSOR_INVOKED_AS: 'agent' } };
  }
  if (herramienta === 'claude-code') {
    if (!clis['claude-code']) throw new Error('no encontré claude.exe');
    if (!MODELOS_CLAUDE.includes(norm(modelo))) throw new Error(`modelo de Claude no permitido para despacho: ${modelo}`);
    return {
      exe: clis['claude-code'],
      args: ['-p', texto, '--model', norm(modelo), '--permission-mode', 'acceptEdits', '--add-dir', root,
        // En Windows Claude usa la herramienta PowerShell además de Bash: las reglas van para las dos.
        '--allowedTools', 'Read', 'Edit', 'Write', 'Glob', 'Grep',
        'Bash(node *)', 'Bash(npm test *)', 'Bash(npm run *)', 'PowerShell(node *)', 'PowerShell(npm test *)', 'PowerShell(npm run *)',
        // Solo las skills instaladas en el repo (skills-lock.json), no las de la cuenta (algunas publican o programan cosas).
        ...skillsDelRepo(root).map((s) => `Skill(skill:${s})`),
        '--disallowedTools', 'Bash(git *)', 'PowerShell(git *)', 'Bash(gh *)', 'PowerShell(gh *)', 'Bash(curl *)', 'PowerShell(Invoke-WebRequest *)',
        'PowerShell(Invoke-RestMethod *)', 'Bash(rm -rf *)', 'PowerShell(Remove-Item *)', 'Bash(npm install *)', 'PowerShell(npm install *)',
        '--output-format', 'stream-json', '--verbose'],
      env: {},
    };
  }
  throw new Error(`herramienta desconocida: ${herramienta}`);
}

// Entorno para las IAs: sin variables de Git Bash (si no, Cursor corre sus hooks de PowerShell con
// bash y fallan todas sus herramientas) y con ~/.local/bin en el PATH (graphify, claude).
export function entornoHijo(base, extra = {}) {
  const env = { ...base };
  for (const k of Object.keys(env)) if (/^(SHELL|MSYSTEM|MSYSTEM_.*|MINGW_.*|BASH.*|SHLVL|OSTYPE|TERM_PROGRAM)$/i.test(k)) delete env[k];
  const claveP = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  const extras = [path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), '.local', 'share', 'cursor-agent')];
  const actual = String(env[claveP] ?? '').split(path.delimiter).filter(Boolean);
  env[claveP] = [...extras.filter((d) => !actual.includes(d)), ...actual].join(path.delimiter);
  // ORQ_AGENTE: los tests que necesitan git/npm en carpetas temporales se saltean adentro de un agente
  // (el sandbox de Codex no los deja); el despachador los corre igual al integrar, sin esta variable.
  return { ...env, ORQ_AGENTE: '1', ...extra };
}

// ---------- git ----------

// Con tope de tiempo: spawnSync espera a que se cierren los pipes, y un proceso que los heredó (de un hook,
// por ejemplo) lo dejaría esperando para siempre (K-004). Los commits del despachador no relanzan el grafo:
// se rehace en el próximo commit normal.
function git(cwd, ...a) {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8', timeout: 5 * 60_000, env: { ...process.env, GRAPHIFY_SKIP_HOOK: '1' } });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

function prepararWorktree(root, cfg, id) {
  const dir = path.resolve(root, String(cfg.worktrees ?? '../.orq-worktrees'), path.basename(root), id);
  const rama = `orq/${id}`;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const existe = git(root, 'rev-parse', '--verify', '--quiet', rama).ok;
    const r = existe ? git(root, 'worktree', 'add', dir, rama) : git(root, 'worktree', 'add', '-b', rama, dir, 'HEAD');
    if (!r.ok) throw new Error(`git worktree add: ${r.out}`);
  }
  // El push queda bloqueado desde git, sin depender de las reglas de cada herramienta.
  git(root, 'config', 'extensions.worktreeConfig', 'true');
  git(dir, 'config', '--worktree', 'remote.origin.pushurl', 'no-push://bloqueado-por-el-despachador');
  enlazarDependencias(root, dir); // node_modules de la raíz y de subcarpetas (web/…): sin esto la IA se arma sus propios enlaces
  bloquearWorktree(root, dir); // un `git worktree remove` a mano entraría al enlace y vaciaría el real (K-003)
  return { dir, rama };
}

function checkpoint(dir, id, texto) {
  git(dir, 'add', '-A');
  // Un enlace que apunta fuera del worktree (p. ej. el que se arma la IA hacia node_modules del repo principal)
  // no entra nunca a git: Git para Windows trata las junctions como carpetas y commitearía lo de adentro (K-003).
  for (const rel of enlacesHaciaAfuera(dir)) git(dir, 'rm', '-r', '--cached', '-q', '--ignore-unmatch', '--', rel);
  if (git(dir, 'diff', '--cached', '--quiet').ok) return false;
  return git(dir, 'commit', '-q', '-m', `${id}: ${texto}`).ok;
}

// Commit del estado (tareas, consumo) en el repo principal, para que las ramas partan de lo último.
function commitEstado(root, mensaje) {
  // Solo las carpetas que existen: con una que falte, git rechaza el add entero y no se commitea nada.
  const carpetas = ['tasks', 'handoffs', 'config', 'specs'].filter((c) => fs.existsSync(path.join(root, c)));
  if (!carpetas.length) return;
  git(root, 'add', '--', ...carpetas);
  if (git(root, 'diff', '--cached', '--quiet').ok) return;
  git(root, 'commit', '-q', '-m', `orq: ${mensaje}`);
}

// ---------- ejecución ----------

const node = process.execPath;
const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
function mover(root, id, estado, extra = []) {
  const r = spawnSync(node, [path.join(SCRIPTS, 'move.mjs'), id, estado, '--actor', 'orquestadora', ...extra, '--root', root], { encoding: 'utf8' });
  return r.status === 0;
}

// Corta un proceso con todos sus hijos (en Windows, kill() solo mata al de arriba y deja vivos a los nietos).
export function matarArbol(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 30_000 });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL'); // grupo de procesos (se lanzó con detached)
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
}

// Comandos largos de la integración (tests, npm ci). Sin pipes: la salida va a un archivo y se espera el
// evento exit, así un proceso que quede vivo con esa salida (un server, un watcher) no frena al despachador.
// Con spawnSync y pipes eso lo dejaba colgado para siempre (K-004). Pasado el tope, se corta el árbol entero.
export function correrConTope(texto, { cwd, env = process.env, logFile, minutos }) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, 'a');
  fs.writeSync(out, `\n$ ${texto}   (${ahora()} · ${cwd})\n`);
  return new Promise((resolve) => {
    let listo = false;
    let vencido = false;
    const hijo = spawn(texto, { cwd, env, shell: true, stdio: ['ignore', out, out], windowsHide: true, detached: process.platform !== 'win32' });
    const tope = setTimeout(() => {
      vencido = true;
      matarArbol(hijo.pid);
    }, Math.max(0.01, minutos) * 60_000);
    const fin = (status, error) => {
      if (listo) return;
      listo = true;
      clearTimeout(tope);
      try {
        fs.closeSync(out);
      } catch {}
      resolve({ status: vencido ? null : status, vencido, error });
    };
    hijo.on('exit', (code) => fin(code));
    hijo.on('error', (e) => fin(null, e.message));
  });
}

const log = (root, linea) => {
  fs.mkdirSync(path.join(root, 'logs'), { recursive: true });
  fs.appendFileSync(path.join(root, 'logs', 'despachador.log'), `${ahora()} ${linea}\n`);
  console.log(linea);
};

// K-002: el sandbox de Codex en Windows no puede ejecutar un Python base que vive en el perfil del humano.
// Se prueba una vez por corrida (codex sandbox, sin modelo); el aviso va al log y al mensaje de Codex.
const avisosPorRepo = new Map();
function avisosCodex(root, dir, clis) {
  if (process.platform !== 'win32' || process.env.ORQ_CLI_FALSO || !clis.codex) return [];
  if (!avisosPorRepo.has(root)) {
    const bloqueados = pythonsBloqueados(root, probarConCodex(clis.codex, dir));
    const aviso = bloqueados.length ? avisoPython(bloqueados) : null;
    if (aviso) log(root, `⚠ ${aviso.humano}`);
    avisosPorRepo.set(root, aviso ? [aviso.ia] : []);
  }
  return avisosPorRepo.get(root);
}

function lanzar(root, cfg, tarea, decision, clis) {
  // Antes de gastar cuota: cada skill que pide la tarea tiene que estar instalada para esa herramienta.
  const skills = (tarea.skills ?? []).map((nombre) => ({ nombre, carpeta: carpetaSkill(root, nombre, decision.herramienta) }));
  const faltan = skills.filter((s) => !s.carpeta).map((s) => s.nombre);
  if (faltan.length) throw new Error(`la tarea pide ${faltan.join(', ')}, que no está instalada para ${NOMBRES[decision.herramienta]}`);
  commitEstado(root, `estado antes de lanzar ${tarea.id}`); // la rama nueva parte de la versión al día de la tarea
  const { dir, rama } = prepararWorktree(root, cfg, tarea.id);
  const avisos = decision.herramienta === 'codex' ? avisosCodex(root, dir, clis) : [];
  const cmd = comando(decision, prompt(tarea, decision.herramienta, rama, skills, root, avisos), dir, root, clis);
  const extra = ['--nota', `despachador: ${NOMBRES[decision.herramienta]} (${decision.modelo}${decision.esfuerzo ? ` · ${decision.esfuerzo}` : ''}) en ${rama}${decision.cambios.length ? ` · ${decision.cambios.join(' · ')}` : ''}`];
  if (decision.herramienta !== tarea.dueño) extra.push('--dueño', decision.herramienta);
  if (decision.modelo !== tarea.modelo) extra.push('--modelo', decision.modelo);
  if (decision.esfuerzo && decision.esfuerzo !== tarea.esfuerzo) extra.push('--esfuerzo', decision.esfuerzo);
  mover(root, tarea.id, 'en-curso', extra);

  const logFile = path.join(root, 'logs', `${tarea.id}-${decision.herramienta}.log`);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, 'a');
  const child = spawn(cmd.exe, cmd.args, { cwd: dir, env: entornoHijo(process.env, { ...cmd.env, ORQ_ROOT: root }), stdio: ['ignore', out, out], windowsHide: true });
  log(root, `▶ ${tarea.id} → ${NOMBRES[decision.herramienta]} (${decision.modelo}) · log ${path.relative(root, logFile)}`);

  const inicio = Date.now();
  const cp = setInterval(() => checkpoint(dir, tarea.id, 'avance (despachador)'), Math.max(1, Number(cfg.checkpoint_min ?? 10)) * 60_000);
  const limite = setTimeout(() => {
    log(root, `⏱ ${tarea.id}: pasó max_minutos_por_tarea, corto el proceso`);
    matarArbol(child.pid); // con sus hijos (servidores MCP, shells)
  }, Math.max(1, Number(cfg.max_minutos_por_tarea ?? 45)) * 60_000);

  return new Promise((resolve) => {
    let terminado = false;
    const fin = (code, error) => {
      if (terminado) return;
      terminado = true;
      clearInterval(cp);
      clearTimeout(limite);
      fs.closeSync(out);
      resolve({ tarea, decision, dir, rama, code, error, logFile, minutos: Math.round((Date.now() - inicio) / 60_000) });
    };
    child.on('exit', (code) => fin(code));
    child.on('error', (e) => fin(-1, e.message));
  });
}

async function integrar(root, cfg, r, opts = {}) {
  const { tarea, dir, rama } = r;
  const tests = String(cfg.comando_tests ?? '').trim();
  // Tope para cada comando largo (tests, npm ci) y archivo con su salida: nada de la integración puede
  // quedar esperando para siempre ni en silencio (K-004).
  const minutos = Number(cfg.max_minutos_integracion ?? 30) || 30;
  const logInt = path.join(root, 'logs', `${tarea.id}-integracion.log`);
  const verLog = path.relative(root, logInt);
  const paso = (texto) => log(root, `· ${tarea.id}: ${texto}`);
  enlazarDependencias(root, dir); // worktrees creados antes de que existiera el enlace
  const relativos = git(root, 'diff', '--name-only', `HEAD...${rama}`).out.split('\n').filter(Boolean);
  // Codificación: BOM fuera y tildes rotas reparadas cuando se puede sin adivinar.
  const corregidos = [];
  const rotos = [];
  for (const rel of relativos) {
    const abs = path.join(dir, rel);
    if (!fs.existsSync(abs) || fs.statSync(abs).size > 5 * 1024 * 1024) continue;
    const enMain = spawnSync('git', ['show', `HEAD:${rel}`], { cwd: root, maxBuffer: 16 * 1024 * 1024, timeout: 60_000 });
    const c = revisarCodificacion(fs.readFileSync(abs), enMain.status === 0 ? enMain.stdout : null);
    if (c.texto) {
      fs.writeFileSync(abs, c.texto);
      corregidos.push(rel);
    }
    if (c.sinReparar) rotos.push(rel);
  }
  if (corregidos.length) {
    checkpoint(dir, tarea.id, `UTF-8 sin BOM y tildes reparadas (despachador): ${corregidos.join(', ')}`);
    log(root, `· ${tarea.id}: codificación corregida en ${corregidos.join(', ')}`);
  }
  if (rotos.length) return { ok: false, motivo: `tildes rotas que no se pudieron reparar solas en ${rotos.join(', ')} (reescribilos en UTF-8)` };
  // Skills nuevas o cambiadas en .claude/skills: copia en .agents/skills, que es donde las lee Codex.
  // Lo hace el despachador porque el sandbox de Codex deja .agents/ en solo lectura (y está bien que una IA
  // no pueda reescribir sus propias instrucciones sin pasar por acá).
  const skills = [...new Set(relativos.map((f) => f.match(/^\.claude\/skills\/([a-z0-9-]+)\//)?.[1]).filter(Boolean))];
  const espejadas = [];
  for (const s of skills) {
    const src = path.join(dir, '.claude', 'skills', s);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(dir, '.agents', 'skills', s);
    fs.rmSync(dst, { recursive: true, force: true });
    fs.cpSync(src, dst, { recursive: true });
    espejadas.push(s);
  }
  if (espejadas.length && checkpoint(dir, tarea.id, `skills copiadas a .agents/skills (despachador): ${espejadas.join(', ')}`)) {
    log(root, `· ${tarea.id}: skills copiadas a .agents/skills: ${espejadas.join(', ')}`);
  }
  // Dependencias nuevas: las revisa el humano (un paquete agregado por una IA no se instala solo). Cuenta cualquier
  // manifiesto de la rama: package.json en subcarpetas, lockfiles, pyproject.toml, requirements*.txt (K-001).
  const leerEn = (ref, rel) => {
    const o = spawnSync('git', ['show', `${ref === 'rama' ? rama : ref}:${rel}`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });
    return o.status === 0 ? o.stdout : null;
  };
  const deps = revisarDependencias(relativos, leerEn);
  const nuevas = deps.nuevas;
  if (nuevas.length && !opts.aprobarDependencias) {
    const aMano = deps.aMano.length ? ` El despachador solo instala las de la raíz: las de ${deps.aMano.join(', ')} instalalas vos después de integrar.` : '';
    return { ok: false, espera: true, motivo: `agregó dependencias: ${nuevas.join(', ')}. Revisalas y, si están bien: node scripts/despachar.mjs --integrar ${tarea.id}.${aMano}` };
  }
  // Tests en el worktree. Con dependencias nuevas no pueden pasar ahí (no están instaladas): se corren en main después de npm ci.
  if (tests && !nuevas.length) {
    paso(`tests en el worktree (${tests}) · salida en ${verLog}`);
    const t = await correrConTope(tests, { cwd: dir, env: { ...process.env, ORQ_ROOT: '' }, logFile: logInt, minutos });
    if (t.vencido) return { ok: false, motivo: `los tests de ${rama} pasaron los ${minutos} min de max_minutos_integracion (config/despacho.yaml) y se cortaron; ver ${verLog}` };
    if (t.status !== 0) return { ok: false, motivo: `tests fallan en ${rama} (ver ${verLog})` };
  }
  const cambiados = relativos.map((f) => path.join(dir, f)).filter((f) => fs.existsSync(f));
  if (cambiados.length) {
    const v = spawnSync(node, [path.join(SCRIPTS, 'marcadores.mjs'), 'verificar', ...cambiados], { cwd: root, encoding: 'utf8', timeout: 5 * 60_000 });
    if (v.status !== 0) return { ok: false, motivo: `verificar encontró datos personales en ${rama}` };
  }
  if (norm(cfg.integrar) !== 'auto') return { ok: false, motivo: `integración manual: rama ${rama} lista` , manual: true };
  paso(`merge de ${rama} en main`);
  commitEstado(root, `estado al integrar ${tarea.id}`);
  const m = git(root, 'merge', '--no-ff', '-q', '-m', `${tarea.id} integrada (despachador)`, rama);
  if (!m.ok) {
    git(root, 'merge', '--abort');
    return { ok: false, motivo: `conflicto al integrar ${rama}: integrar a mano` };
  }
  // Si cambiaron las dependencias de la raíz, se instalan en main y los tests se repiten ahí. Con dependencias aprobadas
  // fuera de la raíz no se instala nada (las instala el humano), pero los tests, que no corrieron en el worktree, corren en main.
  if (deps.raiz || nuevas.length) {
    const instalar = !deps.raiz ? null : fs.existsSync(path.join(root, 'package-lock.json')) ? 'npm ci --no-audit --no-fund' : 'npm install --no-audit --no-fund';
    paso(`${instalar ? `dependencias (${instalar}) y ` : ''}tests en main · salida en ${verLog}`);
    const i = instalar ? await correrConTope(instalar, { cwd: root, logFile: logInt, minutos }) : { status: 0 };
    const t = i.status === 0 && tests ? await correrConTope(tests, { cwd: root, logFile: logInt, minutos }) : i;
    if (t.status !== 0) {
      const que = i.status !== 0 ? 'falló la instalación de dependencias' : 'fallan los tests';
      return { ok: false, motivo: `integrada, pero en main ${que}${t.vencido ? ` (pasó max_minutos_integracion: ${minutos} min)` : ''}: revisar a mano (ver ${verLog})` };
    }
  }
  borrarWorktree(root, dir); // primero TODOS los enlaces (también los que armó la IA), para que el borrado no entre a carpetas reales (K-003)
  git(root, 'branch', '-d', rama);
  return { ok: true };
}

async function cerrar(root, cfg, r) {
  const { tarea, decision } = r;
  const textoLog = fs.existsSync(r.logFile) ? fs.readFileSync(r.logFile, 'utf8').slice(-20_000) : '';
  checkpoint(r.dir, tarea.id, `trabajo de ${NOMBRES[decision.herramienta]} (despachador)`);
  const actual = buildState(root).tareas.find((t) => t.id === tarea.id);

  if (actual?.estado !== 'hecha' && esLimiteDeCuota(textoDeFalla(textoLog))) {
    // Sin cuota: se marca la ventana más corta como agotada y la tarea vuelve a la cola;
    // en la próxima vuelta decidir() la reasigna según el ruteo, en el mismo worktree.
    const ventana = buildState(root).presupuesto.herramientas?.[decision.herramienta]?.ventanas?.[0]?.id;
    if (ventana) spawnSync(node, [path.join(SCRIPTS, 'consumo.mjs'), decision.herramienta, ventana, '100', '--fuente', 'estimado', '--actor', 'orquestadora', '--root', root]);
    mover(root, tarea.id, 'pendiente', ['--nota', `despachador: ${NOMBRES[decision.herramienta]} se quedó sin cuota; el avance quedó en ${r.rama} y se reasigna`]);
    log(root, `⚠ ${tarea.id}: ${NOMBRES[decision.herramienta]} sin cuota → vuelve a la cola para reasignar`);
    return;
  }
  if (actual?.estado === 'hecha') {
    // Las skills que pedía la tarea se tienen que haber abierto (registro completo, no solo el final).
    const pedidas = tarea.skills ?? [];
    if (pedidas.length) {
      const registro = fs.existsSync(r.logFile) ? fs.readFileSync(r.logFile, 'utf8') : '';
      const usadas = skillsUsadas(registro, pedidas);
      const sinUsar = pedidas.filter((s) => !usadas.includes(s));
      if (sinUsar.length) {
        const motivo = `no usó las skills que pedía la tarea: ${sinUsar.join(', ')}. Rama ${r.rama} sin integrar; ver ${path.relative(root, r.logFile)}`;
        mover(root, tarea.id, 'bloqueada', ['--motivo', motivo]);
        log(root, `✗ ${tarea.id}: ${motivo}`);
        return;
      }
      log(root, `· ${tarea.id}: usó las skills pedidas (${pedidas.join(', ')})`);
    }
    const i = await integrar(root, cfg, r);
    if (i.ok) log(root, `✓ ${tarea.id} hecha e integrada (${r.minutos} min)`);
    else if (i.manual) log(root, `✓ ${tarea.id} hecha · ${i.motivo}`);
    else if (i.espera) {
      mover(root, tarea.id, 'esperando-humano', ['--motivo', i.motivo]);
      log(root, `… ${tarea.id}: ${i.motivo}`);
    } else {
      mover(root, tarea.id, 'bloqueada', ['--motivo', i.motivo]);
      log(root, `✗ ${tarea.id}: ${i.motivo}`);
    }
    return;
  }
  if (actual?.estado === 'esperando-humano' || actual?.estado === 'bloqueada') {
    log(root, `… ${tarea.id} quedó en ${actual.estado}; rama ${r.rama} sin integrar`);
    return;
  }
  const motivo = r.error ? `no se pudo lanzar: ${r.error}` : `el agente terminó (código ${r.code}) sin cerrar la tarea; ver ${path.relative(root, r.logFile)}`;
  mover(root, tarea.id, 'bloqueada', ['--motivo', motivo]);
  log(root, `✗ ${tarea.id}: ${motivo}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
  const leer = (f) => readYamlFile(path.join(root, 'config', f)) ?? {};
  const ruteo = leer('ruteo.yaml');
  const clis = encontrarClis();
  const seco = Boolean(args.seco);

  // El humano revisó las dependencias nuevas de una tarea: integrarla (merge, npm ci y tests en main).
  if (typeof args.integrar === 'string') {
    const id = args.integrar;
    const cfg = leer('despacho.yaml');
    const tarea = buildState(root).tareas.find((t) => t.id === id);
    const dir = path.resolve(root, String(cfg.worktrees ?? '../.orq-worktrees'), path.basename(root), id);
    const rama = `orq/${id}`;
    if (!tarea || !git(root, 'rev-parse', '--verify', '-q', rama).ok) return console.error(`✗ no encuentro ${id} o su rama ${rama}`);
    const i = await integrar(root, { ...cfg, integrar: 'auto' }, { tarea, dir, rama }, { aprobarDependencias: true });
    if (!i.ok) {
      log(root, `✗ ${id}: ${i.motivo}`);
      return console.error(`✗ ${i.motivo}`);
    }
    const movida = mover(root, id, 'hecha', ['--nota', 'integrada a mano con --integrar (dependencias revisadas por el humano si había)']);
    if (movida) commitEstado(root, `${id} hecha (integrada a mano)`); // que el cierre no quede sin commitear
    return log(root, `✓ ${id} integrada a mano (--integrar)${movida ? '' : ' · no se pudo pasar a hecha: revisá los criterios'}`);
  }

  const corriendo = new Map();
  const yaLanzadas = new Set();
  let lanzadas = 0;
  let esperaDesde = null; // --una esperando que su dependencia entre a main
  let avisoEspera = false;

  for (;;) {
    const cfg = leer('despacho.yaml');
    const state = buildState(root);
    writeAtomic(path.join(root, 'orchestration-state.json'), `${JSON.stringify(state, null, 2)}\n`);
    let listas = tareasListas(state).filter((t) => !yaLanzadas.has(t.id));
    if (typeof args.una === 'string') listas = listas.filter((t) => t.id === args.una);

    if (!seco && cfg.activo === false) {
      if (!corriendo.size) return log(root, '■ despacho desactivado (config/despacho.yaml → activo: false)');
    } else {
      for (const t of listas) {
        if (!seco && lanzadas >= Number(cfg.max_tareas ?? 3)) break;
        const d = decidir(t, state.presupuesto, ruteo);
        if (d.error || d.pausa) {
          const msg = d.error ?? `${d.motivo}${d.reinicio ? `; reinicio ${d.reinicio}` : ''}`;
          if (seco) console.log(`· ${t.id} (${NOMBRES[t.dueño]}): no se lanza → ${msg}`);
          else if (!yaLanzadas.has(t.id)) log(root, `‖ ${t.id}: ${msg}`);
          yaLanzadas.add(t.id);
          continue;
        }
        if (corriendo.has(d.herramienta)) continue; // una tarea por herramienta
        if (seco) {
          let detalle;
          try {
            const c = comando(d, '<prompt>', '<worktree>', root, clis);
            detalle = `${path.basename(c.exe)} ${c.args.filter((a) => a !== '<prompt>').slice(0, 14).join(' ')}`;
          } catch (e) {
            detalle = `ERROR: ${e.message}`;
          }
          console.log(`▶ ${t.id} · ${t.titulo}\n    ${NOMBRES[d.herramienta]} · ${d.modelo}${d.esfuerzo ? ` · ${d.esfuerzo}` : ''}${d.cambios.length ? `\n    ${d.cambios.join('\n    ')}` : ''}\n    ${detalle}`);
          corriendo.set(d.herramienta, null);
          yaLanzadas.add(t.id);
          continue;
        }
        try {
          // La herramienta sigue ocupada hasta terminar de integrar (no solo hasta que sale el agente).
          const p = lanzar(root, cfg, t, d, clis)
            .then((r) => cerrar(root, cfg, r))
            .catch((e) => {
              mover(root, t.id, 'bloqueada', ['--motivo', `despachador: falló al cerrar: ${e.message}`]);
              log(root, `✗ ${t.id}: el despachador falló al cerrar: ${e.message}`);
            })
            .finally(() => {
              corriendo.delete(d.herramienta);
              if (buildState(root).tareas.find((x) => x.id === t.id)?.estado === 'pendiente') yaLanzadas.delete(t.id); // reasignación por cuota
            });
          corriendo.set(d.herramienta, p);
          yaLanzadas.add(t.id);
          lanzadas++;
        } catch (e) {
          mover(root, t.id, 'bloqueada', ['--motivo', `despachador: ${e.message}`]);
          log(root, `✗ ${t.id}: ${e.message}`);
          yaLanzadas.add(t.id);
        }
      }
    }

    if (seco) {
      if (!corriendo.size) console.log('· no hay tareas listas para lanzar');
      const faltan = HERRAMIENTAS.filter((h) => !clis[h]);
      if (faltan.length) console.log(`! faltan CLIs: ${faltan.map((h) => NOMBRES[h]).join(', ')}`);
      return;
    }
    // Con --una T-NNN solo cuenta esa tarea: si no, otra lista dejaba el proceso esperando para siempre.
    const pendientes = () => tareasListas(buildState(root)).filter((t) => !yaLanzadas.has(t.id) && (typeof args.una !== 'string' || t.id === args.una));
    // --una T-NNN cuya dependencia ya está hecha pero se está integrando en otra corrida: esperar el merge (K-008).
    const espera = typeof args.una === 'string' && !corriendo.size && !yaLanzadas.has(args.una) && !pendientes().length ? esperandoIntegracion(buildState(root), args.una) : [];
    if (espera.length) {
      const tope = Number(cfg.max_minutos_integracion ?? 30) || 30;
      esperaDesde ??= Date.now();
      if (Date.now() - esperaDesde < tope * 60_000) {
        if (!avisoEspera) log(root, `… ${args.una}: espera que ${espera.join(', ')} entre a main`);
        avisoEspera = true;
        await new Promise((r) => setTimeout(r, Number(cfg.intervalo_s ?? 20) * 1000));
        continue;
      }
      return log(root, `■ ${args.una}: ${espera.join(', ')} no entró a main en ${tope} min (max_minutos_integracion); no se lanzó`);
    }
    if (!corriendo.size && !pendientes().length) {
      const borrado = limpiar(root); // sin residuos: worktrees integrados, ramas y logs viejos
      return log(root, `■ cola vacía · ${lanzadas} tarea(s) lanzada(s) en esta corrida${borrado.length ? ` · limpieza: ${borrado.join(', ')}` : ''}`);
    }
    // Llegó al tope y no queda nada corriendo: terminar en vez de quedarse esperando para siempre.
    if (!corriendo.size && lanzadas >= Number(cfg.max_tareas ?? 3)) {
      const borrado = limpiar(root);
      const quedan = pendientes().map((t) => t.id);
      return log(root, `■ tope de ${lanzadas} tarea(s) por corrida (config/despacho.yaml → max_tareas) · quedan listas: ${quedan.join(', ')} · volvé a correr npm run despachar${borrado.length ? ` · limpieza: ${borrado.join(', ')}` : ''}`);
    }
    await Promise.race([...corriendo.values(), new Promise((r) => setTimeout(r, Number(cfg.intervalo_s ?? 20) * 1000))]);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`✗ despachador: ${e.stack ?? e.message}`);
    process.exit(1);
  });
}
