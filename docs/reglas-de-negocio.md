# Reglas de negocio del sistema de Ingresos

Las reglas con las que se calcula cada número del reporte, en un solo lugar. Si una regla cambia, se cambia aquí y en el código el
mismo día, y se anota en «Decisiones». Aquí no van cifras ni datos de clientes: las cifras de cada mes están en documentos fuera de git.

Detalle de cada pieza: `motor-bancos.md` (monto y producto), `reglas-producto-erp.md` (producto de los pendientes),
`logica-reporte-cobranza.md` y `cobranza-analisis-propuesta.md` (cobranza).

## 0. Principios

1. **Cada peso del banco se explica** por producto, tipo de pago y cliente o lote.
2. **Nada se reparte ni se adivina.** Lo que no se sabe queda a la vista: «Por clasificar», «Sin tipo», «sin dato».
3. **Las partes suman exacto el ingreso** de cada cuenta, al centavo.
4. **Solo se clasifica lo que tiene respaldo** en una fuente.
5. **Las fórmulas de Control Interno se copian tal cual**, aunque se vea una mejora; la mejora va como nota.
6. **Los libros de Administración son de solo lectura.**

## 0.1 Fuentes: qué guarda cada una

«Neodata» a secas no dice nada: el ERP y el COMER salen los dos de Neodata y guardan cosas distintas. Cada texto del reporte nombra
el reporte exacto.

| Fuente | Qué guarda | Qué NO guarda | Para qué se usa |
|---|---|---|---|
| **Estado de cuenta del banco** | Cada movimiento de la cuenta: fecha, monto, descripción y referencia del banco. | Producto, cliente ni tipo de pago. | Cuánto entró (§1). |
| **Libro de bancos de Administración** (Drive, una hoja por cuenta y una pestaña por mes) | Cada depósito con FECHA, DESCRIPCION, INGRESOS, el LOTE y el CONCEPTO que le pone Administración, y la POLIZA IC con que Contabilidad lo registró. Los libros de agua traen además RECIBO OOAM, POLIZA DC y DESCRIPCION POLIZA (CONTA). | El tipo de pago (salvo «TOMA - ENGANCHE»). | Producto (§2) y el puente al ERP. |
| **ERP** (Neodata, contabilidad) | Las pólizas: cuenta contable, TipoPoliza (I, IC, DC, D, IA…), NumPoliza, Fecha, DescripcionPoliza, Cargo y Abono. La hoja «Resultado» de la macro de CI agrega el Folio de cada renglón. | El contrato como dato aparte (solo en el texto), el documento pagado, el tipo de pago y el periodo. | Llegar del libro al COMER (póliza IC → folios) y saber qué está registrado sin aplicar (§6). |
| **COMER** (Neodata, comercial; un archivo por empresa) | Los pagos aplicados a cada contrato: Folio, Contrato, Proyecto, Vivienda, el documento pagado (DescripcionDocumento, FechaDocumento = vencimiento), DescripcionPlanPago, capital, interés, moratorio e IVA, FechaDeposito y FechaAplicacion. La hoja «Resultado» agrega Obs CI 1 y Obs CI 2, que llena la macro de CI. | Agua, Memorial y seguros: de septiembre a noviembre de 2026 solo trajo pagos de lote y de casa. | Tipo de pago (§3), capital e interés, lote o casa (§2), si está aplicado (§4). |
| **COMER de GPH** | El mismo reporte, de la empresa de mantenimiento. | — | Tipo de pago de Mantenimiento. |
| **Estados de cuenta de Neodata** (descarga) | Los documentos de cada contrato y sus abonos. | — | Rebobinar la cartera al cierre (§7). |
| **Depósitos de Neodata** (descarga) | Cada depósito con su folio, empresa y fecha de aplicación. | — | Si un pendiente ya se aplicó, cuando no hay archivo de aplicados (§6). |
| **Inventario de Neodata** (descarga) | Contratos con su titular. | — | Contar clientes (§5). |
| **CRM** (Maderas y Casas) | Lotes con su dueño, y los procesos de Upgrade. | Pagos. | Clientes (§5) y esquema Upgrade (§3). |
| **Sistema de OOAM** | Clientes y tomas de agua; el estado de cuenta de cada toma (cuotas con vencimiento y qué cuota cubrió cada abono). | El consumo (falta el permiso «Cli-historial»). | Clientes del agua (§5). |
| **Sistema de Memorial** | Ventas, estados de cuenta y aplicación de pagos de Memorial. | — | Clientes y aplicado de Memorial (§4, §5). |

