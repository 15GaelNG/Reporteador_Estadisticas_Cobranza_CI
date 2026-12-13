# ¿De qué producto es cada póliza del ERP? (renglones 13–17)

Los renglones 13 a 17 del reporte salen de la Hoja1 del ERP:

| Renglón | Qué es |
|---|---|
| 13 | No aplicados (los "Encontrados") |
| 14 | Prediales |
| 15 | Gastos de administración |
| 16 | Deslindes |
| 17 | No especificados |

Son depósitos que ya están en el banco y en el ERP, pero que Neodata todavía no aplica. Como no pasan por Neodata, no traen contrato ni producto. Este documento explica cómo el sistema decide su producto.

- Las reglas viven en `src/core/ProductoErp.js`.
- La búsqueda de evidencia vive en `tools/job/evidencia-erp.cjs`.
- Las pruebas están en `test/producto-erp.test.cjs`.

## La idea en una frase

Para cada póliza, el sistema **busca qué dicen las otras fuentes** sobre ese depósito y aplica **9 reglas en orden**. Gana la primera regla que se cumple.

## Las fuentes (la "evidencia")

Todas son copias locales y se leen en **solo lectura**. Si falta una, se decide sin ella.

| Fuente | Qué aporta | Cómo se encuentra el depósito |
|---|---|---|
| **Libro de bancos de Admon** | El CONCEPTO, el LOTE y las OBSERVACIONES que escribió Administración | 1) Mismo número de póliza y mismo monto. 2) Mismo folio y mismo monto. 3) Mismo monto con fecha a ±3 días, solo si hay un único candidato. Se busca en el mes del reporte, el anterior y el siguiente, y solo en los libros de esa empresa y esa cuenta. |
| **Depósitos de Neodata** | El contrato y el concepto con que se aplicó el pago, si ya se aplicó | Empresa + folio del depósito |
| **Catálogo de clientes de Neodata** | Contratos de esa referencia bancaria, con su estatus ("Venta", "Apartado Casa"…) y si están cancelados | La referencia que viene en la póliza (`Ref: …`) |
| **CRM Casas** | Si el lote tiene un proceso de casa en curso, finalizado o cancelado | El lote que dieron las otras fuentes |
| **Revisión a mano** | La decisión que tomó Control Interno con evidencia (`tools/encontrados/revision-manual-*.json`, fuera del repo) | Empresa + póliza + monto |

Un empate débil (por monto y fecha) que cae en **otro lote** que el que dicen Neodata o el catálogo **se descarta**. Así se evita confundir dos pagos iguales del mismo día.

## Las 9 reglas, en orden

### R1 · La revisión a mano gana siempre
Si Control Interno ya revisó la póliza y dejó su decisión con un comentario, esa decisión manda.
*Ejemplo:* un depósito que las fuentes no aclaran; CI revisa el estado de cuenta y decide "Casas".

### R2 · Memorial
Es Memorial si se cumple cualquiera de estas:
- el proyecto contable termina en `-MEM`;
- la póliza dice `MMCQRO` o `MEMORIAL`;
- Admon lo marcó como Memorial en el libro.

*Ejemplo:* proyecto `XXX-QRO-LOT-MMC-M02-MEM` → Memorial, aunque no haya libro.

### R3 · El concepto de Admon nombra el producto
Si el CONCEPTO del libro dice:

| Si el concepto dice | Producto |
|---|---|
| Protección Maderas / Seguro | Seguros |
| Toma, consumo, medidor, reconexión, pipa, factibilidad u OOAM | OOAM |
| Flex | Maderas Flex |
| Living | Living Maderas |

### R4 · Lote de mantenimiento (letra M)
Si el lote termina su segundo bloque en **M** (`AAAJAL-XXXM-012`), es Mantenimiento. Suele ser un pago que Admon pasa a GPH.

### R5 · ¿Casa o lote? Manda la referencia con que pagó el cliente
Es la regla más delicada: un lote con casa lleva la misma letra H que un lote solo. Se rehízo el 13-dic-2026 después de validarla contra **213 mil pagos ya aplicados en Neodata** (ver `docs/validacion-casas-lotes.md`). La idea: **cada contrato (el del lote y el de la casa) tiene su propia referencia bancaria**, y la que usó el cliente dice a qué le pagó.

En orden:
1. **MPS** → Casas (solo vende casas).
2. **Neodata ya lo aplicó** a un plan de casa ("PLAN DE CREDITO CASA 1", "ABONO CAPITAL CASA", "ENGANCHE DIFERIDO CASA"…) → Casas. Si lo aplicó a un plan de lote → Lotes.
3. **La referencia es de un contrato de casa** en el catálogo de Neodata → Casas, aunque Admon haya escrito "INGRESOS LOTES". Contrato de casa = estatus "Casa", "Casa 1", "Jurídico Casa", "Liquidado Casa", "Rescisión Casa" (95–100% casa) o proyecto `-CAS-` / `-CAL` / "CASAS" (98%).
   - **"Apartado Casa" NO es contrato de casa**: es el lote con la casa apartada y el cliente sigue pagando su lote (solo 7.8% fue casa).
