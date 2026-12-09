#!/usr/bin/env node
// Lee tasks/, handoffs/, config/proyecto.yaml y config/ai-budget.yaml y genera
// orchestration-state.json, que es lo único que lee el módulo "Orquestación".
//
// Uso:
//   node scripts/build-state.mjs            genera una vez
//   node scripts/build-state.mjs --watch    regenera cuando cambia algún archivo
//   node scripts/build-state.mjs --strict   sale con error si hay problemas de formato
//   --root <carpeta>  --out <archivo>       para otro repo o para fixtures
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { skillInstalada } from './lib/skills-tarea.mjs';
import { validarRepo } from './lib/repos.mjs';
import {
  ACTORES,
  COMPLEJIDADES,
  DUENOS,
  ESTADOS_HANDOFF,
  ESTADOS_TAREA,
  HERRAMIENTAS,
  KIT_ROOT,
  NOMBRES,
  dueñoDe,
  listMarkdown,
  norm,
  parseArgs,
  paths,
  readText,
  readYamlFile,
  rel,
  sections,
  splitFrontmatter,
  writeAtomic,
} from './lib/kit.mjs';

const CAMPOS_TAREA = ['id', 'titulo', 'estado', 'dueño', 'complejidad', 'modelo'];
const CAMPOS_HANDOFF = ['id', 'tarea', 'de', 'para', 'estado', 'fecha'];
const MAX_EVENTOS = 100;

export function buildState(root = KIT_ROOT) {
  const p = paths(root);
  const errores = [];
  const alertas = [];

  const proyecto = leerProyecto(p, errores);
  const tareas = listMarkdown(p.tasks)
    .map((f) => leerTarea(root, f, errores))
    .filter(Boolean);
  const handoffs = listMarkdown(p.handoffs)
    .map((f) => leerHandoff(root, f, errores))
    .filter(Boolean);
  validarReferencias(tareas, handoffs, errores);

  const presupuesto = leerPresupuesto(p, errores, alertas);
  const porId = new Map(tareas.map((t) => [t.id, t]));
  // K-008: la IA marca "hecha" desde su worktree antes del merge. Hasta que su rama orq/T-NNN entre a main,
  // la tarea no cuenta como dependencia cumplida (si no, la dependiente arranca sin su código).
  const sinIntegrar = ramasSinIntegrar(root);
  for (const t of tareas) {
    t.sin_integrar = t.estado === 'hecha' && sinIntegrar.has(t.id);
    if (t.sin_integrar) {
      alertas.push({ nivel: 'info', herramienta: null, texto: `${t.id} está hecha pero su rama orq/${t.id} todavía no entró a main: sus dependientes esperan.` });
    }
  }
  for (const t of tareas) {
    t.dependencias_listas = t.depende_de.every((d) => porId.get(d)?.estado === 'hecha' && !porId.get(d)?.sin_integrar);
  }

  const activas = tareas.filter((t) => t.estado !== 'cancelada');
  const avance = activas.length ? Math.round(activas.reduce((s, t) => s + t.avance, 0) / activas.length) : 0;
  const porEstado = Object.fromEntries(ESTADOS_TAREA.map((e) => [e, tareas.filter((t) => t.estado === e).length]));

  const nodos = [nodoOrquestadora(tareas, handoffs, avance)];
  for (const h of HERRAMIENTAS) nodos.push(nodoHerramienta(h, tareas, handoffs, presupuesto));
  nodos.push(nodoHumano(tareas, handoffs));

  alertasDeCola(tareas, presupuesto, alertas);

  const aristas = [];
  for (const n of nodos) {
    if (n.id === 'orquestadora') continue;
    aristas.push({ de: 'orquestadora', a: n.id, tipo: 'asignacion', activa: n.estado === 'trabajando' || n.estado === 'esperando' });
  }
  for (const h of handoffs.filter((x) => x.estado !== 'cerrado')) {
    aristas.push({ de: h.de, a: h.para, tipo: 'handoff', handoff: h.id, tarea: h.tarea, estado: h.estado, activa: true });
  }

  return {
    version: 1,
    generado: new Date().toISOString(),
    proyecto,
    resumen: { total: tareas.length, avance_pct: avance, por_estado: porEstado },
    nodos,
    aristas,
    tareas: tareas.map(({ historial, ...t }) => t),
    handoffs,
    eventos: eventos(tareas, handoffs, presupuesto.historial),
    presupuesto,
    codigo: leerGrafo(p, errores),
    alertas,
    errores,
  };
}