**El agua paso por paso** (revisado con noviembre de 2026):

1. El cliente paga en una cuenta de agua (estado de cuenta del banco).
2. Administración lo anota en el libro de bancos de esa cuenta con su lote y concepto (TOMA, CONSUMO…).
3. Contabilidad lo registra en el ERP como «Depósitos por identificar OOAM» (póliza I: banco contra la cuenta 2150). Cada renglón copia en
   su texto el lote y el concepto del libro («F#OAM-… LOTE CONCEPTO»): se sabe el lote, pero no está aplicado a la cuenta del cliente
   ni dice qué cuota pagó. No todo entra así: en noviembre de 2026 las cuentas de depósitos en efectivo de FRO e IPQ no aparecieron en
   el ERP del mes, y en CIB parte entra directo como recibo de OOAM (paso 4).
4. Alguien en OOAM registra el pago en su sistema y lo aplica a las cuotas de la toma (falta confirmar quién: el libro de bancos dice «PENDIENTE CAJAS» en algunos renglones y la captura se hace en horario de oficina). Al capturarlo, el sistema de OOAM manda al ERP
   un recibo (póliza DC «RECIBO MENSUALIDAD DE TOMA / DE ENGANCHE / APARTADO», banco contra la cuenta del cliente 1153, con la «FECHA
   OOAM» de captura) y una póliza D quita el «por identificar». **Para el agua, «aplicado» es este paso.**
5. El COMER no participa: el agua no está en Neodata comercial.

La captura no es inmediata ni pareja: cuando pasa, suele ser de 4 a 15 días después del depósito, y va por tandas. En noviembre de
2026, CIB y PHC capturaron más recibos de los que entraron en el mes (se pusieron al día) y FRO e IPQ muy pocos. Por eso el estado de
cuenta de OOAM no sirve para el tipo de pago de un mes hasta que OOAM capture ese mes. La factura del contrato de toma (DC «CFDI …
RECIBO DE TOMA») y la del consumo de adherentes (IA «CFDI C-OOAM») no mueven el banco.


## 1. Cuánto entró (monto)

Por cuenta bancaria, en este orden; la pantalla dice de cuál salió cada cuenta:

1. **Estado de cuenta del banco:** abonos menos lo que no es ingreso, con las mismas claves de Administración: mesa de dinero,
   inversiones a plazo, traspasos entre empresas del grupo y devoluciones de venta.
2. **Libro de Administración**, si no hay estado de cuenta: lo que anota como ingreso, sin crédito, traspaso, plazo, mesa de dinero,
   cambio de divisas ni Contabilidad.
3. **La cifra que reportó Administración**, si tampoco hay libro con detalle.

Traspasos: el ingreso cuenta en la empresa donde entró el dinero; los traspasos entre empresas solo restan.

## 2. De qué producto es

**Lo que entró (pantalla «Desde el banco»):** el producto sale del libro de Administración, renglón por renglón. Gana la primera regla
que aplica:

1. Empresa GPH → Mantenimiento.
2. El concepto que escribió Administración (Memorial, Seguros, Casas, Agua, Ingresos lotes, Predial, Gastos admon, Deslinde…). Si el
   concepto dice que no se sabe (no identificado, depósito erróneo…), se guarda el motivo.
3. El lote es de Memorial → Memorial.
4. La letra del condominio en el lote: H o C → Lotes; O → Agua; S → Seguros; M → Mantenimiento.
5. Empresa MPS → Casas.
6. El libro de la cuenta es de agua, seguros, Memorial o predial → ese producto.
7. Si nada aplica → **Por clasificar**, con su motivo.

Después, el COMER corrige si es casa o lote (solo cuando Administración dijo lote, casa o nada; no cambia agua, seguros ni Memorial):

- Si el renglón se liga a su pago del COMER (póliza IC del libro → póliza del ERP → folios), manda el COMER: es casa si el contrato,
  el proyecto, el documento o el plan dicen «casa», o si es de MPS; si no, lote. Si el COMER pone producto a algo sin producto, también vale.
- Si no se liga, pero ese lote solo tiene pagos de casa (o solo de lote) en el COMER de esa empresa en el mes, eso manda.

Predial, gastos admon y deslinde no son de ningún producto: van aparte como trámites. Flex y Living son una forma de pagar el lote, no un
producto. En la pantalla, al pasar el mouse por un producto se ven estas reglas y qué parte del dinero del mes salió de cada una.

**Lo que llegó sin aplicar (pendientes):** como no hay COMER, el producto es una **propuesta**. Se cruzan el libro de Administración,
los depósitos de Neodata, la póliza del ERP, la referencia bancaria y el CRM Casas. Memorial se busca por folio en su sistema y el agua
por el concepto del libro. Cada propuesta lleva su confianza (alta, media, baja) según cuántas fuentes coinciden. Sin ninguna fuente:
«Por clasificar».

## 3. Tipo de pago

Sale del pago real. De lo más a lo menos seguro:

1. **Su pago en el COMER:** la póliza IC lleva al folio aplicado, o coinciden lote, monto y fecha.
2. **Coincide en grupo:** terminales; el banco junta varios cobros y el total de la cuenta y el día es igual al de los pagos del COMER.
3. **Coincide casi exacto:** igual, con una diferencia de hasta 5 %.
4. **Cuenta del cliente:** se ve en el estado de cuenta del cliente (Memorial o Neodata).
5. **Lo anotó Administración** en su libro.
6. **Sin tipo:** no es venta, no tiene producto o no se encontró su pago.

El concepto es el de la columna Obs CI 1 del COMER. Si el COMER solo dice por dónde entró (traspaso interno, OOAM, identificado del
mes…), el tipo sale del documento al que se aplicó. Una mensualidad es **mes corriente** si vence el mismo mes en que se aplicó,
**vencido** si vence antes y **adelantado** si vence después.

Esquema de compra (solo Lotes): UPGRADE sale del CRM y FLEX del proyecto del COMER.

## 4. Cuándo un pago está aplicado

> **Un pago está aplicado solo cuando el COMER lo trae aplicado a un cliente.** Que esté en el ERP no basta.

- **Mes de aplicación:** la fecha de aplicación del COMER. Aplicado en el mes = fecha hasta el último día del mes.
- **Memorial** no pasa por el COMER: se usa su propio sistema, con la misma regla de fecha.
- **Agua (OOAM)** no pasa por el COMER y su sistema no da la fecha de aplicación: queda **sin dato**.
- En «¿Qué pagaron?», «Aplicado en Neodata» son los pagos de los respaldos 1 a 3 del punto 3. Lo demás va como «Hojas de
  Administración».

## 5. Número de clientes

- **Persona:** el titular del contrato (persona física o moral); quien tiene varios lotes cuenta una vez. Los copropietarios no se
  cuentan. **Lote o contrato:** cuántos distintos recibieron un depósito.
- Se cuenta por empresa × producto. En «Todos», cada persona va una vez aunque haya pagado varios productos.
- **El mes:** un cliente cuenta en el mes en que su dinero llegó al banco, aunque el COMER lo aplique antes o después.
- **De qué depósitos:** los renglones del banco con producto de venta y con lote. En Mantenimiento, también los contratos con pago en
  el COMER de GPH del mes (menos los de «CUENTA DE ORDEN»: ese dinero entró a una cuenta que no es de GPH). No tienen clientes: lo
  que no es venta, lo que no tiene producto y las devoluciones.
- **El lote de cada depósito:** si el depósito liga con un pago del COMER y el COMER decide su producto, el contrato de ese pago
  (Administración a veces escribe el lote con el nombre del condominio o sin guiones); si no, el que escribió Administración, con las
  siglas mal escritas corregidas (lista en la configuración).
- **Casa o lote:** manda el COMER, que lo distingue por el texto «CASA» de su documento, plan o proyecto. Si el depósito no liga con
  un pago, manda lo que digan todos los pagos del COMER de ese lote en el mes, si coinciden; si no hay o están mezclados, el concepto de
  Administración. Esto mueve el dinero entre Lotes y Casas, no el total.
- **Dueño de cada lote**, el primero que lo encuentre:
  1. La clave exacta en el inventario de clientes de Neodata (contrato o vivienda; en Neodata un «cliente» es un contrato; el contrato
     sin sufijo gana sobre -C1, -C2), luego en el inventario del CRM (lotes contratados, apartados o de intercambio) y luego en la
     lista de clientes de OOAM.
  2. Si ninguna la trae, el **lote base** (el terreno: el condominio sin su última letra y el número sin ceros), en ese mismo orden.
     Así encuentra su dueño el agua, los seguros y los trámites, y también un lote con la letra del condominio cambiada.
  3. Memorial: el número final del lote del banco es el **id de la venta** en su sistema; la referencia, solo de respaldo.
- **De nombre a persona:** nombre normalizado (mayúsculas, sin acentos ni signos) y en el mismo orden en todas las fuentes: nombre y
  apellidos (Neodata trae el nombre completo con los apellidos primero; se arma con sus campos). RFC válido: 4 letras + 6 dígitos, no
  genérico. Se juntan los lotes con el mismo nombre (si un nombre trae dos o más RFC, una persona por RFC) y los que tienen el mismo
  RFC solo si los nombres se parecen (comparten dos palabras, contando un error de dedo, y algún apellido): un RFC copiado a otra
  persona no las vuelve una. Los nombres de relleno («DISPONIBLE», «LIBRE», «SIN CLIENTE»…) no son persona en ninguna fuente.
- **Casos especiales:** cada toma de agua de un desarrollo adherente es un cliente (adherente = no está en ningún padrón de Maderas, o
  está en la lista de la configuración); la factibilidad de agua la pagan las desarrolladoras y no cuenta (la «constancia de
  factibilidad» la pide una persona: esa sí es suya); los depósitos sin lote no cuentan; un lote sin dueño encontrado cuenta como un
  cliente, y si son más de 5 % de los lotes del grupo el conteo sale «≈».

### 5.1 Decisiones del 28-dic-2026 (auditoría de clientes)

Aplicadas en pruebas el mismo día: persona = titular; nombre de Neodata en el orden de las demás fuentes; RFC solo entre nombres
parecidos; relleno fuera en todas las fuentes; Memorial por id de venta; lote del contrato del COMER; casa o lote por el COMER;
QROJMC y CAVQRO son adherentes (no existen como desarrollos de Maderas).

No aplicadas:
- **Lote de Administración más tolerante** (espacios, número pegado): con el contrato del COMER ya no hace falta; casi todo lo que
  Admon escribe así liga con un pago.
- **Cuenta de orden en la empresa donde entró el dinero:** todos esos pagos van a una sola cuenta bancaria que no está en el
  catálogo; falta que Administración diga de qué empresa es.

## 6. Pagos pendientes de aplicar

- **Qué entra:** los depósitos del mes que el ERP trae como «Encontrados» o «No especificado». Se suman los que la Macro dio por
  aplicados porque su folio ya estaba en el COMER (que se baja días después del cierre), si el COMER los aplicó después del mes o
  nunca. Los de cuentas en dólares van aparte y no se suman, como en la Macro.
- **El corte del mes** sigue el punto 4:
  - los pagos de ventas de Memorial que se cancelaron no cuentan como pendientes (ya no hay nada que aplicar); se dice en la ayuda
    de «Llegaron sin aplicar»;
  - aplicado en el mes o sin dato (agua);
  - si Administración traspasó el pago a otra empresa (el libro lo marca «SALIDAS TI OTRAS EMPRESAS» y dice «lo traspasó a GPH el
    dd/mm»), se busca en el COMER de la empresa que lo recibió: mismo lote (el que anotó Administración, p. ej. con M de mantenimiento),
    mismo monto, depósito desde el día que entró al banco y hasta 60 días después. En el COMER de donde entró nunca se aplicaría.
    El pago cuenta como ingreso en la empresa donde entró; en la que lo recibe, el traspaso no es dinero nuevo
    (tools/bancos/aplicados-traspasos.cjs);
  - lo demás **quedó al cierre**, que es la cifra principal;
  - de lo que quedó, «aplicado después» o «sigue sin aplicar» a la fecha de corte de cada sistema.
- **Aparte, sin sumarse:** el dinero que Contabilidad registró «por identificar» con pólizas I en la cuenta 2150. No es la misma
  lista. Se informa lo que seguía al cierre y qué dicen hoy de él los libros de Administración.

## 7. Nivel de cobranza

**Fórmulas, iguales al «Análisis de Cobranza» de CI en sus libros más recientes** (junio a septiembre de 2026: todas las cifras salen al centavo). Empresas: CIB, FRO, IID, IPQ, MPS, PHC y VME (MULTI y GPH no entran).

| Cifra | Regla |
|---|---|
| Cobranza ideal | Cartera del día 1 del mes: Σ plan de crédito de lotes en CASA o VENTA cuyo próximo concepto no es enganche (con sus errores de captura), contado ni apartado. Abono y anticipo sí cuentan |
| Cartera vencida | Cartera del cierre del mes anterior: Σ mensualidad total (vencidas + interés + moratorio) de lotes en CASA, VENTA o JURÍDICO con meses de adeudo ≥ 1 |
| Vencida sin jurídico | Igual, solo CASA y VENTA |
| Mes corriente / vencido / adelantado | COMER del mes, hoja Editado: Σ monto aplicado según Obs CI 1 |
| CD + TI | Σ monto aplicado a documentos de crédito con Obs CI 1 = cesión de derechos o traspaso interno (en IID solo cesiones) |
| % corriente | Mes corriente ÷ cobranza ideal. En el total del grupo, dividiendo los totales (no el promedio de las empresas) |
| Total cobrado y % total | (Mes corriente + CD + TI + mes vencido) ÷ cobranza ideal |
| % vencido recuperado | Mes vencido ÷ vencida sin jurídico |
| Ideal + vencido | Cobranza ideal + lo cobrado de mes vencido (así lo calcula el libro, aunque su título diga «cartera vencida») |

**Si los libros de CI no coinciden entre meses, manda el más reciente.** De enero a mayo CI filtró a mano el próximo concepto de su tabla (quitó los anticipos en unos meses y los dejó en otros, y dejó pasar un plan de enganche); en abril no actualizó su tabla de cartera vencida; en marzo y mayo su CD + TI no sigue ninguna regla. Eso no se copia. Mensualidad por día sale al centavo los nueve meses.

**Lotes con un solo documento por todo el saldo** (casa o refinanciamiento): ese documento cuenta completo en la ideal, aunque venza meses después, igual que en los libros de CI. No se avisa en pantalla.

**De dónde sale la cartera:**

1. **Foto real** del día (cartera de Cobranza bajada ese día), si existe.
2. Si no hay foto, **rebobinar el estado de cuenta de Neodata** de cada lote al día D:
   - saldo de cada documento = monto − capital e interés abonados con fecha de aplicación **antes de D**; menos de $1 = pagado;
   - meses de adeudo = documentos con saldo que vencen el día D o antes;
   - mensualidad total = saldo de los que vencieron antes de D + moratorio de 5 % mensual simple sobre saldo × días de atraso;
   - próximo concepto y plan = el primer documento con saldo por vencimiento; abono y anticipo cuentan en la vencida, pero no son
     próximo concepto;
   - un lote con un plan creado después de D (reestructura) no se rebobina.
3. Lo que no se pudo rebobinar sale **hacia atrás** desde la foto real siguiente, deshaciendo los pagos reales de esa ventana.
4. El estatus del lote sale del reporte de lotes de TI más cercano al corte.
5. Los meses que CI ya publicó se muestran como los publicó; lo cobrado se recalcula y, si no coincide, se avisa en una nota.

**Qué tan exacto:** cada rebobinado se mide contra las fotos reales más cercanas (hasta 120 días antes de bajar los estados de cuenta)
y la pantalla dice el error.

## 8. Decisiones

| Fecha | Decisión |
|---|---|
| 22-dic-2026 | Todo se trabaja en pruebas hasta nuevo aviso. |
| 23-dic-2026 | La cifra principal de pendientes es lo que quedó al cierre del mes, no el estado a hoy. Los trámites van como columna propia. |
| 25-dic-2026 | Noviembre se arma rebobinando los estados de cuenta de Neodata, no con un estimado. |
| 28-dic-2026 | Un pago está aplicado solo cuando el COMER lo trae aplicado. El ERP ya no decide el corte de pendientes: se quitó «quizá aplicados a mano». |
| 28-dic-2026 | Cobranza: cuando los libros de CI se contradicen entre meses, manda la lógica de los más recientes (junio a septiembre, al centavo). Las variaciones de enero a mayo no se copian. |
| 28-dic-2026 | Clientes: persona = titular principal (sin copropietarios); casa o lote lo decide el COMER por su documento y, sin pago ligado, los pagos del COMER del lote o Administración; QROJMC y CAVQRO son adherentes; Memorial por id de venta; nombre en el mismo orden; RFC solo entre nombres parecidos (§5, §5.1). |
| 28-dic-2026 | Cobranza: los lotes cuyo siguiente documento es todo el saldo cuentan completos en la ideal, como en CI, y ya no llevan aviso en pantalla. |
| 28-dic-2026 | En «Cobranza del mes», el % de la fila Total divide los totales del grupo, igual que las tarjetas. Es lo que CI presenta en su lámina de enero a mayo (comprobado contra sus PDF de revisión); la celda «PROMEDIO» de su Excel (promedio simple de las empresas) no se presenta y queda solo como nota. |

**Por decidir:**

- **Estatus de las tablas de CI de julio a septiembre:** no coincide con su propia reconstrucción lote por lote. Preguntar cuál usó.
- **Agua:** no hay fuente para saber si un pago de agua ya se aplicó.
