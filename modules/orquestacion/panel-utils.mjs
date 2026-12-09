/** Miles abreviados al estilo del panel (p. ej. 1,2 M). */
export function abreviarMiles(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 'sin dato';
  const abs = Math.abs(x);
  const coma = (v, d) => v.toFixed(d).replace('.', ',').replace(/,0$/, '');
  if (abs >= 1_000_000) return `${coma(x / 1_000_000, 1)} M`;
  if (abs >= 10_000) return `${coma(x / 1_000, 1)} k`;
  return new Intl.NumberFormat('es-AR').format(Math.round(x));
}

export function esEstadoGlobal(data) {
  return Array.isArray(data?.proyectos) && data.proyectos.length > 0;
}

export function estadoDesdeGlobal(global, projectId) {
  const list = global.proyectos ?? [];
  const pick = list.find((x) => x.id === projectId) ?? list[0];
  if (!pick) return { generado: global.generado, presupuesto: global.presupuesto };
  const est = pick.estado ?? {};
  return {
    ...est,
    generado: global.generado,
    presupuesto: global.presupuesto ?? est.presupuesto,
    proyecto: { ...(est.proyecto ?? {}), nombre: pick.nombre ?? est.proyecto?.nombre },
    tokens: pick.tokens,
    proyecto_id: pick.id,
  };
}

export function parsePanelHash(hash) {
  const raw = String(hash ?? '').replace(/^#/, '');
  if (!raw) return { p: null, tab: null };
  if (raw === 'consumo' || raw === 'codigo') return { p: null, tab: raw };
  const params = new URLSearchParams(raw);
  const p = params.get('p');
  const tab = params.get('tab');
  if (p || tab) return { p, tab: tab || null };
  return { p: null, tab: null };
}

export function buildPanelHash({ p, tab } = {}) {
  const params = new URLSearchParams();
  if (p) params.set('p', p);
  if (tab && tab !== 'orquestacion') params.set('tab', tab);
  const s = params.toString();
  return s ? `#${s}` : '';
}
/** Los grafos de la API viven en la raíz; los estáticos, junto al JSON. */
export function resolverGraphUrl(html, base, baseURI, generado = '') {
  const url = /^\/?api\/grafo\//.test(html)
    ? new URL(`/${html.replace(/^\//, '')}`, baseURI)
    : new URL(html, new URL(base, baseURI));
  url.searchParams.set('v', generado ?? '');
  return url.href;
}

// Cambio de tema en onda (T-055, igual que otro proyecto T-123): el tema nuevo se revela con un círculo
// que crece desde el botón. 1,5 s: lo eligió el humano en otro proyecto; es una acción poco frecuente.
export const ONDA_TEMA_MS = 1500;
export const ONDA_TEMA_CURVA = 'cubic-bezier(0.77, 0, 0.175, 1)';

/** El botón alterna según lo que se ve ahora. */
export function siguienteTema(oscuro) {
  return oscuro ? 'light' : 'dark';
}

/** Radio que cubre toda la ventana desde (x, y): la distancia a la esquina más lejana. */
export function radioOnda(x, y, ancho, alto) {
  return Math.hypot(Math.max(x, ancho - x), Math.max(y, alto - y));
}

/** Keyframes de clip-path para `::view-transition-new(root)`. */
export function keyframesOnda(x, y, radio) {
  return { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${Math.ceil(radio)}px at ${x}px ${y}px)`] };
}

/** Un click desde el teclado (Enter o Espacio) llega con detail 0: ahí el cambio es inmediato. */
export function esEventoTeclado(e) {
  return ['keydown', 'keyup', 'focus', 'focusin', 'focusout'].includes(e?.type) || (e?.type === 'click' && e.detail === 0);
}
