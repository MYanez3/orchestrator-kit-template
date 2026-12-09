---
name: resolver-reporte
description: Resuelve un bug del kit reportado desde un proyecto (reportes-kit/K-NNN). Reproduce, escribe un test que falle, arregla en el kit, sincroniza a los proyectos y marca el reporte como resuelto. Solo cuando el humano escribe /resolver-reporte.
disable-model-invocation: true
---

# /resolver-reporte K-NNN

Lo usa la orquestadora del kit (el chat de Claude Code abierto en el kit). El humano pega el prompt que imprimió `scripts/reportar-kit.mjs` en el proyecto, con la ruta del reporte. Español rioplatense, una pregunta por vez y solo si hace falta.

## 0. Crear la tarea

El arreglo es trabajo como cualquier otro: va como tarea del kit, para que quede en el estado, el panel y lo que reinyectan los hooks.

```bash
node scripts/new.mjs task --titulo "Resolver K-NNN: <título corto>" --dueño claude-code --complejidad rutina --modelo sonnet --tipo bug
node scripts/move.mjs T-NNN en-curso --actor claude-code
```

Completá objetivo, criterios (reproducir, test que falla, arreglo, sincronizar, cerrar el reporte) y contexto (la ruta del reporte). Tildá cada criterio con `node scripts/tildar.mjs T-NNN <n>` a medida que lo cumplís. `--tipo bug` pide `debugging-and-error-recovery` y `test-driven-development`: abrilas antes de empezar.

## 1. Leer y juntar evidencia

- Leé el reporte completo: qué pasa, archivos del kit, arreglo local. Si hay varios reportes del mismo bug (pasó con K-005, K-006 y K-007), resolvelos juntos.
- **La hipótesis del reporte no es la causa** hasta que la confirmes. En K-004 decía "Codex dejó el pipe abierto" y era un test colgado.
- Antes de teorizar, mirá lo que quedó escrito: `logs/despachador.log`, `logs/T-NNN-<herramienta>.log`, los commits de la rama `orq/T-NNN` y sus horarios, y los procesos vivos (solo leer; nunca cerrar procesos del humano sin preguntar).
- Si el reporte vino de otro chat, su transcript está en `~/.claude/projects/<carpeta>/` y dice qué comandos corrió.

## 2. Reproducir igual que en la realidad

- Mismas condiciones que el caso real: si el despachador enlaza `node_modules` y usa pipes, la prueba también. En K-004 una prueba con la salida a un archivo no colgaba y la real sí.
- Probá en un worktree temporal fuera del proyecto. Nunca toques el `node_modules`, los datos ni las tareas reales del proyecto.
- Para borrar un worktree: `borrarWorktree(root, dir)` de `scripts/lib/integracion.mjs` (primero saca los enlaces). **Nunca `git worktree remove` a mano** (K-003).
- Si no se puede reproducir, decilo y arreglá el mecanismo que lo permite (topes, logs), sin inventar la causa.

## 3. Test que falla primero

- Escribí el test antes del arreglo y miralo fallar con el código actual. Si pasa sin el arreglo, no reproduce el bug.
- Casos del despachador: `scripts/test/despachar-e2e.test.mjs` (CLI falsa, repo temporal). Lógica suelta: un test unitario en `scripts/test/`.
- Código con barras invertidas o regex: escribilo con Edit o Write, no con heredocs de bash (se comen las `\`).

## 4. Arreglar en el kit

- El arreglo mínimo que cubre el caso y los parecidos. `npm test` completo en verde. `graphify update .`.
- Si cambia cómo se usa algo: nota corta en `docs/` (por ejemplo `docs/despachador.md`) y, si es una regla para las IAs, una línea en `AGENTS.md`.
- Commit en el kit.

## 5. Pasarlo a los proyectos

- `node scripts/sincronizar.mjs`: revisá el plan. Lo que dice **A MANO** es un choque con cambios propios del proyecto: resolvelo vos, insertando solo lo nuevo.
- `node scripts/sincronizar.mjs --commit "Kit (T-NNN): <qué cambió>"`: aplica, corre los tests de cada proyecto y, si pasan, commitea exactamente los archivos que escribió. Si fallan, quedan escritos sin commitear y te dice dónde está el log.
- Nunca armes el commit filtrando `git status` por carpeta: un archivo propio del proyecto sin trackear en `docs/` o `scripts/` no es del kit (T-029).
- `node scripts/build-state.mjs --strict` en cada proyecto.

## 6. Cerrar el reporte

En el reporte del proyecto: `estado: resuelto` (dejá el comentario de la línea) y al final una sección:

```markdown
## Resolución (orquestadora del kit, AAAA-MM-DD)

Causa (confirmada o, si no se pudo, qué se descartó). Qué cambió en el kit. Cómo se probó: el test que fallaba y ahora pasa, números de npm test. Qué queda (límites, worktrees viejos, etc.).
```

Commit en el proyecto. Después cerrá la tarea del kit: `node scripts/move.mjs T-NNN hecha --actor claude-code --nota "<causa y arreglo en una línea>"` y commit.

## 7. Contarle al humano

- La causa en dos líneas, qué cambió, los tests (kit y proyectos) y qué queda.
- Push del kit: preguntá. Los proyectos solo se suben si tienen un repo propio para eso (en otro proyecto, el remoto `app` es solo `web/`: nunca subir `main` ahí).
