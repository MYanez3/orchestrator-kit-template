# Base de UI

Base que `/new-project` propone para proyectos web (ver [[skills-del-kit]]). La elección queda en la spec, sección "Base de UI". Licencias verificadas el 2026-10-24 en cada repo o en npm.

| Qué | Para qué | Licencia | Enlace |
|---|---|---|---|
| shadcn/ui sobre Base UI | Componentes copiados al proyecto; Base UI como primitivas sin estilo | MIT (`shadcn` 4.22.1; `@base-ui/react` 1.9.0) | https://ui.shadcn.com · https://base-ui.com |
| Tailwind v4 | Estilos | MIT (`tailwindcss` 4.3.3) | https://tailwindcss.com |
| Motion | Animación en React | MIT (`motion` 14.6.0) | https://motion.dev |
| Phosphor | Íconos | MIT (`@phosphor-icons/react` 2.1.10) | https://phosphoricons.com |
| Geist | Tipografía | SIL OFL (`geist` 1.8.2) | https://vercel.com/font |
| Magic UI | Registro de componentes animados | MIT | https://github.com/magicuidesign/magicui |
| Motion Primitives | Registro de componentes animados | MIT | https://github.com/ibelick/motion-primitives |
| React Bits | Registro de componentes animados | MIT + Commons Clause: uso comercial sí; no se pueden vender ni redistribuir los componentes (solos, en pack o portados) | https://github.com/DavidHDev/react-bits |
| Paper Shaders (opcional) | Fondos de hero | Apache 2.0, pre-1.0: rompe en 0.0.x, fijar versión (última verificada: `@paper-design/shaders-react` 0.0.82) | https://github.com/paper-design/shaders |

## Cómo se usa

- Los componentes se agregan al armar el proyecto, **en sesión interactiva y con OK del humano**. Nunca en una tarea despachada: instalar dependencias y copiar código de terceros no se puede deshacer sin mirar.
- Las tareas de UI parten de lo que ya quedó instalado.
- Las referencias visuales que elige el humano van en `docs/referencias/` (ver su README).

## Prohibido

- Versiones pagas: Motion+, React Bits Pro, Aceternity Pro.
- Skills o MCP de Magic UI y Animate UI, y el MCP de shadcn. La skill oficial de shadcn la decide `/revisar-skill`.

Relacionado: [[skills-diseno]], [[presupuesto]].
