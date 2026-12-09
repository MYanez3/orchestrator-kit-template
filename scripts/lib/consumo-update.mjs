// Edición por líneas de config/ai-budget.yaml (compartida por consumo.mjs y medir-consumo.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { buildState } from '../build-state.mjs';
import { ahora, fail, paths, readText, readYamlFile, writeAtomic } from './kit.mjs';
import { formatScalar } from './yaml-lite.mjs';

export const FUENTES_VALIDAS = ['estimado', 'panel', 'medido'];

export function resolveBudgetFile(root) {
  const file = paths(root).budget;
  if (!fs.existsSync(file)) fail('no existe config/ai-budget.yaml');
  const local = readYamlFile(file);
  if (local?.compartido) return path.resolve(path.dirname(file), String(local.compartido));
  return file;
}

function locateVentana(lines, herramienta, ventana) {
  const indentOf = (l) => l.length - l.trimStart().length;
  const isContent = (l) => l.trim() !== '' && !l.trim().startsWith('#');

  const hIdx = lines.findIndex((l) => new RegExp(`^\\s+${herramienta}:\\s*(#.*)?$`).test(l));
  if (hIdx === -1) return fail(`no encontré el bloque "${herramienta}:"`);
  const hIndent = indentOf(lines[hIdx]);
  let hEnd = lines.length;
  for (let i = hIdx + 1; i < lines.length; i++) {
    if (isContent(lines[i]) && indentOf(lines[i]) <= hIndent) {
      hEnd = i;
      break;
    }
  }
  const vIdx = lines.findIndex((l, i) => i > hIdx && i < hEnd && new RegExp(`^\\s*-\\s+id:\\s*${ventana}\\s*(#.*)?$`).test(l));
  if (vIdx === -1) return fail(`no encontré "- id: ${ventana}" dentro de ${herramienta}`);
  const itemIndent = indentOf(lines[vIdx]);
  let vEnd = hEnd;
  for (let i = vIdx + 1; i < hEnd; i++) {
    if (isContent(lines[i]) && (indentOf(lines[i]) < itemIndent || (indentOf(lines[i]) === itemIndent && lines[i].trim().startsWith('-')))) {
      vEnd = i;
      break;
    }
  }
  return { lines, vIdx, vEnd, indentOf, itemIndent };
}

function setKeyInBlock(lines, vIdx, vEnd, indentOf, key, value) {
  const re = new RegExp(`^(\\s*(?:-\\s+)?${key}:)(\\s*)([^#]*?)(\\s+#.*)?$`);
  for (let i = vIdx; i < vEnd; i++) {
    const m = lines[i].match(re);
    if (m) {
      lines[i] = `${m[1]} ${formatScalar(value)}${m[4] ?? ''}`;
      return { lines, vEnd };
    }
  }
  const pad = ' '.repeat(indentOf(lines[vIdx]) + 2);
  lines.splice(vEnd, 0, `${pad}${key}: ${formatScalar(value)}`);
  return { lines, vEnd: vEnd + 1 };
}

