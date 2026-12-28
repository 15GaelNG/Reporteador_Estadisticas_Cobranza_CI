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

Después, si el pago está en el COMER, el COMER corrige si es casa o lote. Predial, gastos admon y deslinde no son de ningún producto:
van aparte como trámites.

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

- **Persona:** gente distinta que depositó en el mes; quien tiene varios lotes cuenta una vez. **Lote o contrato:** cuántos distintos
  recibieron un depósito.
- Se cuenta por empresa × producto. En «Todos», cada persona va una vez aunque haya pagado varios productos.
- **De qué depósitos:** los renglones del banco con producto de venta y con lote. En Mantenimiento, también los contratos con pago en
  el COMER de GPH del mes. No tienen clientes: lo que no es venta, lo que no tiene producto y las devoluciones.
- **Dueño de cada lote**, el primero que lo encuentre:
  1. Inventario de clientes de Neodata, por contrato (en Neodata un «cliente» es un contrato).
  2. Para agua, seguros y trámites, el **lote base** (el terreno: el condominio sin su última letra y el número sin ceros), buscado
     en Neodata, luego en el inventario del CRM (lotes contratados o apartados) y luego en la lista de clientes de OOAM.
  3. Memorial: la referencia de la venta en su sistema.
- **De nombre a persona:** nombre normalizado (mayúsculas, sin acentos ni signos) y RFC válido (4 letras + 6 dígitos, no genérico).
  Se juntan los lotes con el mismo nombre (si un nombre trae dos o más RFC, una persona por RFC) y los que tienen el mismo RFC aunque
  el nombre esté escrito distinto.
- **Casos especiales:** cada toma de agua de un desarrollo adherente es un cliente; la factibilidad de agua la pagan las
  desarrolladoras y no cuenta; los depósitos sin lote no cuentan; un lote sin dueño encontrado cuenta como un cliente, y si son más
  de 5 % de los lotes del grupo el conteo sale «≈».

### 5.1 Reglas decididas el 28-dic-2026 (auditoría de clientes)

Lo que el código ya hace y el documento no decía:
- El dueño se busca primero por la **clave exacta** en Neodata, luego en el CRM y luego en la lista de OOAM; si ninguna la trae, por el
  **lote base** en ese mismo orden. El lote base vale para todos los productos, no solo para agua, seguros y trámites.
- En Mantenimiento, los pagos con «CUENTA DE ORDEN» en el COMER de GPH no cuentan en GPH (el dinero entró a otra empresa).

Reglas nuevas (por aplicar en el código):
- **Persona = titular principal:** la persona física o moral a cuyo nombre está el contrato. Los copropietarios no se cuentan.
- **El nombre se compara en el mismo orden en todas las fuentes** (nombre + apellido paterno + materno). Neodata trae el nombre
  completo con los apellidos primero; se arma con sus campos separados.
- **El RFC junta dos nombres solo si los nombres se parecen** (un RFC copiado a otra persona no las vuelve una).
- **Los nombres de relleno** («DISPONIBLE», «LIBRE», «SIN CLIENTE»…) no son persona en ninguna fuente.
- **Memorial:** el número final del lote del banco es el **id de la venta**; la referencia solo de respaldo.
- **El lote de un depósito:** si el depósito está ligado a un pago del COMER, el contrato es el de ese pago; si no, el que escribió
  Administración (también con espacios en vez de guiones o el número pegado al condominio).
- **Casa o lote:** manda el COMER, que lo distingue por el documento (los que dicen «CASA»: plan de crédito, enganche, enganche
  diferido, abono a capital). Si el depósito no tiene pago del COMER, el concepto de Administración.
- **Agua:** QROJMC y CAVQRO son desarrollos adherentes (no existen en los padrones de Maderas).
- **Cuenta de orden de mantenimiento:** el contrato cuenta en la empresa a cuya cuenta entró el dinero.
- **El mes:** un cliente cuenta en el mes en que su dinero llegó al banco, aunque el COMER lo aplique antes o después.

## 6. Pagos pendientes de aplicar

- **Qué entra:** los depósitos del mes que el ERP trae como «Encontrados» o «No especificado». Se suman los que la Macro dio por
  aplicados porque su folio ya estaba en el COMER (que se baja días después del cierre), si el COMER los aplicó después del mes o
  nunca. Los de cuentas en dólares van aparte y no se suman, como en la Macro.
- **El corte del mes** sigue el punto 4:
  - aplicado en el mes, cancelado (ventas de Memorial) o sin dato (agua);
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
| 28-dic-2026 | Clientes: persona = titular principal (sin copropietarios); casa o lote lo decide el COMER por su documento y, sin pago del COMER, Administración; QROJMC y CAVQRO son adherentes; Memorial por id de venta (§5.1). |
| 28-dic-2026 | Cobranza: los lotes cuyo siguiente documento es todo el saldo cuentan completos en la ideal, como en CI, y ya no llevan aviso en pantalla. |
| 28-dic-2026 | En «Cobranza del mes», el % de la fila Total divide los totales del grupo, igual que las tarjetas. Es lo que CI presenta en su lámina de enero a mayo (comprobado contra sus PDF de revisión); la celda «PROMEDIO» de su Excel (promedio simple de las empresas) no se presenta y queda solo como nota. |

**Por decidir:**

- **Estatus de las tablas de CI de julio a septiembre:** no coincide con su propia reconstrucción lote por lote. Preguntar cuál usó.
- **Agua:** no hay fuente para saber si un pago de agua ya se aplicó.
