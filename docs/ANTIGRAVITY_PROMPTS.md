# Prompts secuenciales para Antigravity

Ejecuta un prompt por vez en Antigravity con el directorio `/home/leonardo/Projects/App-de-Calificaciones` abierto. Revisa el diff y el informe antes de avanzar. Si encuentras código que contradice el contexto, informa evidencia y actualiza el documento antes de asumir la regla correcta.

## Prompt 0 — inspección y ejecución local

```text
Lee AGENTS.md, README.md, docs/PROJECT_CONTEXT.md y docs/ROADMAP.md. Inspecciona el código y ejecuta la aplicación local con npm run dev. No cambies lógica de producto ni diseño. Confirma qué URL local queda disponible, si la app compila y qué problemas impiden usarla. Revisa la configuración Git sin publicar ni hacer push. Devuélveme un informe breve con archivos/rutas relevantes, comandos ejecutados, hallazgos ordenados por impacto y el siguiente paso recomendado. Si hay errores, corrige solo lo indispensable para que el entorno local arranque y explica el cambio.
```

## Prompt 1 — contrato de reglas y datos

```text
Lee primero AGENTS.md y toda la documentación de docs/. No implementes todavía cambios grandes de código. Inspecciona tipos y flujos actuales. Propón un contrato de dominio configurable para múltiples competencias: categorías anidadas, modalidades, rondas, participantes, rúbricas versionadas, criterios y pesos, panel variable de jueces por ronda, calificaciones, penalizaciones, ausencias, empate, deliberación y publicación. El panel puede variar por categoría: 3–5 jueces amateur y hasta 10 en profesional/élite son ejemplos, no límites fijos. Calcula cobertura y quórum contra el panel asignado. Cada juez asignado evalúa todos los criterios; no se asignan jueces por criterio. Separa lo confirmado por el usuario de decisiones que debe definir cada organización. Usa el Festival Mundial de Salsa de Cali solo como ejemplo de configuración. Actualiza docs/PROJECT_CONTEXT.md con el contrato propuesto y cualquier pregunta pendiente, y reporta una migración incremental con impacto en datos. No inventes reglas de cálculo oficiales.
```

## Prompt 2 — autenticación, autorización y datos sensibles

```text
Implementa la etapa 2 de docs/ROADMAP.md únicamente después de leer AGENTS.md y PROJECT_CONTEXT.md. El servidor debe autenticar usuarios y autorizar cada operación por rol y competencia. Elimina contraseñas (incluyendo hashes) de las respuestas y del estado de cliente; usa almacenamiento de contraseñas seguro, sesiones protegidas, validación de entrada y auditoría apropiada. Sustituye los endpoints de lectura/escritura irrestricta del estado por operaciones con permisos. Migra datos existentes de forma segura sin perder competencia. No dejes cuentas/credenciales demo habilitadas para producción. No cambies visualmente la app. Añade verificaciones automatizadas de acceso válido, inválido y privilegios. Al terminar informa diff, migración, riesgos, verificaciones y cómo crear el primer superadministrador local.
```

## Prompt 3 — calificación, empates y debate

```text
Implementa la etapa 3 del roadmap según el contrato documentado. Conserva hasta dos decimales y admite botones de incremento rápido configurables (por ejemplo 0.25 y 0.50) además de entrada manual. Calcula en el servidor usando la rúbrica versionada de la ronda. Calcula cobertura y quórum contra el panel de jueces asignados a esa ronda: nunca asumas diez jueces ni cuentes jueces no asignados. Muestra como provisional cualquier resultado sin cobertura requerida. Corrige el tratamiento de ausencias para que un juez no retire por sí solo a un participante de todo el evento. Detecta empates de puestos de podio y notifica a todos los jueces asignados a la ronda. Mantén solicitudes de debate, votos, mensajes y notificaciones separados; limpiar notificaciones nunca modifica votos. Implementa deliberación y resolución únicamente con reglas aprobadas/configuradas para la competencia y registra quién decidió y cuándo. Añade pruebas de cálculos, empate, ausencia y concurrencia. No rediseñes todavía.
```

