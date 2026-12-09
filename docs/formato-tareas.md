# Formato de tareas

Archivo: `tasks/T-NNN-slug.md`. La plantilla completa, con comentarios, está en `tasks/_plantilla.md`.

**Campos obligatorios:** `id`, `titulo`, `estado`, `dueño`, `complejidad`, `modelo`.
**Opcionales:** `esfuerzo`, `prioridad`, `depende_de`, `skills`, `requiere_aprobacion`, `motivo_espera`, `spec`, `creada`, `actualizada`.

`skills` lista las skills que la IA tiene que usar; tienen que estar instaladas y el despachador verifica que se abrieron (ver [[despachador]]).

Estados: `pendiente` → `en-curso` → `hecha`. Desvíos posibles: `bloqueada`, `esperando-humano` y `cancelada`.

- **Avance** = criterios marcados `[x]` / criterios totales. Una tarea `hecha` vale 100%. No hay campo de avance que mantener a mano.
- **`move.mjs`** no deja cerrar una tarea con criterios sin marcar (salvo con `--forzar`). Si tiene `requiere_aprobacion: true`, la manda a `esperando-humano`.
- **Historial**: una línea por evento, con el formato `- AAAA-MM-DD HH:MM · actor · evento · detalle`. Con esas líneas se arma el log del [[modulo-orquestacion]].

Ver también [[flujo]] y [[ruteo]].
