# Revisor de PL/SQL

Encuentra errores que Oracle compila sin quejarse y que luego rompen en producción. Funciona en la terminal y [en el navegador](https://guillermojuliangallegogonzalez.github.io/revisor-plsql/), sin enviar tu código a ningún sitio.

[![Un paquete de ejemplo con nueve fallos señalados](docs/revisor.webp)](https://guillermojuliangallegogonzalez.github.io/revisor-plsql/)

Este procedimiento compila y parece correcto. Borra la tabla entera:

```sql
CREATE OR REPLACE PROCEDURE borrar_pedido(id NUMBER) IS
BEGIN
  DELETE FROM pedidos WHERE id = id;
END;
```

```text
pedidos.prc:3:29  error  comparacion-consigo-misma
  «id» es a la vez una columna y un parámetro. Aquí gana la columna y se cumple en todas las filas.
  3 │   DELETE FROM pedidos WHERE id = id;
    │                             ^^^^^^^
```

## Qué busca

| Regla | Qué señala | Gravedad |
| --- | --- | --- |
| `errores-silenciados` | Un error que nadie llega a ver | error |
| `inyeccion-sql` | SQL dinámico hecho pegando textos | error |
| `comparacion-consigo-misma` | Una columna comparada consigo misma | error |
| `comparacion-con-null` | Comparar con NULL usando = o <> | error |
| `commit-en-disparador` | COMMIT o ROLLBACK en un disparador | error |
| `commit-en-bucle` | COMMIT dentro de un bucle | aviso |
| `sql-en-bucle` | Una sentencia SQL por cada vuelta | aviso |
| `bulk-sin-limite` | BULK COLLECT sin límite | aviso |
| `codigo-inalcanzable` | Código que no se ejecuta nunca | aviso |
| `not-in-subconsulta` | NOT IN con una subconsulta | consejo |
| `select-asterisco` | SELECT * en código guardado | consejo |
| `variable-sin-usar` | Una variable que nadie usa | consejo |

La [web](https://guillermojuliangallegogonzalez.github.io/revisor-plsql/) explica cada una con un ejemplo que falla y otro que no. Esos ejemplos salen del propio código y las pruebas comprueban que se cumplen.

## Usarlo en la terminal

Hace falta Node 22.18 o posterior. No tiene dependencias en ejecución.

```bash
git clone https://github.com/guillermojuliangallegogonzalez/revisor-plsql.git
cd revisor-plsql
npm install
npm run revisar -- ejemplos/facturacion.pkb
```

| Opción | Para qué |
| --- | --- |
| `--formato json` | Pasar el resultado a otra herramienta |
| `--formato github` | Ver los avisos sobre el código en una pull request |
| `--sin select-asterisco,variable-sin-usar` | Quitar reglas |
| `--estricto` | Que los avisos también hagan fallar la integración continua |

Termina con `1` si hay errores y con `2` si no ha podido leer algo. Para callar un aviso concreto, escribe encima de la línea `-- revisor: ignorar nombre-de-la-regla`.

## Cómo funciona

1. [`src/nucleo/lexico.ts`](src/nucleo/lexico.ts) parte el código en palabras, textos y signos.
2. [`src/nucleo/analizador.ts`](src/nucleo/analizador.ts) reconstruye la estructura: paquetes, procedimientos, bloques, bucles, ramas y manejadores.
3. [`src/revisar.ts`](src/revisar.ts) recorre esa estructura y pasa cada parte a las [reglas](src/reglas).

**No es un analizador completo del lenguaje, y es a propósito.** Entiende la estructura y deja las expresiones y el SQL como listas de palabras. Con eso basta para las reglas, y permite seguir adelante con código a medio escribir o con sintaxis que no conoce.

**La inyección se sigue a través de las variables.** Si `v_sql` se va formando a trozos, la regla busca de dónde sale cada uno. Da por buenos los textos fijos, las constantes, los números y lo que pasa por `DBMS_ASSERT`.

## Cómo se ha probado

- Cada regla salta en su ejemplo malo, y su ejemplo bueno no tiene ningún otro fallo.
- 3.000 códigos rotos al azar, con semilla fija, para comprobar que nunca se cuelga ni señala un sitio que no existe.
- Revisado con unas 98.000 líneas de tres proyectos abiertos: [utPLSQL](https://github.com/utPLSQL/utPLSQL), [Alexandria](https://github.com/mortenbra/alexandria-plsql-utils) y [Logger](https://github.com/OraOpenSource/Logger). Entiende la estructura de todos los archivos y tarda menos de un segundo. De ahí salieron varias correcciones, como los constructores de tipos y la compilación condicional.

```bash
npm test
```

## Límites

- No se conecta a Oracle: no sabe qué tablas, columnas o tipos existen.
- No sigue un valor de un procedimiento a otro, ni sabe si una constante viene de otro paquete.
- `variable-sin-usar` solo mira las variables de procedimientos, funciones y bloques principales.
- En la compilación condicional lee todas las ramas a la vez.

Hecho por [Guillermo Gallego](https://www.guillermogallego.dev).
