# 0012. Una bandeja sobre SQLite, sin bloqueo de filas

- Estado: aceptada
- Fecha: 2026-12-18

## Contexto

La [decisión 0009](0009-bandeja-de-salida.md) dejó la bandeja con dos adaptadores, memoria y
PostgreSQL, y anotó que SQLite no tenía todavía. El almacén de reservas y el registro de
entregas ya tienen adaptador sobre SQLite, y quien emite desde un solo servidor, desde libSQL o
desde un Worker con D1 se quedaba sin bandeja.

La toma de PostgreSQL se apoya en `FOR UPDATE SKIP LOCKED`, que SQLite no tiene.

## Decisión

1. Hay una bandeja sobre SQLite en los dos paquetes, con las mismas cuatro operaciones y la
   misma purga que la de PostgreSQL. Pasa el mismo contrato, el de los vectores de
   `entregar/bandeja`.
2. Cada operación es una sola sentencia. La toma es un `UPDATE … WHERE seq IN (SELECT … ORDER
   BY available_at, seq LIMIT ?) RETURNING …`. SQLite deja escribir a una sola conexión por vez
   y una sentencia que escribe toma ese permiso antes de leer, así que dos tomas simultáneas no
   ven las mismas filas libres. No hace falta saltear filas bloqueadas: la segunda toma espera a
   la primera. Un test con varias conexiones sobre el mismo archivo lo comprueba en los dos
   paquetes, en modo WAL y con el diario clásico.
3. La tabla es la misma en los dos paquetes, como las otras de SQLite, pero no está en la
   especificación: la especificación sólo fija la de PostgreSQL. Que coincidan lo comprueba la
   prueba de interoperabilidad, que encola en un paquete y toma en el otro sobre un mismo archivo.
4. `seq` es la clave de la fila (`INTEGER PRIMARY KEY`) y el par `(message_id, endpoint_id)` es
   único. No se usa el `rowid` implícito porque `VACUUM` lo puede renumerar, y `seq` es el que
   ordena.
5. Encolar en la transacción de quien integra se hace igual que en PostgreSQL: con un cliente
   que no confirma. En Python es `Sqlite3ConnectionClient`; en TypeScript alcanza con
   `sqliteClient` sobre la misma conexión mientras la transacción está abierta.
6. En Python hay sólo variante sincrónica, como en el resto de lo que hay sobre SQLite:
   `sqlite3` no es asincrónico.

## Consecuencias

- Varios procesos pueden despachar sobre el mismo archivo, pero se turnan para escribir: la
  bandeja sobre SQLite sirve para un servidor, no para muchos despachadores muy activos. Hacen
  falta el modo WAL y un tiempo de espera para que el que llega segundo espere en vez de fallar
  con «database is locked».
- En D1 no hay transacciones interactivas: encolar no puede ir en la transacción del cambio que
  origina el mensaje.
- D1 devuelve los BLOB como un arreglo de números; el adaptador de TypeScript acepta esa forma,
  además de `Uint8Array` y `ArrayBuffer`.
- Redis y los almacenes clave-valor siguen sin bandeja.