// Resumen del grafo de Graphify (graphify-out/). El panel lo muestra en la solapa "Código";
// el grafo interactivo es graphify-out/graph.html, que el panel embebe tal cual.
function leerGrafo(p, errores) {
  const dir = path.join(p.root, 'graphify-out');
  const file = path.join(dir, 'graph.json');
  if (!fs.existsSync(file)) return null;
  let g;
  try {
    g = JSON.parse(readText(file));
  } catch (e) {
    errores.push({ archivo: rel(p.root, file), error: `grafo ilegible: ${e.message}` });
    return null;
  }
  const leerOpcional = (name) => {
    try {
      return JSON.parse(readText(path.join(dir, name)));
    } catch {
      return null;
    }
  };
  const analisis = leerOpcional('.graphify_analysis.json');
  const etiquetas = leerOpcional('.graphify_labels.json') ?? {};
  const nodos = Array.isArray(g.nodes) ? g.nodes : [];
  const links = Array.isArray(g.links) ? g.links : Array.isArray(g.edges) ? g.edges : [];

  // Guardia de privacidad: el grafo nunca tiene que incluir datos personales.
  const filtrados = nodos.filter((n) => /^(private|seguro)\//.test(n.source_file ?? ''));
  if (filtrados.length) {
    errores.push({ archivo: 'graphify-out/graph.json', error: `incluye ${filtrados.length} nodo(s) de private/ o seguro/: revisá .graphifyignore y regenerá` });
  }

  const porId = new Map(nodos.map((n) => [n.id, n]));
  const grado = new Map();
  for (const l of links) {
    for (const id of [l.source, l.target]) grado.set(id, (grado.get(id) ?? 0) + 1);
  }
  const comunidades = new Map();
  for (const n of nodos) {
    if (n.community == null) continue;
    const c = comunidades.get(n.community) ?? { id: n.community, nombre: etiquetas[n.community] ?? n.community_name ?? `Comunidad ${n.community}`, nodos: 0, archivos: new Map() };
    c.nodos++;
    if (n.source_file) c.archivos.set(n.source_file, (c.archivos.get(n.source_file) ?? 0) + 1);
    comunidades.set(n.community, c);
  }
  const ubicar = (id) => {
    const n = porId.get(id);
    return n ? { archivo: n.source_file ?? null, linea: n.source_location ?? null } : {};
  };
  const gods = (analisis?.gods ?? [...grado.entries()].sort((a, b) => b[1] - a[1]).map(([id, degree]) => ({ id, label: porId.get(id)?.label ?? id, degree })))
    .slice(0, 10)
    .map((x) => ({ nombre: x.label, conexiones: x.degree, ...ubicar(x.id) }));
  const html = path.join(dir, 'graph.html');
  return {
    generado: fs.statSync(file).mtime.toISOString(),
    commit: g.built_at_commit ?? null,
    nodos: nodos.length,
    aristas: links.length,
    comunidades: [...comunidades.values()]
      .sort((a, b) => b.nodos - a.nodos)
      .slice(0, 12)
      .map((c) => ({ id: c.id, nombre: c.nombre, nodos: c.nodos, archivos: [...c.archivos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f]) => f) })),
    total_comunidades: comunidades.size,
    gods,
    sorpresas: (analisis?.surprises ?? []).slice(0, 5).map((s) => ({ de: s.source, a: s.target, relacion: s.relation, archivos: s.source_files ?? [] })),
    html: fs.existsSync(html) ? 'graphify-out/graph.html' : null,
    reporte: fs.existsSync(path.join(dir, 'GRAPH_REPORT.md')) ? 'graphify-out/GRAPH_REPORT.md' : null,
  };
}

