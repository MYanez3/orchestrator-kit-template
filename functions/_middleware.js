// Cloudflare Pages Function: el panel solo se sirve con usuario y contraseña (HTTP Basic sobre HTTPS).
// Las credenciales son variables SECRETAS del proyecto en Cloudflare Pages: PANEL_USUARIO y PANEL_CLAVE
// (Settings → Variables and Secrets). Nunca van en el repo. Si no están configuradas, nadie ve nada (403).
// (Cloudflare Access quedó descartado: su plan gratis exige cargar una tarjeta.)
const enc = new TextEncoder();

// Comparación en tiempo constante (sobre hashes) para no filtrar información por timing.
async function igual(a, b) {
  const [ha, hb] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

const texto = (cuerpo, status, extra = {}) =>
  new Response(cuerpo, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...extra } });

// Base64 → texto UTF-8 (atob solo devuelve bytes: sin esto, tildes y ñ nunca coinciden).
function decodificar(b64) {
  try {
    const bytes = Uint8Array.from(atob(b64.trim()), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

export async function onRequest({ request, env, next }) {
  // trim: un espacio pegado sin querer al cargar el secreto en Cloudflare no tiene que dejar afuera al dueño.
  const usuario = String(env.PANEL_USUARIO ?? '').trim();
  const clave = String(env.PANEL_CLAVE ?? '').trim();
  if (!usuario || !clave) return texto('Panel protegido: falta configurar PANEL_USUARIO y PANEL_CLAVE en Cloudflare Pages (ver docs/panel-remoto.md).', 403);

  const auth = request.headers.get('Authorization') ?? '';
  if (/^basic /i.test(auth)) {
    const par = decodificar(auth.slice(6));
    const i = par.indexOf(':');
    if (i > 0) {
      const [okU, okC] = await Promise.all([igual(par.slice(0, i).trim(), usuario), igual(par.slice(i + 1).trim(), clave)]);
      if (okU && okC) {
        const res = await next();
        const r = new Response(res.body, res);
        r.headers.set('cache-control', 'private, no-store'); // nada del panel queda en cachés compartidas
        return r;
      }
    }
  }
  return texto('Necesitás usuario y contraseña.', 401, { 'WWW-Authenticate': 'Basic realm="Orquestacion", charset="UTF-8"' });
}