function readProximoReinicio(lines, vIdx, vEnd) {
  const re = /^\s*proximo_reinicio:\s*(.*)$/;
  for (let i = vIdx; i < vEnd; i++) {
    const m = lines[i].match(re);
    if (m) {
      const raw = m[1].replace(/\s+#.*$/, '').trim();
      if (raw === 'null' || raw === '') return null;
      return raw.replace(/^["']|["']$/g, '');
    }
  }
  return null;
}

/**
 * @param {object} opts
 * @param {string} opts.file — ruta al ai-budget.yaml (ya resuelto compartido)
 * @param {'always'|'if-changed'|'never'} [opts.historial]
 * @param {boolean} [opts.rebuildState]
 * @param {number} [opts.medidoEn] — ms de cuándo se tomó el dato; si la ventana ya tiene uno más nuevo, no se pisa
 */
export function applyConsumoUpdate(root, opts) {
  const {
    herramienta,
    ventana,
    valorAbsoluto,
    fuente,
    reinicio,
    actor = null,
    historial = 'always',
    rebuildState = true,
    strict = true,
    medidoEn = null,
  } = opts;

  const file = opts.file ?? resolveBudgetFile(root);
  const data = readYamlFile(file);
  const h = data?.herramientas?.[herramienta];
  if (!h) {
    if (!strict) return { ok: false, skipped: true, motivo: 'herramienta' };
    fail(`"${herramienta}" no está en ${file}`);
  }
  if (h.limites_confirmados !== true) {
    if (!strict) return { ok: false, skipped: true, motivo: 'limites' };
    fail(`los límites de ${herramienta} todavía no están confirmados por el humano; no se registra consumo.`);
  }
  const v = (h.ventanas ?? []).find((x) => x?.id === ventana);
  if (!v) {
    if (!strict) return { ok: false, skipped: true, motivo: 'ventana' };
    fail(`"${ventana}" no es una ventana de ${herramienta}`);
  }

  // Una fuente vieja (p. ej. la barra de estado de hace horas) no pisa un dato cargado después.
  const previo = /\d{2}:\d{2}/.test(String(v.actualizado ?? '')) ? Date.parse(String(v.actualizado).replace(' ', 'T')) : NaN;
  if (medidoEn != null && Number.isFinite(previo) && medidoEn < previo) {
    return { ok: true, skipped: true, motivo: 'mas-viejo' };
  }

  const actual = Number(v.consumo_pct ?? 0);
  const nuevo = Math.max(0, Math.min(100, Math.round(Number(valorAbsoluto))));
  if (!Number.isFinite(nuevo)) {
    if (!strict) return { ok: false, skipped: true, motivo: 'valor' };
    fail(`valor inválido: ${valorAbsoluto}`);
  }

  let block = locateVentana(readText(file).split('\n'), herramienta, ventana);
  const reinicioAnterior = readProximoReinicio(block.lines, block.vIdx, block.vEnd);
  const reinicioNuevo = typeof reinicio === 'string' ? reinicio : reinicioAnterior;

  const cambioPct = nuevo !== actual;
  const cambioReinicio = typeof reinicio === 'string' && reinicio !== reinicioAnterior;
  const cambio = cambioPct || cambioReinicio;

  if (historial === 'if-changed' && !cambio) {
    return { ok: true, skipped: true, actual, nuevo, fuente, cambio: false };
  }

  let { lines, vIdx, vEnd, indentOf } = block;
  ({ lines, vEnd } = setKeyInBlock(lines, vIdx, vEnd, indentOf, 'consumo_pct', nuevo));
  ({ lines, vEnd } = setKeyInBlock(lines, vIdx, vEnd, indentOf, 'fuente', fuente));
  ({ lines, vEnd } = setKeyInBlock(lines, vIdx, vEnd, indentOf, 'actualizado', ahora())); // con hora: el panel muestra hace cuánto se midió
  if (typeof reinicio === 'string') {
    ({ lines, vEnd } = setKeyInBlock(lines, vIdx, vEnd, indentOf, 'proximo_reinicio', reinicio));
  }

  writeAtomic(file, lines.join('\n'));

  if (historial !== 'never' && (historial === 'always' || cambio)) {
    const registro = { fecha: ahora(), herramienta, ventana, de: v.consumo_pct ?? null, a: nuevo, fuente, actor };
    fs.appendFileSync(path.join(path.dirname(file), 'consumo-historial.jsonl'), `${JSON.stringify(registro)}\n`, 'utf8');
  }

  if (rebuildState) {
    const state = buildState(root);
    writeAtomic(paths(root).state, `${JSON.stringify(state, null, 2)}\n`);
  }

  return { ok: true, actual, nuevo, fuente, cambio: cambio || historial === 'always', reinicioAnterior, reinicioNuevo };
}
