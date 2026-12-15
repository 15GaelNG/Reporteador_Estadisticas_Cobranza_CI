# Principios de la interfaz

Acordados con Control Interno el 15 de diciembre de 2026, a partir de lo que pide Dirección. Aplican a toda vista nueva y a los cambios de las que ya existen.

## 1. Si se puede representar en una tabla, va en una tabla

Los directivos prefieren tablas a gráficas. Una gráfica solo se queda si su forma es el mensaje, por ejemplo:

- una distribución (el retraso promedio en días);
- un embudo (qué tan listos están los lotes para una casa);
- una tendencia.

Si solo compara montos, va en una tabla con monto, % y total.

- Montos por una categoría: `TablaCifras` (`src/html/js/tabla-cifras.html`).
- Dos entradas, por ejemplo concepto × producto: `TablaCruce`. Todo queda a la vista, sin desglosables.
- Cifras completas (`$448,140,369.79`), no resumidas en M o mil. El interruptor global es `Formato.CIFRAS`.

## 2. Todo, o casi todo, cabe en una sola pantalla

- Se mide con ventanas reales, no con la resolución del monitor. Hay que descontar la barra del navegador y considerar Windows al 125%: un monitor de 1920×1080 deja unos 700 px de alto.
- Comprobación: `npm run vista-previa` y luego `node tools/medir-pantalla.cjs`.
- No se aprieta de más. El espacio libre se reparte para que la vista respire, como `VistaResumen.aire()` con los renglones de la tabla del Tablero.
- Para que quepa, primero se quita lo que repite información. Bajar la letra o el relleno va después.

## 3. Interfaz sin saturar

- Un panel por idea. Nada de paneles que repitan cifras que ya están en otro lado.
- Notas de una línea. La explicación larga va al pasar el mouse (`title`).
- Un filtro va en un solo lugar: el selector de arriba o las pestañas, no los dos.
- Si nadie usa un panel, se quita.

## Cómo se construye

Lo que se repite entre vistas va en un componente (`Pestanas`, `TablaCifras`, `TablaCruce`…), como en React o en el sistema de Inventario. Cada componente documenta su uso al inicio de su archivo, y los colores van como tokens globales.
