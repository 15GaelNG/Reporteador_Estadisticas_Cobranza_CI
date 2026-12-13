# Reglas para clasificar pagos (junta CI + Administración, dic 2026)

Fuente: `docs/transcripcion-ci-admon.txt` (Karen de Administración, la contadora Yola, Bárbara, Gael y Alex).
Cada pago lleva dos etiquetas: **producto** (Lotes, Casas, Seguros, Memorial, OOAM, Mantenimiento, Flex) y **clasificación del pago**.

## 1. Meta del cuadre
- Por cuenta y por empresa, hay que llegar al **total del banco** (el Drive BANCOS ADMINISTRACION).
- Ingreso de producto en noviembre: **359 M**, más inversiones e intereses.
- Si queda una diferencia, se le pregunta a Contabilidad y se le pide que la corrija en el sistema.
- La descarga se hace siempre el **día 1 del mes siguiente**.

## 2. Pólizas del ERP (solo la cuenta contable 1120 = bancos)
Convención de signo: el cargo es positivo y el abono es negativo.

**Siempre se cuentan:**
- **IC**, ingresos comercialización: todos los pagos de clientes. Debe igualar a Neodata/Comer.
- **I**, ingreso manual de Contabilidad.

**Se cuentan cuando aparecen:**
- **D**, diario manual. Pocos casos.
- Inversas.
- Traspasos internos positivos y negativos.

Contabilidad positiva, Contabilidad negativa, inversas y traspasos internos van en renglones separados.

**No se cuentan:**
- Préstamos.
- Cancelación de cheques.
- Rebote de traspasos (se netea a 0).
- Traspasos entre cuentas.
- Mesa de dinero como movimiento. **Sí** se cuenta el interés o rendimiento de la inversión.

**Cuadre por cuenta:**
- Banco − IC − I − (D, inversas, traspasos) = 0.
- IC − Neodata = lo que está en RP y no se ha aplicado. Puede ser Encontrados o adicionales (deslindes, gastos administrativos, prediales, no especificados, excedentes).

## 3. Etiquetas de RP (Hoja1)
| Señal en la descripción | Etiqueta | Producto |
|---|---|---|
| Empieza con `DEPOSITO`/`REF` + folio, y el folio **sí** está en Comer | OK (ya contado) | el de Comer |
| Mismo formato, pero el folio **no** está en Comer | Encontrados (pago de cliente sin aplicar) | se busca por folio/referencia/contrato |
| `POLIZA INVERSA` | se ignora | — |
| `DESLINDE` | Deslindes | Lotes |
| `GASTO ADMINISTRATIVO` (p. ej. cesión de derechos) | Gastos admon | Lotes |
| `PREDIAL` | Prediales | Lotes |
| No especificado con cuenta `CDMCRO` / caso OOAM | **OOAM** (ya no "no especificado") | OOAM |
| `MMCQRO` / `MEMORIAL` (cuenta 2887 fideicomiso, terminales de caja) | — | Memorial |
| Contrato con **S** en vez de H/C/O/M, o `PROTECCIÓN MADERAS` | — | **Seguros** (va en póliza I, no está en Neodata) |
| `TOMA DE AGUA`, mensualidad OOAM (pólizas D, diario comercialización) | — | OOAM |
| Montos fijos de 5,000 | apartado | Lotes |

Cuidado: si el folio está guardado como texto, el cruce con Comer falla. Hay que convertirlo a número.

## 4. Contabilidad (pólizas I y D)
- **Inversiones:** en el corte del banco, la palabra `PLAZO` = inversión o mesa de dinero. Así cuadró 22.998 M.
- Los **intereses bancarios** no vienen en el corte de Karen; se sacan del ERP. En los estados de cuenta de Bajío aparecen hasta abajo.
- Hay que pedir a Contabilidad su archivo mensual de rendimientos por empresa.
- Depósitos erróneos (entra y sale), retiros misceláneos con su inversa y cheques devueltos: netean.
- Los traspasos internos entre empresas ("traspaso interno a GPH/MPS/Valle…") se netean, así que no son ingreso nuevo.
- **Traspasos UPG / reubicación / reestructura / MF / casa:** dinero que se mueve de un lote a otro. **No es ingreso nuevo.**
  - Karen los marca como "ingresos otras empresas" o "salidas traspaso interno otras empresas".
  - Desde diciembre se marcarán "traspaso interno UPG".
- Las cuentas en dólares (Bank of America, Chase, PNC) se clasifican primero y llevan el sufijo `-1`. No aparecen en el reporte BIMaderas.

