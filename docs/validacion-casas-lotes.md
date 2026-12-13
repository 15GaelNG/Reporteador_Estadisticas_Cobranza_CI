# Validación de las reglas de producto del ERP (13-dic-2026)

Pregunta: las reglas que deciden el producto de los depósitos del ERP que Neodata no ha aplicado (renglones 13–17, sobre todo los Encontrados), ¿aciertan? En especial, ¿distinguen **casa vs lote**?

## Cómo se midió

La "verdad" es **dónde terminó aplicando Neodata el dinero**: el plan al que se aplicó ("PLAN DE CREDITO CASA 1", "ABONO CAPITAL CASA", "ENGANCHE DIFERIDO CASA"…) y el proyecto del contrato (`-CAS-`, `-CAL`). MPS siempre es casa; "FLEX" es Maderas Flex; contratos `MM…` son Memorial.

Fuentes (todas en solo lectura):

| Fuente | Qué es |
|---|---|
| Neodata | Depósitos por lote: 508,495 pagos aplicados entre jun y dic 2026 (63 descargas, 1 por empresa y mes) |
| Libros de bancos de Administración 2026 | Pestañas jun–dic: concepto, lote y observación que escribe Admon |
| ERP | Hoja1 de jul–nov 2026 (01. Estadisticas): 4,778 Encontrados |
| Catálogo de clientes de Neodata | Contratos, referencia, estatus y proyecto |
| CRM Casas | Procesos en curso, terminados y cancelados |

Dos llaves de respuestas:

- **Llave A (la honesta):** Encontrados de jul–nov que Neodata aplicó después (mismo folio y mismo monto): **398**. Se deciden con la evidencia que tendría el sistema, **quitándole** la respuesta de Neodata.
- **Llave B (la grande):** pagos ya aplicados ligados a su renglón del libro de Admon (mismo lote, monto y fecha ±3 días): **213,136**. Se deciden como si fueran Encontrados (sin Neodata). Ojo: aquí la referencia es la del contrato donde se aplicó, así que favorece un poco a la señal "referencia"; por eso la llave A es la que manda.

## Qué tan confiable es cada señal (llave B)

| Señal | Veces | Fue casa |
|---|---|---|
| Empresa MPS | 1,707 | 100% |
| Proyecto del contrato `-CAS-` / `-CAL` | 3,004 | 98.4% |
| Observación de Admon "ENGANCHE CASA" | 111 | 97.3% |
| Concepto de Admon con "CASA" | 3,342 | 97.1% |
| CRM Casas: casa terminada | 6,124 | 95.5% |
| Estatus del contrato "Casa", "Casa 1", "Jurídico Casa"… | ~11,600 | 95–100% |
| Estatus "Apartado Casa" | 475 | **7.8%** |
| CRM Casas: casa **en proceso** | 1,761 | **2.8%** |
| Concepto "INGRESOS LOTES" | 198,129 | 1.8% |

Hallazgos:
1. **"En proceso" en el CRM no es casa:** mientras se construye, el cliente sigue pagando su lote. La regla anterior lo contaba como voto de casa.
2. **"Apartado Casa" no es contrato de casa:** es el lote con la casa apartada.
3. **Admon pone "INGRESOS LOTES" a muchos pagos de casa** (3,470): su concepto no es decisivo.
4. **Lo que decide es la referencia con que pagó el cliente:** el lote y la casa tienen cada uno la suya.
5. **El enganche de una casa sin contrato** (concepto de casas + "ENGANCHE CASA" + casa en proceso) sí es casa: 25 de 26. Estos pagos casi nunca se aplican en Neodata mientras la casa está en proceso, y por eso abundan entre los Encontrados.

## Resultado

| | Llave A: acierto | Llave A: casas | Llave B: acierto | Llave B: casas detectadas |
|---|---|---|---|---|
| Regla anterior | 89.7% | 88 de 100 (27 falsas) | 97.8% | 47% |
| **Regla nueva** | **98.5%** | **98 de 100 (2 falsas)** | **99.7%** | **97.6%** |

Otros productos (llave B):

| Producto | Resultado |
|---|---|
| Maderas Flex | 506 de 522 |
| Seguros | 7 de 7 |
| OOAM | 12 falsos en ~200 mil |

Memorial no se aplica en Neodata, así que no se pudo medir así. Su regla usa identificadores explícitos: proyecto `-MEM`, texto MMCQRO.

## Límites

- El estado del CRM Casas y del catálogo es el de hoy (12-dic), no el del día del pago.
- La llave A es chica (398): la mayoría de los Encontrados no se ha aplicado todavía.
- "INGRESOS CASAS" sin observación con la casa en proceso queda en Lotes, pero con **confianza baja**. La evidencia es 3 de 7: hay que confirmarlo con Administración.

## Cómo repetirlo

Herramientas locales en `tools/encontrados/validacion/` (no se suben: usan datos reales):

| Paso | Herramienta |
|---|---|
| Convertir los depósitos de Neodata | `neo-a-jsonl.py` |
| Correr ambas llaves (con `--ventana 3`) | `validar.cjs` |
| Resumen | `resumen.cjs` |
| Probar variantes de la regla en segundos | `probar.cjs` |
