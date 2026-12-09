# Publicador KV

`npm run panel` arranca el publicador junto con los vigilantes locales. También se puede correr `node scripts/publicar.mjs --watch`; toma `publicar_cada_s` de `config/despacho.yaml` (default 180 segundos), con corridas secuenciales. `--seco` informa hash, tamaño y próximo intento sin escribir archivos ni hacer PUT.

El humano configura `account_id`, `namespace_id` y `token` en `~/.orq/cloudflare.json`, fuera del repo (ver [[panel-remoto]]). Si falta o es inválido, el publicador avisa sin fallar. No imprime credenciales, cuerpos remotos ni detalles de excepciones.

`~/.orq/publicar.json` guarda `dia` (UTC), `escrituras`, `hash` y `destino`. Reserva cada intento antes del PUT: los errores también consumen el tope conservador de 450 por día. Sólo guarda el hash tras confirmar éxito. Ignora todos los campos `generado`; preserva el hash entre días y vuelve a publicar si cambia el namespace.

Un bloqueo `publicar.json.lock` evita corridas concurrentes. Si un proceso se corta abruptamente, queda el bloqueo: el humano debe verificar que no haya otro publicador activo antes de retirarlo. Un contador corrupto detiene la publicación para no reiniciar accidentalmente el cupo.

`/api/estado` arma [[tokens-por-proyecto]] y estado global en local. En Pages lee `ESTADO.get('estado-global')`, devuelve 404 sin binding o valor, y queda protegido por Basic auth. Ambas respuestas usan `cache-control: private, no-store`.

Referencia del PUT: [API oficial de Cloudflare KV](https://developers.cloudflare.com/api/resources/kv/subresources/namespaces/subresources/values/methods/update/). La configuración de la cuenta y la prueba en vivo corresponden al humano (T-022).
