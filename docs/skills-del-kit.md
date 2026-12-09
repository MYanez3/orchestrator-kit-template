# Skills propias del kit

Tres skills a pedido que escribió el kit (no vienen de terceros ni de `skills-lock.json`). No ocupan contexto fijo.

- `/new-project`: arranca un proyecto nuevo (estructura, entrevista, spec y tareas).
- `/resolver-reporte K-NNN`: resuelve un bug del kit reportado desde un proyecto. Junta evidencia, reproduce igual que en la realidad, escribe un test que falle, arregla, sincroniza y cierra el reporte. El prompt de `scripts/reportar-kit.mjs` ya empieza con este comando.
- `/revisar-skill <owner/repo>`: suma skills de terceros. Las lee completas en un commit fijo, decide automática o a pedido, las instala en las tres IAs y verifica que lo instalado sea lo revisado.

Las dos últimas son para el chat de la orquestadora del kit: `sincronizar` no las copia a los proyectos. Ver [[sincronizar]] y [[skills-diseno]].

No es una skill, pero el kit también trae `scripts/recorrer.mjs` (evidencia visual de una URL con Playwright): ver [[recorrer]].
