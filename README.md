# Reporteador de estadísticas y cobranza · Control Interno

Tablero del Reporte de Estadísticas (24 renglones) por producto, con el mes **en vivo** y **fotos** congeladas para comparar. Los números se calculan en la PC con Node y Google Apps Script solo muestra el tablero.

- `src/core/`: las reglas, sin servicios de Google. `Renglones` son los 24 renglones y el neto; `Producto` el catálogo y las reglas de producto; `Extrae` lee cada hoja; `Clasifica` arma los hechos; `Agrega` las tablas y comparaciones; `Calidad` revisa contra el oficial y el banco; `Detalle` los movimientos detrás de cada cifra.
- `tools/job/`: la carga. `cargar.cjs` lee "01. Estadisticas" (solo lectura), calcula y sube los cortes (`INICIO.json`, `VIVO_AAAA-MM.json`, `DETALLE_AAAA-MM.json.gz`) a la carpeta propia del sistema. Corre cada 15 min con una tarea programada.
- `src/servidor/`: Apps Script. Sirve la página (`Code`), entrega los cortes (`Api`, `Artefactos`) y toma las fotos (`Fotos`).
- `src/html/`: el tablero. `Index.html` junta las piezas; `estilos/` todo el estilo; `vistas/` cada pantalla; `js/` la lógica de pantalla.
- `tools/encontrados/`: el cruce de los Encontrados del ERP con los libros de bancos de Administración, Neodata y el CRM Casas.
- `docs/`: reglas de clasificación, la transcripción de la junta con Administración y la bitácora de lo que se ha hecho.
- `test/`: pruebas con meses reales. Los fixtures no van al repo.

Sin datos. Los Excel, los cortes y los tokens viven fuera del repo (`reporteador-datos/` y `~/.gcp`). Las carpetas de Administración y "01. Estadisticas" solo se leen.

```
npm test                # pruebas (con ESTADISTICAS_DIR apuntando a la copia local)
node tools/job/cargar.cjs --todo
npm run vista-previa    # tablero local con los cortes del job (no compartir: trae datos reales)
```

Al servir un `.html`, Apps Script borra lo que haya después de `//` o entre `/* */` aunque esté dentro de un texto de JavaScript. La prueba `html.test.cjs` lo revisa.
