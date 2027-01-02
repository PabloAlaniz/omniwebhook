# 0016. Las IPv6 que llevan una IPv4 adentro se bloquean enteras

- Estado: aceptada
- Fecha: 2027-01-02

## Contexto

La política de URLs ya bloqueaba `64:ff9b::/96`, el prefijo con el que una pasarela NAT64 traduce
una IPv6 a la IPv4 que lleva en sus últimos 32 bits. Hay otros tres rangos que hacen lo mismo y
no estaban en la lista:

| Rango | Qué es | Dónde va la IPv4 |
|---|---|---|
| `64:ff9b:1::/48` | NAT64 de uso local (RFC 8215) | En los últimos 32 bits |
| `2001::/32` | Teredo (RFC 4380) | La del cliente, invertida, en los últimos 32 bits; la del servidor, después del prefijo |
| `2002::/16` | 6to4 (RFC 3056) | En los 32 bits que siguen al prefijo |

En una red que tenga una de esas pasarelas, `2002:a00:1::` llega a `10.0.0.1`. Para la lista de
rangos bloqueados era una dirección pública cualquiera.

## Decisión

1. Los tres rangos se suman a los bloqueados de la sección 8.1.
2. Se bloquean **enteros**, sin extraer la IPv4 para evaluarla, a diferencia de `::ffff:0:0/96`.
   Una IPv6 que envuelve una IPv4 es esa IPv4 para el sistema operativo; en estos rangos la
   traducción la hace la red, cada uno guarda la IPv4 en otro lugar y Teredo además la invierte.
   Tres extractores más son tres lugares donde equivocarse, para habilitar un tráfico que casi no
   existe: 6to4 y Teredo están en desuso.
3. Son rangos bloqueados comunes: una red permitida los habilita, como a cualquier otro. No
   entran en los que nunca se permiten.

## Consecuencias

- Un destino con una dirección 6to4 o Teredo, o detrás de un NAT64 de uso local, deja de recibir:
  el intento queda `blocked` con `blocked_address`. Quien lo necesite lo habilita con una red
  permitida.
- La lista es la misma en los tres paquetes, y `entregar/direcciones` suma los bordes de cada
  rango.
- Es un cambio de comportamiento dentro de la versión `0` de la especificación, que lo admite
  entre versiones menores.
