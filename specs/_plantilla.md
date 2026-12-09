---
proyecto: Nombre del proyecto
version: 0.1
estado: borrador           # borrador | aprobada (la aprueba el humano)
creada: 2026-01-01
---

# Nombre del proyecto

## Objetivo

Qué problema resuelve y para quién, en 2–4 frases.

## Alcance

- Incluye: …
- No incluye (por ahora): …

## Stack

- Lenguaje / framework / hosting y por qué.

## Base de UI (solo proyectos web)

Borrá la sección si el proyecto no es web. Detalle y licencias en `docs/base-ui.md`.

- Base propuesta: shadcn/ui sobre Base UI, Tailwind v4, Motion, Phosphor, Geist. Elegida: sí / no / ajustada a: …
- Registros de componentes animados (opcional): Magic UI, Motion Primitives, React Bits. Fondos de hero: Paper Shaders (versión fija). Elegidos: …
- Los componentes de terceros se agregan al armar el proyecto, en sesión interactiva y con OK del humano. Nunca en una tarea despachada.
- Referencias visuales que eligió el humano: `docs/referencias/` (o "ninguna").

## Requisitos

1. R1 — …
2. R2 — …

## Restricciones

- Datos personales: solo en `private/`.
- Acciones irreversibles o sobre cuentas: siempre con confirmación humana.
- Presupuesto: solo con los planes de config/ai-budget.yaml.

## Reparto entre IAs

| Área | Herramienta | Complejidad típica |
|------|-------------|--------------------|
| …    | …           | …                  |

## Tareas iniciales

Se generan en `tasks/` (ver T-001…). Esta sección solo lista los IDs.

## Preguntas abiertas

- …