function leerProyecto(p, errores) {
  const base = { nombre: path.basename(p.root), fase: null, spec: null, descripcion: null };
  if (!fs.existsSync(p.proyecto)) return base;
  try {
    const data = readYamlFile(p.proyecto) ?? {};
    // Repos remotos: solo los válidos llegan al panel; los otros quedan como error de formato.
    const repos = (Array.isArray(data.repos) ? data.repos : []).filter((r, i) => {
      const e = validarRepo(r);
      if (e.length) errores.push({ archivo: rel(p.root, p.proyecto), error: `repos[${i}]: ${e.join('; ')}` });
      return !e.length;
    });
    return { ...base, ...data, repos };
  } catch (e) {
    errores.push({ archivo: rel(p.root, p.proyecto), error: e.message });
    return base;
  }
}

// IDs de tareas con rama orq/T-NNN que todavía no está en HEAD. Sin git (fixtures, carpeta suelta): ninguna.
function ramasSinIntegrar(root) {
  const g = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8', timeout: 30_000, env: { ...process.env, GRAPHIFY_SKIP_HOOK: '1' } });
  const ramas = g('for-each-ref', '--format=%(refname:short)', 'refs/heads/orq/');
  if (ramas.status !== 0) return new Set();
  const out = new Set();
  for (const rama of ramas.stdout.split('\n').map((s) => s.trim()).filter(Boolean)) {
    if (g('merge-base', '--is-ancestor', rama, 'HEAD').status === 1) out.add(rama.slice('orq/'.length));
  }
  return out;
}

function leerTarea(root, file, errores) {
  const archivo = rel(root, file);
  let data;
  let body;
  try {
    ({ data, body } = splitFrontmatter(readText(file)));
  } catch (e) {
    errores.push({ archivo, error: e.message });
    return null;
  }
  if (!data) {
    errores.push({ archivo, error: 'falta el frontmatter (bloque --- al principio)' });
    return null;
  }
  const faltan = CAMPOS_TAREA.filter((c) => (c === 'dueño' ? dueñoDe(data) : data[c]) == null);
  if (faltan.length) errores.push({ archivo, error: `faltan campos: ${faltan.join(', ')}` });

  const estado = enumOr(data.estado, ESTADOS_TAREA, 'pendiente', archivo, 'estado', errores);
  const dueño = enumOr(dueñoDe(data), DUENOS, null, archivo, 'dueño', errores);
  const complejidad = enumOr(data.complejidad, COMPLEJIDADES, null, archivo, 'complejidad', errores);

  const secc = sections(body);
  const criterios = [...(secc['criterios de aceptacion'] ?? '').matchAll(/^\s*[-*]\s+\[( |x|X)\]\s+(.+)$/gm)].map(
    (m) => ({ hecho: m[1] !== ' ', texto: m[2].trim() }),
  );
  const cumplidos = criterios.filter((c) => c.hecho).length;
  let avance = criterios.length ? Math.round((cumplidos / criterios.length) * 100) : 0;
  if (estado === 'hecha') avance = 100;
  if (estado !== 'hecha' && avance === 100 && criterios.length) avance = 99; // falta cerrarla

  const historial = parseHistorial(secc.historial ?? '', String(data.id ?? archivo));
  const depende = Array.isArray(data.depende_de) ? data.depende_de : data.depende_de ? [data.depende_de] : [];
  // Skills que el despachador le pide a la IA y verifica en su registro (config/skills.yaml → por_tipo).
  const skills = (Array.isArray(data.skills) ? data.skills : data.skills ? [data.skills] : []).map(String);
  for (const s of skills) {
    if (!skillInstalada(root, s)) errores.push({ archivo, error: `skills: "${s}" no está instalada en .claude/skills ni en .agents/skills` });
  }

  return {
    id: String(data.id ?? path.basename(file, '.md')),
    titulo: String(data.titulo ?? ''),
    estado,
    dueño,
    complejidad,
    modelo: data.modelo == null ? null : String(data.modelo),
    esfuerzo: data.esfuerzo ?? null,
    prioridad: Number.isFinite(Number(data.prioridad)) ? Number(data.prioridad) : 2,
    depende_de: depende.map(String),
    skills,
    requiere_aprobacion: data.requiere_aprobacion === true,
    motivo_espera: data.motivo_espera ?? null,
    spec: data.spec ?? null,
    creada: data.creada ?? null,
    actualizada: data.actualizada ?? null,
    criterios: { total: criterios.length, cumplidos },
    avance,
    archivo,
    historial,
  };
}

