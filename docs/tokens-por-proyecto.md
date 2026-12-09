# Tokens por proyecto

`scripts/lib/tokens.mjs` exporta `tokensDeProyecto(rutaAbsoluta, opciones)`: devuelve `total`, `nuevos` y `por_ia` para Claude Code, Codex y Cursor. `nuevos` excluye las lecturas de caché. Complementa [[presupuesto]] y atribuye los worktrees del [[despachador]] al repo dueño.

Las fuentes predeterminadas son `~/.claude/projects/`, `~/.codex/sessions/` y `logs/*-cursor.log` del proyecto. Claude deduplica por `message.id`, incluidos subagentes; Codex descuenta `cached_input_tokens` de `input_tokens` para evitar contarlos dos veces; Cursor toma el último `usage`.

Codex lee una cabecera de 64 KiB para `session_meta` y busca el último acumulado desde el final. Codex y Cursor buscan hasta 16 MiB de cola: si allí no hay un registro completo, devuelven cero. No consulta la red ni recorre `private/`, `seguro/` o enlaces simbólicos.

La caché `~/.orq/tokens-cache.json` guarda tamaño, mtime, ids y contadores por archivo, sin conversaciones. `claudeDir` y `codexDir` reemplazan las carpetas de fuentes; `cache` acepta una ruta, un objeto compartido en memoria o `false`. No se releen fuentes sin cambios.

Fixtures: `scripts/test/tokens.test.mjs`. En Windows, usar `npm.cmd test`; ejecutar la suite sin `ORQ_ROOT` para que los tests existentes de marcadores usen sus fixtures temporales.
