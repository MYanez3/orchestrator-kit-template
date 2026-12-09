# Sincronizar el kit con los proyectos

Después de arreglar algo en el kit, `node scripts/sincronizar.mjs` muestra qué cambiaría en cada proyecto de `config/proyectos.yaml`, y `--aplicar` lo hace. No usa IA. Toma lo commiteado del kit.

- **nuevo:** el proyecto no tiene el archivo → se copia.
- **actualizar:** el proyecto tiene una versión vieja del kit, sin cambios propios → se reemplaza.
- **fusionar:** el proyecto tiene cambios propios que no chocan con los del kit → se combinan con `git merge-file`.
- **a mano:** el proyecto y el kit cambiaron lo mismo → no se toca; se avisa.

Las skills solo se actualizan si el proyecto ya las tiene (cada uno instala las suyas), y `skills-lock.json` no se toca. Se respetan los finales de línea de cada archivo. La lista de archivos del kit es la misma que copia `scaffold` (`scripts/lib/entradas-kit.mjs`).

`docs/producto.md` es contenido propio de cada proyecto (en el kit es el mapa del kit): sincronizar nunca lo copia ni lo toca. `scaffold` lo crea desde `docs/_plantilla-producto.md`, que sí viaja. La lista de estos archivos es `PROPIOS_DEL_PROYECTO` en `scripts/lib/entradas-kit.mjs`.

Lo normal es `--commit "Kit: <qué cambió>"`: aplica, corre los tests de cada proyecto y, si pasan, commitea exactamente los archivos que escribió. Si fallan, quedan escritos sin commitear (log en `logs/sincronizar-tests.log` del proyecto). Nunca armes el commit filtrando `git status` por carpeta: un archivo propio del proyecto en `docs/` no es del kit. Un proyecto: `--a ../Carpeta`.

Ver [[despachador]] y [[flujo]].
