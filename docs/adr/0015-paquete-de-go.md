# 0015. Un paquete de Go que empieza por emitir

- Estado: aceptada
- Fecha: 2027-01-02

## Contexto

La [hoja de ruta](../mantenimiento/roadmap.md) dejó afuera un tercer lenguaje. Mientras tanto,
un servicio escrito en Go que emite webhooks tuvo que reescribir las reglas de la sección 8 a mano
y copiar los vectores para comprobarlas. Funcionó, y mostró dos cosas: que las reglas se pueden
escribir en Go sin ninguna dependencia, y que cada servicio que lo haga por su cuenta queda con
una copia que nadie compara con las otras.

Lo que un servicio en Go necesita primero es emitir: firmar, no entregar a direcciones internas,
clasificar la respuesta y saber cuándo reintentar. Recibir, con sus catorce esquemas y sus
almacenes, es varias veces más código y no tenía quien lo pidiera.

## Decisión

1. El repositorio suma un paquete de Go en `go/`, con el módulo
   `github.com/PabloAlaniz/omniwebhook/go`. Lleva la misma versión que los otros dos.
2. **Cubre el lado de emitir**: las dos firmas de la sección 7, la política de URLs, la
   clasificación, los reintentos, la salud de un destino, los tipos de evento y un intento de
   entrega sobre `net/http` que se conecta a la dirección validada. No recibe, y no trae registro
   sobre una base, bandeja de salida ni despacho.
3. Tiene las mismas cuatro capas de la [decisión 0001](0001-arquitectura-en-capas.md): `domain`,
   `application`, `adapters` y el paquete raíz como entrada. La dirección de las dependencias la
   comprueba un test del propio paquete, que además falla si aparece una dependencia que no sea
   de la biblioteca estándar.
4. Los vectores no se copian: los tests los leen de `spec/vectors`. El paquete corre todos los de
   `firmar/` y los de `entregar/` menos el de la bandeja.
5. El agente de Go entra en la prueba de interoperabilidad para lo que implementa. Lo que firma lo
   verifican los otros dos paquetes, y las reglas de la entrega se comparan entre los tres.
6. El dominio usa segundos enteros para la hora, como la especificación, y no `time.Time`: el
   reloj llega inyectado y lo que se guarda en las tablas compartidas son segundos.
7. Un módulo de Go se publica con un tag. Como vive en una carpeta, el tag lleva la carpeta
   adelante (`go/v1.2.3`), y lo crea el mismo workflow que publica los otros paquetes.

## Consecuencias

- Un servicio en Go emite con las mismas reglas que los otros sin escribirlas de nuevo, y puede
  usar sólo `domain` si ya tiene su propio envío.
- «El mismo comportamiento en cada lenguaje» deja de valer para todo: vale para lo que cada
  paquete implementa. La tabla del README dice qué trae cada uno.
- Un cambio en la sección 7 o en la 8 ahora se hace en tres paquetes. La prueba de
  interoperabilidad lo hace notar si uno queda atrás.
- Si más adelante el paquete de Go recibe, los esquemas entran como adaptadores con los vectores
  de `verificar/`, igual que en los otros dos. Esta decisión no lo impide ni lo promete.
- El transporte de Go no reutiliza conexiones: cada intento se conecta a la dirección que se
  validó para ese intento. Es más lento que mantenerlas abiertas y no deja dudas sobre a dónde
  va cada uno.
