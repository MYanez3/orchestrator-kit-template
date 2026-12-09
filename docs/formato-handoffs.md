# Formato de handoffs

Archivo: `handoffs/H-NNN-<tarea>-<de>-a-<para>.md`. Se crea con `node scripts/new.mjs handoff --tarea T-NNN --de <vos> --para <otra>`.

**Campos:** `id`, `tarea`, `de`, `para`, `estado` (`abierto` → `aceptado` → `cerrado`), `fecha` y `modelo_sugerido`.

**Secciones:** Qué se hizo · Qué falta · Cómo verificar · Riesgos y dudas.

Reglas:
- Escribilo para alguien que no tiene tu contexto: rutas exactas y comandos concretos.
- Nada de datos personales. Si hacen falta, escribí "ver private/…".
- El receptor lo marca `aceptado` al empezar y `cerrado` cuando ya no lo necesita.

En el [[modulo-orquestacion]], un handoff abierto aparece como una flecha punteada entre dos herramientas. Ver [[flujo]].
