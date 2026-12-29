# Cuadre de la IC con Contabilidad

Pantalla **Ingresos › Cuadre IC**. Por empresa y por cuenta de banco, compara la póliza IC de Contabilidad con lo que la explica, razón por razón. Igual que «Desde el banco», los datos se calculan en la PC y la pantalla solo los muestra.

| Pieza | Dónde |
|---|---|
| Cálculo (puro) | `src/core/CuadreIc.js` |
| Herramienta local | `tools/cuadre-ic/calcular.cjs` → `CUADRE_IC_AAAA-MM.json` |
| Servidor | `src/servidor/CuadreIc.js` · `apiCuadreIc(mes)` · permiso `conta.ic` |
| Pantalla | `src/html/vistas/cuadreic.html` · `src/html/js/vista-cuadreic.html` |
| Pruebas | `test/cuadre-ic.test.cjs` (datos inventados) |

## La cuenta

```
IC de Contabilidad = Aplicado en el COMER
                   + lo que el ERP deja sin aplicar (Encontrados, OOAM, Seguros, Memorial, Predial, Gastos Admon, Deslinde, No especificado)
                   + Excedente (MontoExcedente del COMER)
                   + Diferencia          ← tiene que dar 0
```

- **IC de Contabilidad**: en los «Conceptos pólizas» de cada empresa, el RESUMEN apunta (columna D) a la celda COMPROBACION de la hoja de cada cuenta. La IC es la columna D del renglón INGRESOS COMERCIALIZACION de esa hoja, arriba de COMPROBACION. Si el RESUMEN apunta a otra celda (p. ej. DIFERENCIA) o a una hoja que ya se contó, esa IC no se cuenta otra vez y queda un aviso.
- **ERP**: las pólizas IC en pesos de la macro del ERP (`Macro.hoja1`). OK es lo que el COMER aplicó; cada otra etiqueta es una razón. Las pólizas inversas no son razón: solo se descuentan al buscar la causa.
- **COMER**: la hoja Resultado de Macro COMER (si el archivo no la trae, se le corre la macro). No entran las cuentas de EUA (« - 1»), las cuentas de orden ni los renglones con Obs CI 1 «CUENTA DE ORDEN».
- **GPH y MPS no tienen ERP.** La IC de GPH se compara solo con el COMER. MPS «no aplica»: Contabilidad no le separa la IC.
- **Solo pesos**: las cuentas en dólares (por nombre o por su fórmula) quedan fuera y se listan abajo de la tabla.

## Cuentas y grupos

Cada cuenta de Contabilidad se liga con su cuenta del ERP y con su cuenta del COMER:

1. **ERP**: por importe (una sola cuenta del ERP con la misma IC) o por número (los dígitos de la hoja o del nombre contra el número de banco del ERP: igual, «empieza con» sin los ceros de la izquierda, o «termina con» con sus ceros).
2. **COMER**: por los folios de su cuenta del ERP (80 % o más de los folios en la misma cuenta del COMER) o por número. Al final, una cuenta sin COMER toma la única cuenta del COMER libre cuyo total sea igual a su IC.
3. A mano, si hace falta: `reporteador-datos/config/cuadre-ic.json › ligas › EMP › «nombre|hoja» › { erp, comer }` (fuera del repo).

Las cuentas que comparten cuenta del ERP o del COMER van juntas en un grupo, para no contar nada dos veces. Lo que no liga con ninguna va en el renglón **«Sin cuenta de Contabilidad»**, así el total de la empresa siempre es exacto.

## La causa de una diferencia

| Causa | Cuándo |
|---|---|
| Contabilidad la ajustó a mano | La IC de su hoja es una cifra escrita a mano más o menos celdas (p. ej. «=365704.25-N51»). Si lo que quitó es igual a las pólizas IC que su hoja marca «No conciliadas», se dice; el ERP y el COMER sí las traen. |
| Proyectos que no vienen en el ERP | Contabilidad trae más IC que el ERP, y en esa cuenta hay pagos del COMER de proyectos que nuestro ERP no trae. Lo más probable es que sean sus depósitos sin aplicar (el ERP no deja verlos). |
| Contabilidad trae más (o menos) IC que el ERP | Igual que la anterior, pero sin proyectos faltantes: la diferencia es entre Contabilidad y el ERP. |
| Depósitos distintos de lo aplicado | En proyectos que sí vienen en el ERP: la IC de un depósito no es igual a lo que el COMER aplicó con su folio. Al pasar el mouse se ve cuántos depósitos y por cuánto. |
| IC del ERP sin razón | El ERP trae IC con una etiqueta que no es razón del cuadre (SIN CLASIFICAR, Cancelada…). |

En el JSON: `causas.faltantes = IC − (IC del ERP − inversas) − COMER de proyectos sin ERP` y `causas.presentes = IC del ERP OK − COMER de proyectos con ERP`.

## Correr un mes

```
node tools/cuadre-ic/calcular.cjs AAAA-MM --carpeta "<carpeta del mes en 01. Estadisticas>" [--comer "<carpeta>"] [--erp "<carpeta>"] [--detalle] [--subir]
```

Tarda unos 3 minutos. Deja `CUADRE_IC_AAAA-MM.json` en la copia local de artefactos. Con `--subir` lo publica en «30 Oro/cortes» de **PRUEBAS** (nunca en otro ambiente). La pantalla muestra el último mes y deja elegir los demás.

El JSON no lleva nombres de clientes ni folios: nombres de cuenta, sumas y conteos. De las cuentas del COMER solo van los últimos 6 dígitos.

## Pantalla

- Pestañas: **Todas** (una fila por empresa) y una por empresa. El número de la pestaña es cuántas cuentas no cuadran (✓ = todas cuadran).
- Columnas: IC de Contabilidad, solo las razones que traen dinero, Diferencia y Causa. Cifras completas en pesos, sin «$».
- Al pasar el mouse por el nombre de una cuenta: su hoja, con qué cuenta del ERP y del COMER se ligó y cómo.
- Las cuentas sin IC en el mes no se muestran (se dice cuántas son, abajo de la tabla).