function leerHandoff(root, file, errores) {
  const archivo = rel(root, file);
  let data;
  try {
    ({ data } = splitFrontmatter(readText(file)));
  } catch (e) {
    errores.push({ archivo, error: e.message });
    return null;
  }
  if (!data) {
    errores.push({ archivo, error: 'falta el frontmatter (bloque --- al principio)' });
    return null;
  }
  const faltan = CAMPOS_HANDOFF.filter((c) => data[c] == null);
  if (faltan.length) errores.push({ archivo, error: `faltan campos: ${faltan.join(', ')}` });
  return {
    id: String(data.id ?? path.basename(file, '.md')),
    tarea: data.tarea == null ? null : String(data.tarea),
    de: enumOr(data.de, ACTORES, null, archivo, 'de', errores),
    para: enumOr(data.para, ACTORES, null, archivo, 'para', errores),
    estado: enumOr(data.estado, ESTADOS_HANDOFF, 'abierto', archivo, 'estado', errores),
    fecha: data.fecha == null ? null : String(data.fecha),
    modelo_sugerido: data.modelo_sugerido ?? null,
    archivo,
  };
}

function enumOr(value, allowed, fallback, archivo, campo, errores) {
  if (value == null) return fallback;
  const v = norm(value);
  if (allowed.includes(v)) return v;
  errores.push({ archivo, error: `${campo} "${value}" no es válido (opciones: ${allowed.join(', ')})` });
  return fallback;
}

// "- 2026-10-03 14:05 · cursor · en-curso · detalle"  (también acepta "|" como separador)
function parseHistorial(text, ref) {
  const out = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*[-*]\s+(.+)$/);
    if (!m) continue;
    const [fecha, actor, tipo, ...resto] = m[1].split(/\s+[·|]\s+/);
    if (!/^\d{4}-\d{2}-\d{2}/.test(fecha ?? '')) continue;
    out.push({ fecha: fecha.trim(), actor: norm(actor) || null, tipo: (tipo ?? '').trim(), detalle: resto.join(' · ').trim(), ref });
  }
  return out;
}

function validarReferencias(tareas, handoffs, errores) {
  const ids = new Map();
  for (const t of tareas) {
    if (ids.has(t.id)) errores.push({ archivo: t.archivo, error: `id repetido ${t.id} (también en ${ids.get(t.id)})` });
    ids.set(t.id, t.archivo);
  }
  for (const t of tareas) {
    for (const d of t.depende_de) {
      if (!ids.has(d)) errores.push({ archivo: t.archivo, error: `depende_de apunta a ${d}, que no existe` });
    }
  }
  for (const h of handoffs) {
    if (h.tarea && !ids.has(h.tarea)) errores.push({ archivo: h.archivo, error: `tarea ${h.tarea} no existe` });
  }
}

const ordenCola = (a, b) => a.prioridad - b.prioridad || a.id.localeCompare(b.id, 'es', { numeric: true });
const resumenTarea = (t) =>
  t && { id: t.id, titulo: t.titulo, estado: t.estado, modelo: t.modelo, esfuerzo: t.esfuerzo, avance: t.avance, complejidad: t.complejidad };

function nodoOrquestadora(tareas, handoffs, avance) {
  const sinDueño = tareas.filter((t) => !t.dueño && t.estado !== 'cancelada');
  return {
    id: 'orquestadora',
    tipo: 'orquestadora',
    nombre: NOMBRES.orquestadora,
    estado: tareas.some((t) => t.estado === 'en-curso') ? 'trabajando' : 'libre',
    avance_pct: avance,
    tareas: {
      total: tareas.length,
      hechas: tareas.filter((t) => t.estado === 'hecha').length,
      en_curso: tareas.filter((t) => t.estado === 'en-curso').length,
      sin_dueño: sinDueño.length,
    },
    handoffs_abiertos: handoffs.filter((h) => h.estado !== 'cerrado').length,
  };
}

