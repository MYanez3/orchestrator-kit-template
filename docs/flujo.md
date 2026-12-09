# Flujo

1. **Spec**: el humano y la orquestadora la escriben con `/new-project`. Queda en `specs/`.
2. **Tareas**: la orquestadora parte la spec en `tasks/T-NNN-*.md` y le asigna a cada una dueño y modelo según [[ruteo]].
3. **Ejecución**: cada herramienta toma su tarea, la mueve a `en-curso`, marca los criterios y la cierra. Ver [[formato-tareas]].
4. **Traspaso**: si sigue otra herramienta, se escribe un handoff. Ver [[formato-handoffs]].
5. **Humano**: aprueba lo que quedó en `esperando-humano` y corrige el consumo. Ver [[presupuesto]].
6. **Estado**: `scripts/build-state.mjs` junta todo en `orchestration-state.json`, que es lo que muestra el [[modulo-orquestacion]].

Comandos habituales:

| Qué | Comando |
|---|---|
| Regenerar el estado | `npm run state` |
| Panel en vivo | `npm run panel` → http://localhost:4173 |
| Nueva tarea | `node scripts/new.mjs task --titulo … --dueño … --complejidad … --modelo … [--tipo pantalla,bug]` |
| Mover una tarea | `node scripts/move.mjs T-NNN en-curso --actor cursor` |
| Registrar consumo | `node scripts/consumo.mjs codex sesion_5h +4` |
| Tests del kit | `npm test` |