## 5. Corte de banco de Karen (Drive)
- La columna **Concepto** dice: ingresos lotes / casas / memorial / seguros / Flex / OOAM, no identificados, contabilidad, retiros, excedentes de liquidación, deslindes, protección maderas, prediales, uniformes (Universidad Maderas), fianza.
- **`STP mes anterior`:** el pago se registró el último día del mes anterior y el dinero entró en este mes.
  - Desde diciembre, Karen pondrá el producto en el Concepto y "STP mes anterior" en Observaciones.
- **Terminales:** ya vienen desglosadas por importe y producto. **No hay que sumar la línea total**, porque se contaría doble.
- Todo lo que registra Contabilidad lo marcan simplemente como "contabilidad". El detalle sale del ERP.

## 6. Clasificación del pago (por fecha documento)
- Ya no se agrupa apartado con enganche.
- Mismo mes que el corte → **mes corriente**.
- Mes anterior → **mes vencido**.
- Mes posterior → **mes adelantado**, salvo que la descripción diga "abono a capital"; en ese caso es **abono a capital**.
- Otras clasificaciones: pago de contado, **cesión de derechos** (sale en observaciones o en el plan de crédito), dinero excedente o modificación de pagos.
- Los "identificados del mes" (dicen "no iden") se reclasifican por fecha documento como corriente o vencido.
- Observación 2 lleva la doble clasificación (p. ej. cesión dentro de corriente, vencido o adelantado). GPH la usa para mantenimiento.

## 7. Cómo se identifican los Encontrados (probado con noviembre 2026)
Scripts en `tools/encontrados/`. Todo en solo lectura: los libros se bajan con `files.export` usando el token `drive.readonly`.

1. **ERP → libro de bancos de Admon.** Se busca en el libro de la misma empresa y cuenta.
   - El libro se reconoce por el número de cuenta en su nombre: primeros dígitos, últimos 4 o FID.
   - Llaves, en orden: `POLIZA IC` + monto exacto → `FOLIO/VOUCHER` + monto → monto + fecha (±3 días).
   - Se busca en las pestañas de NOV, DIC (depósitos del día 30) y OCT (los registrados el 1).
   - Resultado de noviembre: 1,395 de 1,419 empatados, casi todos por póliza IC.
2. **El CONCEPTO de Admon da el producto:**
   - INGRESOS CASAS → Casas (aunque el lote sea H).
   - INGRESOS MEMORIAL / MEMORIAL → Memorial.
   - PROTECCIÓN MADERAS → Seguros.
   - TOMA / CONSUMO… → OOAM.
   - INGRESOS LOTES y STP MES ANTERIOR → producto según la letra del lote.
     - **La letra C es un condominio comercial (COMC), no Casas.**
3. **INGRESOS TI OTRAS EMPRESAS = traspaso interno por reubicación (UPG).**
   - En el libro, la descripción dice "Entrega de Recursos … de la cuenta N".
   - La salida está en la cuenta de origen, casi siempre la concentradora de CIB, y Admon la marca como CONTABILIDAD.
   - **No es dinero nuevo.** Se separa del ingreso.
4. **Neodata** (`dl neo deposits`, empresa × mes): `FolioDeposito` es el mismo folio del ERP.
   - Confirma el contrato y la fecha de aplicación.
   - El `montodep` se repite en cada renglón de concepto: hay que tomar el máximo por contrato, no la suma.
5. Memorial no tiene folio ni está en Neodata. Su evidencia es el libro de la cuenta FID 4477 MEMORIAL.
6. "NO IDENTIFICADOS" en el libro pero con lote capturado → se usa el lote.
7. **Referencia bancaria:** el `Ref:` del depósito (en DescripcionPoliza) = la columna `Referencia` del catálogo de clientes de Neodata.
   - Esta llave confirma el lote en 696 de 727 casos.
   - Cuando no coincide, casi siempre es el contrato anterior cancelado (`-C`, `-C1`) del mismo lote, por reubicación o reestructura.
   - Con esta llave se identificaron 4 de los 6 pagos que ni el libro ni Neodata tenían.
8. **CRM Casas** (`dl casas in-process/finished/cancelled`) confirma Casas: los 289 pagos marcados INGRESOS CASAS tienen un proceso de casa en el CRM.
9. **Traspasos en el ERP:** la entrada es IC (Encontrado, en la cuenta destino) y la salida es una póliza **TEA** (abono a 1120 en la cuenta de origen).
   - 32 de 45 tienen su TEA con el mismo monto y la misma cuenta de origen.
   - Para no duplicar, el renglón 22 (T INTERNOS −, hoja Banco del Comer) debe incluir esas TEA. Hay que confirmarlo con Gael.

## 8. Pendientes que salieron de la junta
- Panel de cobranza: histórico desde 2024, con foto al inicio y al cierre del mes.
- Panel central con links a todos los sistemas, con la estética de Ema.