## Prompt 4 — persistencia y offline

```text
Implementa la etapa 4 del roadmap. La app debe seguir permitiendo capturar calificaciones locales sin internet, y también soportar un servidor local compartido por LAN sin acceso a internet. Usa persistencia durable, migraciones, operaciones idempotentes y control de conflictos; evita reemplazar toda la base desde el cliente. En dispositivo aislado, guarda una cola durable y permite exportar/importar cambios con validación de esquema y resolución visible de conflictos. Comunica con claridad qué está local, pendiente, confirmado o en conflicto. Incluye respaldo/restauración y verifica dos jueces escribiendo simultáneamente, caída/reinicio del servidor, LAN sin WAN y reconexión. No prometas sincronización entre equipos sin una red común.
```

## Prompt 5 — configuración y operación de competencia

```text
Implementa la etapa 5 con las entidades y permisos documentados. Permite al superadministrador crear competencia, categorías/subcategorías, modalidades, rondas, rúbricas, criterios/pesos y asignar un panel variable de jueces a cada ronda. Permite al administrador operar solo dentro de sus permisos. Los jueces asignados deben calificar a cada participante usando todos los criterios de esa ronda. La cantidad de jueces no es fija: prueba paneles de distintos tamaños, incluidos ejemplos de 3–5 y 10, y calcula el progreso frente al panel asignado a cada ronda. Permite a admin y superadmin importar participantes para la categoría y/o modalidad autorizada desde Excel/CSV y tablas de documentos Word; incluye mapeo de columnas, previsualización, validación de campos requeridos y duplicados, reporte de filas inválidas y confirmación antes de guardar. Contempla como campos iniciales nombres, apellidos, escuela/academia y dorsal, con posibilidad de campos adicionales configurables. Añade apertura/cierre de rondas, panel de cobertura de calificaciones y flujo de debate/podio. Prueba dos competencias con estructuras y reglas distintas para demostrar que el ejemplo de Cali no está codificado como regla global. Mantén la UI funcional y responsive sin pulido cosmético.
```

## Prompt 6 — PWA y responsive

```text
Implementa la etapa 6 del roadmap sobre los flujos ya estables. Configura service worker, instalación PWA, caché con versión/actualización segura y disponibilidad offline del shell. Verifica sincronización y persistencia de datos local; no caches secretos ni expongas credenciales. Revisa todos los flujos en anchuras de móvil, tableta y escritorio, navegación táctil/teclado, contraste y estados de conexión/conflicto. Corrige responsive sin cambiar reglas de negocio. Devuelve una matriz concreta de dispositivos/navegadores y límites conocidos.
```

## Prompt 7 — verificación antes de producción

```text
Ejecuta la etapa 7 del roadmap y no despliegues ni publiques nada. Añade/ejecuta pruebas unitarias, de integración y de flujo para autenticación/permisos, cálculos decimales, empate, cobertura, ausencia, debate, migraciones, concurrencia, offline/LAN y restauración de respaldos. Revisa seguridad y dependencias, datos de demostración, instalación/actualización PWA y exportación. Haz un ensayo con datos ficticios usando dos dispositivos en LAN sin internet y uno aislado si el entorno lo permite. Documenta resultados reproducibles, fallos y bloqueos; no declares producción lista si hay verificaciones pendientes.
```

## Prompt 8 — acabado visual final

```text
Solo después de aprobar los flujos y verificaciones de las etapas anteriores, refina la experiencia visual responsive. Mantén accesibilidad, jerarquía clara para jueces durante una presentación en vivo, controles táctiles grandes, lectura rápida de empates/estado de sincronización y uso en iluminación variable. No alteres cálculos, permisos ni datos. Revisa móvil, tableta y escritorio y documenta cualquier cambio funcional accidental.
```
