# Sistema de Calificación de Danza (PWA & Web)

Aplicación web progresiva (PWA) táctil y de alta precisión para juzgar y calificar competencias de danza en tiempo real, diseñada para hasta 10 jueces con accesos individuales, administradores y un superadministrador con control total del sistema.

---

## Estado de Construcción y Funcionalidades Recientes

- **Exportador de Informes en CSV en el Panel de Superadministrador**:
  - Exportación directa de la tabla de resultados finales y puntajes a un archivo CSV descargable con codificación UTF-8 BOM para compatibilidad total con Microsoft Excel, Google Sheets y LibreOffice.
  - Columnas estructuradas: Posición / Podio, Dorsal, Artista / Grupo, Categoría, Modalidad, Academia / Procedencia, Jueces que Evaluaron, Sumatoria de Criterios, Total de Deducciones, Puntaje Neto Final y Detalle individual por juez.
  - Exportación adicional de auditoría de puntuaciones en CSV.
- **Indicador Visual de Progreso en la Selección de Categoría**:
  - Banner general de avance con barra de progreso para el juez actual (`X de Y bailarines calificados (Z%)`).
  - Tarjetas de categoría con barra de progreso dinámica, conteo fraccionario y estados visuales claros (Pendiente, En progreso con porcentaje, y Completada con checkmark verde).
  - Barras de progreso consistentes dentro de cada modalidad al desplegar la categoría.
- **Sincronización en tiempo real**: Implementación con servidor Node.js/Express y API REST con persistencia en `server_db.json` y respaldo en `localStorage`.
- **Cálculo de puntaje final**: Sumatoria acumulativa de los 10 criterios de todos los jueces intervinientes, restando las deducciones/penalizaciones registradas para cada bailarín.
- **Debate y validación del podio**: Panel interactivo con votación de conformidad y muro de debate con comentarios en vivo entre jueces y la mesa técnica.
- **Importador Universal de Artistas**: Carga desde Excel (.xlsx, .csv), Word (.docx) y Google Drive / enlace web.
