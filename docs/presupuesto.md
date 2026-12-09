# Presupuesto

Fuente de verdad: `config/ai-budget.yaml`.

- **Planes:** Claude Pro, ChatGPT Plus (Codex) y Cursor Pro, de 20 USD/mes cada uno.
- **Límites:** se cargan solo después de que el humano los confirma. Ver [[limites-planes-2026-10]].
- **Ventanas:** cada herramienta tiene una o más (sesión de 5 h, semanal, mensual), cada una con `consumo_pct`, `fuente` (`estimado`, `panel` o `medido`) y `proximo_reinicio`.
- **Medido:** `scripts/medir-consumo.mjs` (o `npm run medir`) lee Codex y Claude en la PC y actualiza el YAML con `fuente: medido` cada 3 min si corrés el panel con `--watch`.
- **Claude en la app de escritorio:** la barra de estado no corre ahí. Claude lee el consumo real con la herramienta `get_usage` de la app al empezar y al cerrar cada tarea (regla en `CLAUDE.md`).
- **Antigüedad:** `actualizado` guarda fecha y hora; el panel muestra "act. hace X". Si el reinicio ya pasó y nadie volvió a medir, la ventana dice "sin medir" (para decidir cuenta como 0%).
- **Consumo:** cada IA suma una estimación al cerrar una tarea con `scripts/consumo.mjs`. El humano lo corrige con el panel real usando `--fuente panel`.
- **Tokens por proyecto:** `scripts/lib/tokens.mjs` suma lo que gastó cada proyecto leyendo la PC (historiales de Claude, sesiones de Codex por carpeta, logs de Cursor del despachador). "Nuevos" = sin caché. Se ve en el panel (ver [[panel-remoto]]). Cursor usado a mano no queda registrado.
- **Historial:** cada `consumo.mjs` agrega una línea a `config/consumo-historial.jsonl` (usá `--actor <vos>`). Se ve en la solapa Consumo del panel y en el log de eventos.
- **Paneles oficiales:** `panel_url` de cada herramienta (Claude: claude.ai/settings/usage · Codex: chatgpt.com/settings/usage · Cursor: cursor.com/dashboard/spending).
- **Umbrales:** aviso al 70%, crítico al 90%.

## La regla

Nunca se sugiere mejorar el plan, subir de nivel, comprar créditos ni contratar otra IA. Cerca del límite solo se puede:
1. bajar de modelo ([[ruteo]] §3),
2. repartir a otra herramienta,
3. reordenar la cola,
4. pausar hasta el reinicio y avisar cuándo es.

Varios proyectos pueden compartir un único `ai-budget.yaml` con `compartido: <ruta>`. `scaffold.mjs` lo configura solo.
