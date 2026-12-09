# Ruteo de modelos

> Nombres verificados el **2026-10-03** en la documentación oficial (fuentes al pie) y **confirmados por el humano** el mismo día.
> Los nombres cambian seguido. Si un modelo no aparece en tu selector, avisá y usá la alternativa de la tabla. Nunca inventes otro nombre.

## 1. Clasificar la tarea

| Complejidad | Señales | Ejemplos |
|---|---|---|
| `mecanica` | No hay decisiones de diseño, el resultado es obvio y toca pocos archivos | renombrar, formatear, boilerplate copiando un patrón existente, mover archivos, actualizar docs, tests de casos ya definidos |
| `rutina` | Decisiones locales, spec clara, un módulo | feature acotada con criterios claros, bugfix con reproducción, refactor local, script nuevo |
| `compleja` | Arquitectura, ambigüedad o impacto en varias partes | specs, diseño, debugging sin reproducción clara, refactor transversal, seguridad, revisar handoffs críticos, orquestar |

Si dudás entre dos niveles, elegí el más bajo y anotá en "Contexto" qué te haría subirlo.

## 2. Asignar herramienta y modelo

El campo `modelo` de la tarea lleva el valor exacto de la columna en `código`.

| Complejidad | 1ª opción | 2ª (si la 1ª está en aviso) | 3ª |
|---|---|---|---|
| `mecanica` | Codex · `gpt-6-luna` | Cursor · `Composer 2.5` | Claude Code · `haiku` |
| `rutina` | Cursor · `Composer 2.5` | Codex · `gpt-6.1-sol` (esfuerzo `light` o `medium`) | Claude Code · `sonnet` |
| `compleja` | Claude Code · `opusplan` | Codex · `gpt-6.1-sol` (esfuerzo `high`) | Cursor · `Grok 4.7` |

Por qué este orden:
- **Claude Pro** es el que tiene el límite más ajustado y además hace de orquestadora, así que se reserva para lo complejo. Con `opusplan`, Opus planifica y Sonnet ejecuta.
- **Codex en Plus** estima 350–3.000 mensajes locales cada 5 h con `gpt-6-luna`, y Luna está pensado para tareas claras y repetibles. Absorbe lo mecánico.
- **Cursor Pro** tiene un pool "Cursor Models" (Composer 2.5, Grok 4.7/4.6/4.5) con bastante más uso incluido que el pool de modelos de terceros. Absorbe lo de rutina.
- `Grok 4.7` como 3ª opción para lo complejo no tiene calidad comprobada en este kit. Revisalo en las primeras tareas.

**Trabajo de la orquestadora** (Claude Code): `sonnet` para el día a día (mover tareas, revisar handoffs) y `opusplan` para specs y arquitectura.

**Tareas con imágenes** (skills `imagegen-frontend-web`, `imagegen-frontend-mobile` e `image-to-code`): dueño `codex`, sin importar la complejidad. Codex genera imágenes con su herramienta `image_gen` incluida en el plan. Claude Code no genera imágenes. Ver [[skills-diseno]].

## 3. Bajar de modelo cuando una herramienta pasa el umbral de aviso

| Herramienta | Escalera (de más pesado a más liviano) |
|---|---|
| Claude Code | `opus` → `opusplan` → `sonnet` → `haiku` |
| Codex | `gpt-6.1-sol` high → `gpt-6.1-sol` medium → `gpt-6.1-sol` light → `gpt-6-luna` |
| Cursor | modelos del pool "Other Models" → `Grok 4.7` → `Composer 2.5` |

Si bajar de modelo no alcanza, se reparte a otra herramienta, se reordena la cola o se pausa (AGENTS.md, regla 1).

## 4. Prohibidos: generan cobros fuera del plan o queman el límite

- **Claude Code:** `fable`, `best`, `claude-fable-5` y `claude-fable-5-1`. En Pro, Fable 5 y 5.1 no entran en el plan y se cobran con usage credits. Tampoco se usan usage credits ni API Console. Si existe la variable `ANTHROPIC_API_KEY`, Claude Code factura por API en vez de usar el plan: avisale al humano.
- **Codex:** `GPT-6 Astra` (en Plus se estiman solo 5–45 mensajes cada 5 h), modo Fast (consume 2,5x del límite incluido), Max y Ultra (Ultra lanza subagentes). Tampoco se compran ChatGPT credits. `gpt-5.5` se retira el 14/10/2026: no usarlo. Tampoco el modo CLI de la skill `imagegen` (`scripts/image_gen.py`), porque pide `OPENAI_API_KEY` y factura por API.
- **Cursor:** variantes "(Fast)", Auto (factura al precio del modelo al que rutea y puede consumir del pool Other Models sin que se note) y on-demand usage.

Para cualquiera de estos hace falta un pedido explícito del humano. Nunca lo sugieras vos.

## 5. Estimar el consumo al cerrar una tarea

1. Si el humano te pasó el valor real del panel, cargá ese: `node scripts/consumo.mjs <herramienta> <ventana> <N> --fuente panel`.
2. Si no, sumá una estimación con `+N` puntos sobre la ventana más corta. Es una **heurística que hay que calibrar** con los paneles reales, no un dato oficial. Calibración del 03/10: dos tareas de rutina con navegador en Claude Code consumieron unos 19 puntos de la ventana de 5 h.

| Complejidad | Claude Code (sesión 5 h) | Codex (5 h) | Cursor (mensual) |
|---|---|---|---|
| mecánica | +3 | +1 | +1 |
| rutina | +9 | +4 | +2 |
| compleja | +20 | +10 | +4 |

## Catálogo verificado (2026-10-03)

**Claude Code (Pro).** Alias: `haiku`, `sonnet` (→ Sonnet 5.5), `opus` (→ Opus 5.5), `opusplan`, `sonnet[1m]`, `opus[1m]`. `/model` muestra lo que tu cuenta tiene disponible.

**Codex (Plus).** `gpt-6.1-sol` (recomendado para lo complejo), `gpt-6-sol`, `gpt-6-luna` (tareas claras y de mucho volumen) y GPT-6 Astra (el más capaz, pero muy caro en Plus). Los GPT-5.6 Sol/Terra/Luna siguen disponibles durante el rollout. Esfuerzo: Light (Low en la CLI), Medium, High y Extra High, además de Max y Ultra.

**Cursor (Pro).** Pool *Cursor Models*: `Composer 2.5`, `Grok 4.7`, `Grok 4.6`, `Grok 4.5` (con variantes "(Fast)"). Pool *Other Models*, al precio de API por millón de tokens de entrada/salida: Claude Sonnet 5.5 ($2/$10), Claude Opus 5.5 ($4/$20), Claude Fable 5.1 ($10/$50), GPT-5.6 Luna ($0,2/$1,2), GPT-5.6 Terra ($2/$12), GPT-5.6 Sol ($4/$20), Gemini 3.8 Flash ($0,75/$3,5), Gemini 3.1 Pro ($2/$12) y otros.

## Fuentes

- Claude Code, alias de modelos: https://code.claude.com/docs/en/model-config
- Fable en Pro (usage credits): https://support.claude.com/en/articles/15424964-claude-fable-models-on-your-plan
- Codex, modelos: https://learn.chatgpt.com/docs/models
- Codex, planes y límites: https://learn.chatgpt.com/docs/pricing
- Cursor, modelos y pools: https://cursor.com/docs/models-and-pricing
- Cursor, uso y límites: https://cursor.com/help/models-and-usage/usage-limits
