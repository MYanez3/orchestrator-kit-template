# Formato YAML

Los scripts no tienen dependencias, así que leen un **subconjunto** de YAML (`scripts/lib/yaml-lite.mjs`):

- **Sí:** mapas indentados con espacios, texto, números, `true`/`false`, `null`, texto entre comillas, listas `[a, b]` y listas con `- ` (también de mapas), y comentarios con `#`.
- **No:** tabs, bloques `|` y `>`, anclas ni mapas inline con contenido.

Si algo falla, `npm run state` muestra el archivo y la línea. Ver [[formato-tareas]].