function nodoHerramienta(id, tareas, handoffs, presupuesto) {
  const mias = tareas.filter((t) => t.dueño === id);
  const enCurso = mias.filter((t) => t.estado === 'en-curso').sort(ordenCola);
  const pendientes = mias.filter((t) => t.estado === 'pendiente').sort(ordenCola);
  const listas = pendientes.filter((t) => t.dependencias_listas);
  let estado = 'libre';
  if (enCurso.length) estado = 'trabajando';
  else if (mias.some((t) => t.estado === 'esperando-humano')) estado = 'esperando';
  else if (mias.some((t) => t.estado === 'bloqueada')) estado = 'bloqueada';
  const consumo = presupuesto.herramientas[id] ?? null;
  if (consumo?.estado === 'critico' && !enCurso.length) estado = 'pausada';
  return {
    id,
    tipo: 'herramienta',
    nombre: NOMBRES[id],
    estado,
    tarea_actual: resumenTarea(enCurso[0]),
    otras_en_curso: enCurso.slice(1).map((t) => t.id),
    siguiente: resumenTarea(listas[0]),
    cola: {
      listas: listas.length,
      esperando_dependencias: pendientes.length - listas.length,
      bloqueadas: mias.filter((t) => t.estado === 'bloqueada').length,
      esperando_humano: mias.filter((t) => t.estado === 'esperando-humano').length,
      hechas: mias.filter((t) => t.estado === 'hecha').length,
      total: mias.length,
    },
    handoffs_entrantes: handoffs.filter((h) => h.para === id && h.estado !== 'cerrado').map((h) => ({ id: h.id, de: h.de, tarea: h.tarea, estado: h.estado })),
    consumo: consumo && {
      plan: consumo.plan,
      confirmado: consumo.limites_confirmados,
      max_pct: consumo.max_pct,
      estado: consumo.estado,
      ventana_max: consumo.ventana_max,
    },
  };
}

function nodoHumano(tareas, handoffs) {
  const esperando = tareas.filter((t) => t.estado === 'esperando-humano').sort(ordenCola);
  const propias = tareas.filter((t) => t.dueño === 'humano' && !['hecha', 'cancelada', 'esperando-humano'].includes(t.estado)).sort(ordenCola);
  const aprobaciones = [...esperando, ...propias].map((t) => ({
    id: t.id,
    titulo: t.titulo,
    dueño: t.dueño,
    motivo: t.motivo_espera ?? (t.dueño === 'humano' ? 'tarea asignada al humano' : 'requiere aprobación'),
  }));
  const actual = propias.find((t) => t.estado === 'en-curso') ?? null;
  return {
    id: 'humano',
    tipo: 'humano',
    nombre: NOMBRES.humano,
    estado: aprobaciones.length ? 'esperando' : 'libre',
    tarea_actual: resumenTarea(actual),
    aprobaciones,
    handoffs_entrantes: handoffs.filter((h) => h.para === 'humano' && h.estado !== 'cerrado').map((h) => ({ id: h.id, de: h.de, tarea: h.tarea, estado: h.estado })),
  };
}