4. **Lote y casa comparten la referencia** → Casas si la casa está **terminada** en el CRM Casas o Admon lo marcó casa (98–100%); si no, Lotes (50/50, no alcanza).
5. **Enganche de una casa que todavía no tiene contrato**: concepto de Admon de casas + observación "ENGANCHE CASA" / "APARTADO CASA" + casa **en proceso** en el CRM → Casas (25 de 26 terminaron en un plan de casa).
6. **Sin referencia útil**: Admon lo marcó casa **y** el lote tiene contrato de casa vigente o la casa terminada → Casas.
7. Todo lo demás sigue a la R6 (letra del lote).

Lo que **no** basta (y por qué), medido con los datos:
| Señal sola | Veces | Fue casa |
|---|---|---|
| Casa **en proceso** en el CRM | 1,761 | 2.8% (mientras se construye, el cliente sigue pagando su lote) |
| Concepto de Admon "INGRESOS CASAS" con la casa cancelada | 44 | 4.5% |
| "INGRESOS CASAS" sin observación y casa en proceso | 7 | 43% |
| Concepto "INGRESOS LOTES" | 198,129 | 1.8% (Admon pone lotes a muchos pagos de casa) |

**Admon escribió "casa" y la regla dice otra cosa** → se queda lo que dice la regla, pero con **confianza baja** y la nota "Admon lo marcó casa: confirmar", para revisarlo con Administración.

### R6 · La letra del lote
Si nadie dijo casa, decide la letra del lote:

| Letra | Producto |
|---|---|
| H (habitacional) o C (comercial) | Lotes |
| O | OOAM (agua) |
| S | Seguros |

El lote se toma en este orden:
1. el contrato de Neodata;
2. el lote del libro;
3. el contrato vigente de la referencia;
4. "Contrato X" en el texto de la póliza.

Cuando una referencia tiene el lote (H) y su toma de agua (O), se prefiere el lote. Casi siempre el pago es la mensualidad.

### R7 · Concepto de lotes de Admon
Si no hay lote pero Admon puso un concepto de lotes, el producto es Lotes.

### R8 · Reglas de texto de siempre
Son las de la pestaña REGLAS, ámbito `erp`, que Control Interno puede editar. Buscan palabras en el proyecto o en la descripción de la póliza.

### R9 · Sin evidencia
- Si ninguna fuente reconoce el depósito, queda **Por clasificar**. Va a "Diferencias por aclarar" para que alguien lo revise.
- Si el job corre sin fuentes de apoyo (por ejemplo, en Apps Script), se usa el producto por omisión de antes: Lotes.

## ¿Qué tan seguro es? (confianza)

| Confianza | Cuándo |
|---|---|
| **Alta** | 3 fuentes o más coinciden, o el libro se encontró por póliza/folio y otra fuente coincide |
| **Media** | 2 fuentes coinciden, o solo el libro por póliza/folio |
| **Baja** | Una sola fuente débil. Siempre que queda "Por clasificar". |

La explicación sale en el detalle de cada movimiento: "Producto por R5 Casa o lote: Casa: libro + casas (confianza alta)".

## Tipo de movimiento

Además del producto, se marca si es dinero nuevo o no:
- **SALIDAS TI**: "Pago que Admon pasa a otra empresa".
- **INGRESOS TI OTRAS EMPRESAS**: se busca la salida que le dio origen (mismo lote y monto, hasta 75 días antes). Con eso se marca como:
  - "Pago de cliente recibido en otra cuenta del grupo" (sí es cobranza); o
  - "Reubicación (no es dinero nuevo)".

## Cómo se validó

Detalle completo en `docs/validacion-casas-lotes.md`. En corto:

| Llave de respuestas (la "verdad" es dónde aplicó Neodata el dinero) | Casos | Acierto | Casas detectadas |
|---|---|---|---|
| **A**: Encontrados jul–nov que Neodata aplicó después (mismo folio y monto) | 398 | **98.5%** | 98 de 100 |
| **B**: pagos ya aplicados, ligados a su renglón del libro de Admon (lote + monto + fecha ±3 días), decididos **sin** ver a Neodata | 213,136 | **99.7%** | 7,383 de 7,563 (97.6%) |

Antes de rehacer la R5, la misma prueba daba 89.7% (A) y detectaba solo 47% de las casas (B).
Maderas Flex (97%), Seguros (7 de 7) y OOAM (12 falsos en 200 mil) también se midieron con la llave B.
Octubre 2026: el neto sigue cuadrando al centavo con el oficial (las reglas solo reparten producto).

## Cómo revisarlo

```
node tools/encontrados/comparar-reglas.cjs <carpeta ERP> 2026-11 [--sin-revision]   # reglas vs revisión
node tools/encontrados/ver-evidencia.cjs  <carpeta ERP> 2026-11 "EMP|póliza|monto"  # por qué decidió eso
```

Estas herramientas están en `tools/encontrados/`, que es local (no se sube).
