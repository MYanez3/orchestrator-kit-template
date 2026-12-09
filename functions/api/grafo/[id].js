// Protegido por el middleware del panel, igual que /api/estado.
export async function onRequestGet({ env, params }) {
  const id = params?.id;
  const valido = typeof id === 'string' && /^[a-z0-9-]+$/.test(id);
  const html = valido && env.ESTADO ? await env.ESTADO.get(`grafo:${id}`) : null;
  return new Response(html ?? 'Grafo no encontrado', {
    status: html == null ? 404 : 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store' },
  });
}
