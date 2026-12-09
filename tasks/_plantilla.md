---
id: T-000                  # T-NNN, único. Lo asigna scripts/new.mjs
titulo: Título corto en infinitivo
estado: pendiente          # pendiente | en-curso | bloqueada | esperando-humano | hecha | cancelada
dueño: cursor              # claude-code | cursor | codex | humano
complejidad: rutina        # mecanica | rutina | compleja  (ver config/model-routing.md)
modelo: Composer 2.5       # valor exacto de la columna "modelo" de config/model-routing.md
esfuerzo: null             # solo Codex: light | medium | high | extra-high (en la CLI light = low). null = default
prioridad: 2               # 1 alta · 2 normal · 3 baja
depende_de: []             # [T-001, T-002]: no arranca hasta que estén "hecha"
skills: []                 # [animate, test-driven-development]: la IA tiene que usarlas (config/skills.yaml → por_tipo)
requiere_aprobacion: false # true: al terminar pasa a esperando-humano, no a hecha
motivo_espera: null        # por qué está bloqueada o esperando al humano
spec: null                 # specs/<archivo>.md
creada: 2026-01-01
actualizada: 2026-01-01
---

## Objetivo

Qué tiene que existir cuando esta tarea esté hecha, en 1–3 frases.

## Criterios de aceptación

<!-- El avance se calcula con estos checkboxes. Que cada uno sea verificable. -->
- [ ] Criterio verificable 1
- [ ] Criterio verificable 2

## Contexto

Archivos, specs o notas que hace falta leer. Solo lo imprescindible (cada archivo cuesta tokens).

## Historial

<!-- Una línea por cambio: fecha · actor · evento · detalle. scripts/move.mjs la agrega solo. -->
- 2026-01-01 00:00 · orquestadora · creada · asignada a cursor (Composer 2.5)
