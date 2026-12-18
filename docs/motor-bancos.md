# Motor de bancos: el monto sale del banco y el producto de los libros de Administración

Vista «Desde el banco» (Ingresos). Convive con el tablero de 24 renglones; no cambia sus cifras.

## Quién decide qué

| Dato | Fuente |
|---|---|
| Monto | Estado de cuenta: abonos − claves de Administración (traspasos del grupo, mesa, plazo) − devoluciones |
| Producto | Libro de Administración: CONCEPTO, luego letra del lote, empresa y cuenta |
| Casa o lote, y tipo de pago | COMER, por la póliza IC. Solo si la suma de la póliza es igual en el libro y en el ERP |

La suma de las partes es siempre exacta al ingreso de la cuenta. Lo que no se explica queda como «Sin producto», con su motivo.

## Piezas

- `src/core/Bancos.js`: las reglas, sin archivos ni datos reales.
- `tools/bancos/bajar-libros.cjs [AAAA]`: copia con fecha de los libros, incluida la carpeta DOLARES. Solo lectura. Nunca pisa una copia anterior.
- `tools/bancos/fuentes.cjs`: lee plantillas, libros, ERP y COMER. Se detiene si cambia un encabezado o hay dos archivos para lo mismo.
- `tools/bancos/calcular.cjs AAAA-MM [--libros AAAA-MM-DD] [--subir]`: deja `BANCOS_<mes>.json` y su detalle. `--subir` solo acepta el ambiente de pruebas.
- `src/servidor/Bancos.js`, `src/html/vistas/bancos.html`, `src/html/js/vista-bancos.html`: la pantalla.
- `test/bancos.test.cjs`: pruebas con datos inventados.

El catálogo (cuentas, claves, excepciones y cifras de Administración) vive fuera del repo: `config.json › bancos.catalogo`.

## La pantalla

Es la misma del Tablero: usa sus componentes (`Pestanas`, `TablaCifras`, `TablaCruce`) y sus estilos. Si cambia una, hay que cambiar la otra.

- Neodata: depósitos ligados a su pago en el COMER (en las terminales de GPH, por cuenta y día).
- Hojas Admon: sin liga al COMER. Algunos traen tipo por el estado de cuenta del cliente o por el propio libro; los demás van en «Sin tipo de pago».
- Otros ingresos: Contabilidad, crédito y fideicomiso. Ajustes: devoluciones y diferencias entre banco y libro.
- Neto = las tres tarjetas + ajustes. La diferencia con Administración se abre por cuenta.
- Capital, interés y moratorio: solo cuando el COMER explica exacto el depósito; el resto queda «Sin desglose».

## Reglas que no son obvias

- Un movimiento resta una sola vez por lado. Si pegan dos claves, gana la más larga (la CLABE contiene al número de cuenta).
- No se casa cada depósito. Se ubican en el libro solo los renglones que **no** son ingreso; lo que queda ya está partido por concepto.
- Un traspaso puede venir partido en el libro: la descripción va en el primer renglón, a veces con monto 0, y el desglose abajo.
- El mes lo da la pestaña del libro, no la fecha. Los depósitos del mes anterior salen solo si explican exacto la diferencia.
- Cuentas sin estado: se quita CONTABILIDAD, INGRESOS TI y lo que manda una empresa del grupo. De un crédito renovado cuenta solo la diferencia.
- **Salió y regresó** (cuentas sin estado): un depósito no es ingreso si el mismo monto salió antes, a lo más 31 días, y además regresa de la misma CLABE, o es un cheque propio («a nuestro cargo») que vuelve en 5 días o menos. El monto igual solo no basta. Solo aplica a renglones sin concepto o de CONTABILIDAD y sin póliza IC. Cada salida explica un solo regreso. Código: `Bancos.regresos`.
- **Dólares sin pesos**: un depósito con dólares, sin pesos y que no es de CONTABILIDAD vale dólares × el tipo de cambio más cercano del mismo libro (hasta 5 días). Código: `Bancos.completarPesos`.
- **Dólares partidos en dos**: si dos renglones seguidos repiten fecha, descripción, dólares y tipo de cambio, sus pesos deben sumar dólares × tipo de cambio; lo que falte va al segundo. Cada corrección sale en los avisos; el libro no se modifica.
- **Redondeo**: hasta 5 centavos por cuenta no se muestra como diferencia; si hay otras diferencias, va en un solo renglón.
- **Después del cierre**: en una cuenta compartida, lo que Administración identificó después de hacer su hoja se queda en la empresa donde estaba al cierre (catálogo › `despuesDelCierre`, por fila y monto) y la pantalla dice a cuál pertenece hoy. El producto y el tipo de pago sí son los de hoy. Si el renglón cambia en el libro, sale un aviso.
- Flex y Living van en Lotes, salvo que el COMER diga casa.
- Al artefacto no van descripciones del banco ni texto libre, porque pueden traer nombres.

