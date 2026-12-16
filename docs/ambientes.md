# Ambientes: producción y pruebas

Como en Inventario: cada ambiente es su propio proyecto de Apps Script con sus propios datos en Drive.

| | Producción | Pruebas |
|---|---|---|
| Carpeta local | `C:\Users\Ciudad Maderas\reporteador` (rama `main`) | `C:\Users\Ciudad Maderas\reporteador-pruebas` (rama `pruebas`, worktree) |
| Apps Script | `.clasp.json` de la carpeta de prod | `.clasp.json` de pruebas (prod queda en `.clasp.prod.json`, fuera del repo) |
| Drive | «Reporteador Estadísticas» | «Reporteador Estadísticas PRUEBAS» (copia de prod del 16-dic-2026) |
| IDs | propiedades del script | `src/servidor/Entorno.js` (fuera del repo; ver `Config.entorno`) |
| Job local | `tools/job/config.json` y `tools/cobranza/config.json` de prod | los de la carpeta de pruebas: escriben en Drive PRUEBAS y en `reporteador-datos/pruebas/` |
| Tarea programada | «Reporteador Estadisticas - carga» | ninguna (se corre a mano) |

La app de pruebas enseña arriba una banda «AMBIENTE DE PRUEBAS · NO ES PRODUCCIÓN».

## Flujo
1. Se trabaja en la carpeta de pruebas (rama `pruebas`): `npx clasp push --force` y `npx clasp deploy -i <despliegue de pruebas>`.
2. Cuando se aprueba, se lleva a `main` (merge) y desde la carpeta de prod se publica como siempre.

Los datos (los Excel de «01. Estadisticas», los libros de Administración) se LEEN igual en los dos ambientes.
