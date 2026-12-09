// El middleware de Pages protege también esta ruta con la clave del panel.
export async function onRequestGet({ env }) {
  const valor = env.ESTADO ? await env.ESTADO.get('estado-global') : null;
  return new Response(valor ?? JSON.stringify({ error: 'Estado no encontrado' }), {
    status: valor == null ? 404 : 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
  });
}