## Tipo de pago

Primero la póliza IC. Con lo que queda, `tools/bancos/tipos.cjs` busca un pago real. Nada inferido ni repartido entra; cada pago del COMER se usa una vez. Las partes deben sumar exacto el depósito o no se usan.

| Regla | Qué pide | Respaldo |
|---|---|---|
| 0 | Otro renglón repite la póliza; sin él la suma es la del ERP, y coinciden lote y monto | Pago por pago |
| A, B | Mismo lote, monto y empresa, el mismo día (A) o hasta 3 días (B) | Pago por pago |
| C, D | Un depósito con varios folios del lote, o al revés, hasta 3 días | Pago por pago |
| E, F, G | Lote y monto en el COMER de otra empresa (10 días), en otra fecha del mes, o en el del mes anterior (3 días) | Pago por pago |
| A1–A8 (GPH) | Cuenta, monto y fecha, con referencia de 9 dígitos, nombre o monto único | Pago por pago |
| T1–T3, R (GPH) | Ventas de terminal de uno o varios días = depósito, exacto; o resto exacto de la cuenta | Por cuenta y día |
| T4, T5 (GPH) | Sobra un folio, o al COMER le falta hasta 5 % (lo que falta queda sin tipo) | Aproximado |
| H, M1, M2, O | Archivo `bancos.tipos/<mes>.json`: Neodata ya aplicado, Memorial, observaciones | Estado de cuenta o libro |

- «Traspaso interno», «Identificado del mes» y parecidos no dicen qué se pagó: en estas reglas el tipo sale del plan y de la fecha del documento.
- Si el COMER dice casa, el depósito pasa a Casas, igual que con la póliza.
- La liga cuenta bancaria del COMER de GPH → cuenta vive en el catálogo (`cuentasComerGph`).

## Esquema de compra (solo Lotes)

Botón «Esquema de compra» de la pestaña Lotes (`tools/bancos/esquemas.cjs`). Los pagos no dicen su esquema; lo dice el lote. No cambia montos.

1. **Flex:** el concepto del libro dice FLEX, o la etapa del lote es de un proyecto FLEX en el COMER del mes. Es un esquema temporal: que el lote lo haya sido en otro mes no cuenta.
2. **Sin lote:** el libro no trae un lote claro.
3. **Upgrade:** el lote está en el reporte de reestructura del CRM (`bancos.reestructura`, última descarga) con apartado del mismo día del pago o anterior. Si hay varios procesos, vale el más reciente a la fecha del pago. Se divide en reestructura, reubicación, reubicación excedente (más de 5 % de superficie) y fusión.
4. **Normal:** lo demás.

- Upgrade es todo lo que pagaron esos lotes, no dinero causado por el esquema.
- Sin el reporte del CRM no se separa nada y se avisa. Para otro mes hay que bajarlo: `dl crm restructure-sales`.

## Palabras de la pantalla

Todos los nombres y explicaciones están en `src/html/js/glosario-bancos.html`. Solo cambian palabras, nunca montos.

- La explicación (`Ayuda`, en `tabla-cifras.html`) sale al pasar el mouse, con un toque o con Enter. Es opcional: el Tablero no la usa.
- En «Concepto de Admon» la explicación incluye el nombre original del libro.
- Conceptos con el mismo nombre dentro de un producto van en una sola columna.
- Un concepto que no esté en el glosario sale con el nombre del libro y lo avisa.
- Los textos con dato por confirmar lo dicen o citan al libro («el libro lo anota como…»).

## Para un mes nuevo

1. Poner las plantillas en una carpeta y apuntarla en `config.json › bancos.estados`.
2. Correr `bajar-libros.cjs` y guardar esa fecha como la del cierre.
3. Agregar al catálogo las excepciones y, si ya existe, la cifra de Administración del mes.
4. Correr `calcular.cjs` y revisar la pestaña «Por revisar».

Pendiente: comparar las claves del catálogo contra las de la plantilla nueva. Hoy, si Administración agrega una clave, hay que pasarla a mano.
