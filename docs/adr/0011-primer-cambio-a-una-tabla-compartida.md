# 0011. Primer cambio a una tabla compartida: una columna nula y un registro que la tolera

- Estado: aceptada
- Fecha: 2026-12-18

## Contexto

Un intento sin respuesta queda en el registro con la clase `retryable` y el estado HTTP nulo, pero sin
decir si se agotó el tiempo de espera o si no se pudo conectar. El transporte lo sabe, y el tramo
de la telemetría lo lleva en `error.type`; el registro lo perdía. Quien integra no podía decirle a
su cliente «tu servidor tardó demasiado» en lugar de «no pudimos conectarnos».

Agregar ese dato cambia la tabla de intentos, que es compartida: la especificación la describe
para que lo que registra un paquete lo lea el otro (sección 8.4). Es el primer cambio a una tabla
compartida desde que existen, y no hay un mecanismo de migraciones: los esquemas son
`CREATE TABLE IF NOT EXISTS`, que no toca una tabla que ya existe.

Las sentencias nombran sus columnas. Un paquete nuevo que escribiera `failure` sobre una tabla vieja
fallaría al registrar, y eso pasa después del POST: el destino ya recibió el mensaje, el intento no
queda registrado y, con la bandeja de salida, la entrada no se cierra y vuelve a salir. Un despliegue
gradual, con servicios viejos y nuevos sobre la misma base, terminaría mandando duplicados.

Los [criterios de compatibilidad](../compatibilidad.md) dicen que las tablas compartidas no cambian
de forma incompatible dentro de una misma versión de la especificación: dos servicios con
versiones distintas del paquete tienen que poder seguir usando la misma base.

## Decisión

1. La tabla de intentos gana una columna, `failure`: `text`, nula, sin valor por defecto. Vale
   `timeout` o `network` si no hubo respuesta, y es nula si la hubo o si la política de URLs
   rechazó el intento, porque eso ya lo dicen la clase `blocked` y `problem`.
2. Un registro sobre una tabla que todavía no tiene la columna sigue guardando los intentos, sin
   ese dato, y al leerlos lo devuelve nulo. Lo exige la especificación, para los dos paquetes. El
   registro pregunta una vez, en el primer uso, si la tabla tiene la columna: en PostgreSQL con
   `to_regclass` y `pg_attribute`, en SQLite con `PRAGMA table_info`.
3. En PostgreSQL, el esquema agrega `ALTER TABLE … ADD COLUMN IF NOT EXISTS failure text`. Correr
   el esquema de nuevo, como ya se podía, actualiza una tabla vieja.
4. SQLite no tiene `ADD COLUMN IF NOT EXISTS`. Hay una función aparte, `sqlite_ledger_upgrade`
   (`sqliteLedgerUpgrade`), que devuelve el `ALTER TABLE` para correrlo una sola vez, como una
   migración de D1. Devuelve el SQL y no lo ejecuta, como los esquemas: así entra en las
   migraciones de quien integra y no depende de cómo cada cliente corre una sentencia sin filas.
5. El dato es opcional en el tipo de TypeScript, y tiene `None` por defecto en Python: un registro
   propio o un test que arma un intento a mano sigue andando.
6. `spec/VERSION` no cambia: ningún pedido ni ninguna entrega da otro resultado.

## Consecuencias

- Un servicio viejo sobre una tabla actualizada escribe sin nombrar `failure`, que queda nula. Uno
  nuevo sobre una tabla vieja escribe sin el dato. Los dos conviven antes y después de actualizar.
- Quien no actualiza no pierde intentos: pierde sólo el motivo del fallo, hasta que actualice.
- El registro recuerda la respuesta de la primera pregunta mientras viva. Después de actualizar la
  tabla, un proceso que ya la había mirado sigue sin escribir el dato hasta que se lo vuelve a
  crear.
- Correr `sqlite_ledger_upgrade` sobre una tabla que ya tiene la columna falla con
  `duplicate column name`. Una tabla creada con el esquema nuevo no lo necesita.
- Cada registro hace una consulta más, una sola vez.
- Los próximos cambios a una tabla compartida siguen esta regla: columnas nuevas nulas, un esquema
  que las agrega al correrlo de nuevo donde la base lo permite, y paquetes que toleran la tabla
  vieja. Sacar o cambiar una columna sí es incompatible y necesita otra versión de la
  especificación.
