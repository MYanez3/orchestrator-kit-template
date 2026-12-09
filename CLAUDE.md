@AGENTS.md

## Solo para Claude Code

- Cuando el humano te pida orquestar, sos la **Orquestadora** (ver Roles en AGENTS.md).
- Plan Pro: no uses `/model fable` ni `best`, porque Fable se cobra con usage credits. Si aparece el aviso de "usage credits", elegí seguir con el modelo por defecto.
- Para delegar en subagentes, fijá un modelo liviano (`haiku` o `sonnet`) en su definición.
- **Consumo real de Claude.** La barra de estado solo mide en la terminal; en la app de escritorio no hay otra fuente automática. Si tenés la herramienta `get_usage` de la app (`mcp__ccd_session_mgmt__get_usage`), consultala al empezar y al cerrar cada tarea, y cargá lo que devuelva: `node scripts/consumo.mjs claude-code sesion_5h <N> --fuente panel --reinicio "AAAA-MM-DD HH:MM" --actor claude-code` (lo mismo con `semanal`). Nunca informes un porcentaje sin decir de cuándo es, y no confundas la ventana de 5 h con la semanal.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