function leerPresupuesto(p, errores, alertas) {
  const vacio = { archivo: null, umbrales: { aviso_pct: 70, critico_pct: 90 }, herramientas: {}, historial: [] };
  let file = p.budget;
  if (!fs.existsSync(file)) {
    alertas.push({ nivel: 'aviso', herramienta: null, texto: 'No existe config/ai-budget.yaml.' });
    return vacio;
  }
  let data;
  try {
    data = readYamlFile(file) ?? {};
    // Varios proyectos pueden compartir un único presupuesto (el consumo es por cuenta, no por repo).
    if (data.compartido) {
      file = path.resolve(path.dirname(file), String(data.compartido));
      data = readYamlFile(file) ?? {};
    }
  } catch (e) {
    errores.push({ archivo: rel(p.root, file), error: e.message });
    return vacio;
  }
  const umbrales = {
    aviso_pct: Number(data.umbrales?.aviso_pct ?? 70),
    critico_pct: Number(data.umbrales?.critico_pct ?? 90),
  };
  const herramientas = {};
  const ahoraMs = Date.now();
  const historial = leerHistorial(path.join(path.dirname(file), 'consumo-historial.jsonl'));
  for (const [id, h] of Object.entries(data.herramientas ?? {})) {
    const ventanas = (Array.isArray(h?.ventanas) ? h.ventanas : []).map((v) => {
      // null = todavía no se leyó el panel: no es lo mismo que 0%.
      const reinicio = v?.proximo_reinicio ? String(v.proximo_reinicio) : null;
      const vencido = reinicio ? Date.parse(reinicio.replace(' ', 'T')) < ahoraMs : false;
      // Si ya pasó el reinicio, la ventana arrancó de cero: no decidir con el consumo viejo.
      const pct = v?.consumo_pct == null ? null : vencido ? 0 : clamp(Number(v.consumo_pct));
      return {
        id: String(v?.id ?? ''),
        nombre: String(v?.nombre ?? v?.id ?? ''),
        reinicio: v?.reinicio ?? null,
        proximo_reinicio: reinicio,
        reinicio_vencido: vencido,
        // Reinició y nadie volvió a medir: el 0 es solo para decidir; en pantalla es "sin medir".
        sin_medir: vencido && v?.consumo_pct != null,
        consumo_pct: pct,
        fuente: v?.fuente ?? 'estimado',
        actualizado: v?.actualizado ?? null,
        estado: pct == null ? 'sin-datos' : nivel(pct, umbrales),
        historial: historial
          .filter((r) => r.herramienta === id && r.ventana === String(v?.id ?? ''))
          .slice(-12)
          .map(({ fecha, de, a, fuente, actor }) => ({ fecha, de, a, fuente, actor })),
      };
    });
    const peor = ventanas.filter((v) => v.consumo_pct != null).reduce((a, v) => (!a || v.consumo_pct > a.consumo_pct ? v : a), null);
    const confirmados = h?.limites_confirmados === true;
    herramientas[id] = {
      nombre: NOMBRES[id] ?? id,
      servicio: h?.servicio ?? null,
      plan: h?.plan ?? null,
      precio_mes: h?.precio_mes ?? null,
      limites_confirmados: confirmados,
      panel: h?.panel ?? null, // dónde y cómo se lee el consumo real
      panel_url: /^https:\/\//.test(String(h?.panel_url ?? '')) ? h.panel_url : null,
      notas: h?.notas ?? null,
      restablecimientos_gratis: h?.restablecimientos_gratis ?? null,
      ventanas,
      max_pct: peor ? peor.consumo_pct : null,
      ventana_max: peor ? peor.id : null,
      estado: peor ? peor.estado : 'sin-datos',
    };
    const nombre = NOMBRES[id] ?? id;
    if (!confirmados) {
      alertas.push({ nivel: 'info', herramienta: id, texto: `${nombre}: límites sin confirmar en config/ai-budget.yaml.` });
    } else if (ventanas.some((v) => v.consumo_pct == null)) {
      alertas.push({ nivel: 'info', herramienta: id, texto: `${nombre}: falta leer el consumo en el panel del servicio.` });
    }
    for (const v of ventanas) {
      const cuando = v.proximo_reinicio ? ` Reinicio: ${v.proximo_reinicio}.` : '';
      if (v.reinicio_vencido) {
        alertas.push({ nivel: 'info', herramienta: id, texto: `${nombre} · ${v.nombre}: el reinicio ya pasó; actualizá consumo y próxima fecha.` });
      } else if (v.estado === 'critico') {
        alertas.push({ nivel: 'critico', herramienta: id, texto: `${nombre} · ${v.nombre} al ${v.consumo_pct}%: no asignarle más tareas; repartir a otra herramienta o pausar hasta el reinicio.${cuando}` });
      } else if (v.estado === 'aviso') {
        alertas.push({ nivel: 'aviso', herramienta: id, texto: `${nombre} · ${v.nombre} al ${v.consumo_pct}%: bajar a un modelo más liviano, repartir o reordenar la cola.${cuando}` });
      }
    }
  }
  return { archivo: rel(p.root, file), umbrales, herramientas, historial: historial.slice(-50) };
}

