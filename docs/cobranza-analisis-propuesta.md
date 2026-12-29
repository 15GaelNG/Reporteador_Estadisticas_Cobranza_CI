# Propuesta: el «Análisis de Cobranza» dentro del Reporteador

Borrador de diseño (dic-2026). Junta tres propuestas de UI/UX (pantallas, indicadores, interacción y permisos) y lo que se comprobó en los libros mensuales de CI. Ya está en pruebas: Resumen, Capital e interés, Cobranza ideal, Cartera vencida, Día de corte y Año (enero a noviembre de 2026).

## Regla de oro: es un port

Decisión del 22-dic-2026: **se hace lo mismo que el reporte original de CI**, con sus mismas fórmulas y filtros. Lo que en este documento aparece como «corrección» (promedio ponderado, renombres, quitar cuadros) solo entra si CI lo pide; mientras tanto se replica el original y la diferencia se anota en el ⓘ.

## La idea en una línea

Una vista nueva, **«Cobranza del mes»**, que contesta «¿los clientes pagaron lo que debían?» con el mismo COMER que ya usa «Desde el banco», y que se liga a ella para responder «¿y ese dinero llegó?».

## Dónde vive

- Sección **Cobranza** del menú, primer renglón: «Cobranza del mes» · Cumplimiento · Sin identificar.
- Una sola vista con pestañas tipo carpeta. Mes y empresa se eligen una vez, en la barra de arriba, y valen para todas las pestañas.

| Pestaña | Láminas actuales | Qué muestra |
|---|---|---|
| Resumen | 5, 6, 7, 8, 9 | Lo esperado contra lo cobrado, por empresa; de qué se compone lo cobrado (tipo de pago × capital, interés, moratorio); línea puente con el banco |
| Cartera vencida | 3, 4 | Empresa × CASA / JURÍDICO / VENTA; «solo pagaron enganche» como tabla |
| Día de corte | 11 | Día 1..31 × empresa (la única con barras en la celda: la forma es el mensaje) |
| ~~Jurídico~~ | 1, 2, 12 | Quitada de la pantalla el 28-dic-2026 (pedido del usuario): no hay archivo de entregas a Jurídico. Diseño: propuestos → enviados → en Jurídico hoy; semanas × plaza; por enviar por proyecto |
| Año | 13 | Mes × indicadores, cada mes marcado Real / Reconstruido por CI / ≈ Estimado / Publicado por CI |

La lámina 10 («Recuperado con gestión») sale hasta que haya un archivo de gestiones confiable. Entonces vuelve como columna del Resumen.

## Indicadores (todos los % son Σ numerador ÷ Σ denominador, nunca promedio de %)

| Indicador | Fórmula | Nota |
|---|---|---|
| Lo esperado del mes | Σ PLAN DE CRÉDITO, foto del día 1, CASA + VENTA, sin enganche ni contado (catálogo) | Antes «cobranza ideal» |
| Cobrado del mes | Σ COMER con Obs CI 1 = MES CORRIENTE (total aplicado: capital + interés + moratorio) | Decidido: incluye moratorio, como el original |
| Cumplimiento del mes | Cobrado del mes ÷ Lo esperado | |
| Cartera vencida | Σ MENSUALIDAD TOTAL con MESES ADEUDO ≥ 1, foto de fin del mes anterior | Igual que el Excel |
| Recuperado de vencido | Σ COMER con MES VENCIDO | % = ÷ cartera vencida **sin Jurídico** (CASA + VENTA), como el Resumen del anual |
| CD + TI | Σ COMER con CESIÓN DE DERECHOS o TRASPASO INTERNO y documento PLAN DE CREDITO | Regla comprobada al centavo |
| Cobertura total | (Cobrado del mes + Recuperado de vencido + CD+TI) ÷ Lo esperado | El «86.5%» de junio con su nombre honesto; puede pasar de 100% |
| Adelantado | Σ COMER con MES ADELANTADO | Solo monto |
| Moratorio cobrado | Σ moratorio | Aparte |

Se quitan: el «promedio» simple de %, el cuadro «ideal + cartera vencida» (sumaba lo cobrado) y la columna IVA (siempre 0; se valida al cargar).
Se renombra: «Lotes en jurídico por año» → «Jurídico por año en que empezó el adeudo».

## Puente con «Desde el banco»

**Pendiente, sin lugar en pantalla** (28-dic-2026: se quitó el mensaje que lo anunciaba). Solo se puede armar para meses con banco en el sistema (hoy, noviembre) y requiere ligar cada pago del COMER con su depósito.

Tabla en cascada por empresa:

1. Cobrado según el COMER
2. − Traspasos internos (no traen dinero nuevo)
3. = Debió verse en el banco
4. Visto en el banco y ligado al COMER («Desde el banco»)
5. Diferencia, separada en: llegó en otro mes · sin ligar todavía (→ Sin identificar)

