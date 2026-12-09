# Contexto al compactar

Cuando Claude Code compacta la conversación, el resumen puede parafrasear o perder el último pedido. Dos hooks de `.claude/settings.json` lo cubren con Node local, sin gastar tokens del plan para correr:

- **PreCompact** → `node scripts/contexto.mjs guardar`: copia textuales los últimos 3 pedidos del humano con contenido (leídos del final del transcript; saltea confirmaciones cortas como "Dale" o "Sí, subilo" y las marcas de respuesta cortada) en `logs/contexto/<sesión>.json`. `logs/` no va a git y quedan solo los últimos 5.
- **SessionStart** con matcher `compact` → `node scripts/contexto.mjs inyectar`: imprime rama, archivos sin commitear, últimos commits, tareas y handoffs abiertos, reportes del kit abiertos y esos pedidos. Suma el mapa `docs/producto.md` si existe y tiene contenido. Claude Code lo agrega al contexto después de compactar.

El estado y los pedidos ocupan hasta 4.000 caracteres; el mapa usa todo lo que el estado deja libre hasta el tope total (con un estado corto, unos 8.800; con uno de 4.000, unos 4.800). Un recorte se señala con `…`: consultá el archivo para leer el resto. La salida completa tiene un tope de 9.000 caracteres, por debajo de los 10.000 del hook. El costo de contexto depende del contenido reinyectado.

Los dos salen siempre con código 0: en PreCompact, salir con 2 frenaría la compactación.

Formato verificado en la documentación oficial de hooks (code.claude.com/docs/en/hooks, 2026-10-09). Los proyectos los reciben con `scaffold` (copia `scripts/` y `.claude/settings.json`).

Ver [[producto]], [[flujo]] y [[graphify]].
