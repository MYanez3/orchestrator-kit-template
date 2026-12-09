# Auditoría del panel (T-056)

Panel de `npm run panel` después de [T-054](../tasks/T-054-redisenar-el-panel-con-el-estilo-del.md) y [T-055](../tasks/T-055-cambio-de-tema-con-onda-en-el-panel.md), revisado con las skills `design-taste-frontend` y `redesign-existing-projects` (2026-12-09).

**Lectura de diseño:** herramienta interna de un dev (un solo usuario), lenguaje "dark tech / terminal", anclada en el avatar ASCII del autor. Diales: variación 4, movimiento 5, densidad 7.

`design-taste-frontend` se declara fuera de alcance para dashboards (§13). Por eso, de ella solo se aplican los "AI tells" visuales (§4.2, §4.4, §9). `redesign-existing-projects` sí aplica completa.

## Veredicto

**Mitad propio, mitad genérico.**

- **Lo propio:** el avatar ASCII con glitch, el banner de caja del instalador, la grilla de puntos tipo terminal y el grafo con las herramientas reales. Eso no lo hace una IA por defecto, y se queda.
- **Lo genérico:** la capa que le puse encima repite la huella típica de la IA:
  - el gradiente azul-violeta repartido por todos lados;
  - los brillos de fondo;
  - los rótulos en mayúsculas monoespaciadas;
  - los puntos de color y los "·" en todas las líneas.

## Hallazgos

| # | Qué | Regla | Dónde |
|---|---|---|---|
| 1 | El gradiente cian → azul → violeta aparece en la barra global, el anillo, el indicador de solapas, los marcadores ▍ y el banner. Es la estética "AI purple/blue". Como es de la marca, vale en el banner, pero no repartido. | LILA RULE (§4.2); "Purple/blue AI gradient" (redesign) | `--grad` en `.global .bar`, `#ring-grad`, `h2::before` |
| 2 | Hay dos manchas radiales de fondo (azul y violeta) más un halo en el centro del grafo. Es el "dark mesh" de manual. | Anti-default (§0.D) | `:host(:not([theme="light"]))`, `.graph` |
| 3 | Brillos: sombra de color bajo cada nodo y `drop-shadow` en las aristas activas. | NO neon/outer glows (§9.A) | `.node` box-shadow, `.edge.on` |
| 4 | Hay 7 rótulos en mayúsculas mono con tracking (ORQUESTACIÓN, ALERTAS, CONSUMO, EVENTOS, ORQUESTADORA, solapas plegables). Es la firma "eyebrow". | EYEBROW RESTRAINT (§4.7); "All-caps subheaders everywhere" (redesign) | `h2`, `.top h1`, `.node.center h3` |
| 5 | "·" como separador universal: 23 usos ("6 tareas · 2 hechas · 2 en curso", "Cursor · Cursor · consumo"). | Middle-dot rationed (§9.F) | stats, meta, log |
| 6 | Punto de color delante de cada herramienta, cada evento y cada fila de tokens. En los nodos identifica la herramienta; en el log y en los tokens es decoración. | Decorative dots (§9.F) | `.dot` en `renderLog`, `renderTokensCard` |
| 7 | La luz que sigue al cursor sobre las tarjetas de datos es movimiento por estilo sobre datos que se leen. | "Spotlight border" fuera de lugar; "data the user is reading should not move for style" (animate) | `--mx/--my` en `.node` |
| 8 | Brillo que recorre la barra de avance: micro-interacción "AI-feel" que no informa nada. | Perpetual micro-interactions (§5) | `.global .bar > span::after` |
| 9 | La solapa Consumo son tres tarjetas iguales en fila. | NO 3-column equal cards (§9.C) | `.cards` |
| 10 | Todo va en tarjeta con borde y sombra, aunque no haya jerarquía que marcar. | Cards only for hierarchy (§4.4); "Generic card look" (redesign) | `.panel` |
| 11 | Hay 8 radios distintos (4, 5, 6, 7, 8, 10, 14 y 99 px) sin una regla escrita. | SHAPE CONSISTENCY LOCK (§4.4) | todo el CSS |
| 12 | Íconos de sol y luna dibujados a mano. | NO hand-rolled SVG icons (§3.C) | `ICONO_SOL`, `ICONO_LUNA` |
| 13 | En el tema claro el avatar se ve lavado: sus colores están pensados para fondo oscuro. | Hierarchy parity (§8.B) | `dibujarLogo` |
| 14 | "—" como valor vacío (3 usos). | EM-DASH BAN (§9.G) | `renderConsumo`, `renderLog` |

**Lo que pasa:** contraste AA, `prefers-reduced-motion`, `:focus-visible`, `transform` y `opacity` en las animaciones, nada de `transition: all`, cifras tabulares, nada de negro puro, nada de Inter, y un solo tema para toda la página.

## Cambios propuestos, por prioridad

1. **Un solo acento:** el cian `#00d7ff` para la barra, el anillo, el foco y la solapa. El gradiente queda solo en el banner y en el glitch del avatar. La Orquestadora pasa de violeta a neutro.
2. **Sin brillos:** se sacan las manchas de fondo, las sombras de color de los nodos y el `drop-shadow` de las aristas. La profundidad la dan la grilla de puntos y un borde.
3. **Títulos en minúscula normal**, sin tracking ni ▍. Las mayúsculas mono quedan solo para el banner.
4. **Afuera la luz bajo el cursor y el brillo de la barra.** El latido del nodo que trabaja se queda, porque marca un estado.
5. **Separadores:** líneas o columnas en lugar de "·". Los puntos de color quedan solo en los nodos.
6. **Consumo:** una fila por herramienta, con sus ventanas una al lado de la otra, en lugar de tres tarjetas iguales.
7. **Escala de radios:** 14 px para contenedores, 8 px para controles y 4 px para etiquetas.
8. **Íconos de sol y luna de Phosphor** (MIT), copiados al módulo, sin dependencia.
9. **Avatar en el tema claro:** paleta oscurecida para que no se lave. Y "–" o "sin dato" en lugar de "—".

**Aplicado** en [T-057](../tasks/T-057-aplicar-la-auditoria-al-panel.md) (2026-12-09).

Ver [[producto]].