Las cesiones de derechos **sí** llegan al banco (nov-2026: «Desde el banco» encontró depósitos con ese tipo), así que no se restan.

## Cómo se arma (tools/cobranza)

1. `fotos.py` deja la caché del análisis (fotos de cartera y pagos en parquet): libros de CI, API de Cobranza,
   reporte de TI, hojas Editado del COMER y pagos de NeoData.
2. `validar.py` reconstruye cada foto real desde la siguiente y guarda el error (validacion.json).
3. `analisis.py` arma COB_MES.b64 (meses de los libros + meses estimados + totales publicados) y `subir.cjs` lo sube.

Donde un libro de CI no coincide con su propia hoja o con el COMER, el mes lleva una nota con la diferencia
(se muestra lo del libro: port fiel).

## Datos y carga

- CI deja cada mes en Drive: foto de cartera de cierre, foto del día 1, COMER, entregas a Jurídico y (más adelante) gestiones. El proceso local los toma, como hoy.
- Validaciones: la fecha de la foto se lee del contenido; columnas por nombre; número de lotes ±2% contra el mes anterior; Obs CI 1 dentro del catálogo; capital + interés + moratorio = total.
- **Catálogo de «próximo concepto»**: cada valor nuevo detiene el cálculo de lo esperado hasta que CI lo clasifica (cuenta / no cuenta), con sugerencia del parecido. Sustituye el filtro manual de la tabla dinámica.
- Cada mes dice de dónde salió su cartera (lo cobrado siempre es exacto: sale del COMER):
  - **Real**: libro de CI armado con las dos descargas (cierre y día 1).
  - **Reconstruido por CI**: libro _PROB de CI (jul–sep 2026); se muestra lo que dicen sus tablas.
  - **≈ Estimado**: sin descargas ni libro. `tools/cobranza/reconstruir.py` parte de la primera foto posterior y
    «deshace» lo que pasó en medio con los pagos aplicados, lote por lote; el estatus sale de la foto más cercana
    después del corte. Se marca con ≈ y en ámbar, con el rango de error que mide `validar.py` contra los meses
    con descarga real. No usa probabilidades: los montos salen de datos reales.
  - **Publicado por CI**: solo los totales que CI dio a conocer (falta su libro); solo van al Año.
- Para que un mes sea exacto basta con `dl run gph/cartera` el último día del mes (por la tarde) y el día 1 (temprano).
- CI **congela** el mes cuando todo está listo; lo congelado es lo que se presenta.
- Todas las pestañas leen el mismo cálculo por mes × empresa. Así no se repite la diferencia que traía el PDF entre dos de sus hojas.

## Profundización (3 niveles, misma pantalla)

1. Cifra (empresa × concepto) → clic.
2. Lista de lotes con los filtros como pastillas; el total al pie debe igualar la cifra. Atajo «Debían y no pagaron».
3. Ficha del lote en cajón lateral: foto de cierre contra la del día 1, pagos del mes del COMER, envío a Jurídico, liga al depósito (con `banco.ver`).

## Permisos nuevos (propuesta)

`cobranza.analisis` (cifras) · `cobranza.analisis.lotes` (lista y ficha) · `cobranza.juridico` · `cobranza.ejecutivos` (sin él, código estable «Ejecutivo 7b21») · `cobranza.carga` (clasificar conceptos) · `cobranza.cerrar` (congelar) · `cobranza.exportar`.
Con recorte por empresa: totales re-sumados en el servidor, sin renglón «Total grupo».

## Reemplazo del PDF

- Modo presentación del mes congelado: un panel = una lámina, con flechas; al imprimir, un panel por página con sello (fechas de las fotos y del congelado).
- Excel por tabla y «Libro del mes»; el detalle por lote pide `cobranza.exportar` y queda en ACCESOS.

## Decisiones pendientes de CI

1. ~~Moratorio en el cumplimiento~~ → sí, como el original.
2. ~~Recuperación de vencido~~ → ÷ cartera vencida sin Jurídico, como el anual.
3. Umbral de alerta del puente: se empieza sin alerta; se fija con 2–3 meses de datos.
4. «Día de corte»: se queda como pestaña; si nadie la usa, se quita.
5. ¿TI puede dejar las dos fotos de cartera automáticas cada mes?
6. Uno o dos meses en paralelo con el Excel, con hoja de diferencias explicadas.

## Riesgos

- Dos cifras de «cobrado» (COMER y banco): rotular siempre «Aplicado en COMER» y mostrar el puente.
- Las cifras nuevas no coincidirán con el Excel porque se corrigen sus fallas: explicarlo renglón por renglón en la transición.
- Volumen (~245 mil filas al mes) y datos sensibles: precálculo local por empresa, detalle por pedazos, exportación con permiso propio.