// config/consumo-historial.jsonl: una línea JSON por cada vez que se registró consumo.
function leerHistorial(file) {
  if (!fs.existsSync(file)) return [];
  return readText(file)
    .split('\n')
    .filter((l) => l.trim())
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return []; // una línea rota no tira abajo el panel
      }
    });
}

function alertasDeCola(tareas, presupuesto, alertas) {
  for (const [id, h] of Object.entries(presupuesto.herramientas)) {
    if (h.estado !== 'critico') continue;
    const n = tareas.filter((t) => t.dueño === id && t.estado === 'pendiente').length;
    if (n) alertas.push({ nivel: 'critico', herramienta: id, texto: `${h.nombre} tiene ${n} tarea(s) pendiente(s) con el presupuesto en zona crítica: reasignar o pausar.` });
  }
}

function eventos(tareas, handoffs, consumo = []) {
  const lista = tareas.flatMap((t) => t.historial);
  for (const r of consumo) {
    lista.push({
      fecha: r.fecha,
      actor: r.actor ?? null,
      tipo: 'consumo',
      detalle: `${r.ventana}: ${r.de ?? '—'}% → ${r.a}% (${r.fuente})`,
      ref: NOMBRES[r.herramienta] ?? r.herramienta,
    });
  }
  for (const h of handoffs) {
    if (!h.fecha) continue;
    lista.push({
      fecha: h.fecha,
      actor: h.de,
      tipo: 'handoff',
      detalle: `${NOMBRES[h.de] ?? h.de} → ${NOMBRES[h.para] ?? h.para}${h.tarea ? ` (${h.tarea})` : ''} · ${h.estado}`,
      ref: h.id,
    });
  }
  // reverse() primero: con la misma fecha (resolución de minutos) queda arriba lo último escrito.
  return lista.reverse().sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, MAX_EVENTOS);
}

const clamp = (n) => (Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0);
const nivel = (pct, u) => (pct >= u.critico_pct ? 'critico' : pct >= u.aviso_pct ? 'aviso' : 'ok');

function generar(root, out, quiet) {
  const state = buildState(root);
  writeAtomic(out, `${JSON.stringify(state, null, 2)}\n`);
  if (!quiet) {
    const { total, avance_pct, por_estado } = state.resumen;
    console.log(
      `✓ ${rel(root, out) || out}: ${total} tareas (${por_estado.hecha} hechas, ${por_estado['en-curso']} en curso) · avance ${avance_pct}% · ` +
        `${state.alertas.length} alertas · ${state.errores.length} errores`,
    );
    for (const e of state.errores) console.log(`  ✗ ${e.archivo}: ${e.error}`);
    for (const a of state.alertas.filter((x) => x.nivel !== 'info')) console.log(`  ! ${a.texto}`);
  }
  return state;
}

function watch(root, out, quiet) {
  const p = paths(root);
  const dirs = [p.tasks, p.handoffs, p.config, path.join(root, 'graphify-out')].filter((d) => fs.existsSync(d));
  let timer = null;
  const disparar = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        generar(root, out, quiet);
      } catch (e) {
        console.error(`✗ ${e.message}`);
      }
    }, 150);
  };
  for (const d of dirs) fs.watch(d, disparar);
  // Si el presupuesto es compartido, mirar también ese archivo.
  try {
    const data = fs.existsSync(p.budget) ? readYamlFile(p.budget) : null;
    if (data?.compartido) {
      const shared = path.resolve(p.config, String(data.compartido));
      if (fs.existsSync(shared)) fs.watch(shared, disparar);
    }
  } catch {
    // el error ya aparece en el estado generado
  }
  console.log(`… mirando ${dirs.map((d) => rel(root, d)).join(', ')} (Ctrl+C para salir)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const root = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
  const out = args.out ? path.resolve(String(args.out)) : paths(root).state;
  const state = generar(root, out, Boolean(args.quiet));
  if (args.watch) watch(root, out, Boolean(args.quiet));
  else if (args.strict && state.errores.length) process.exit(1);
}
