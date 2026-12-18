# 0013. Un firmante por destino, que llega desde el directorio

- Estado: aceptada
- Fecha: 2026-12-18

## Contexto

Un emisor con muchos clientes le da a cada destino su propio secreto: si se filtra el de uno, los
demás no quedan expuestos, y cada cliente rota el suyo cuando quiere. Hasta ahora el firmante era
uno solo por `SendWebhook`. La decisión 0009 dejó una salida: pasarle al despacho, en lugar de
`SendWebhook`, algo que eligiera el emisor según `delivery.endpoint.id`.

Esa salida obliga a armar un emisor por destino, o a guardarlos en un mapa que hay que mantener
al día cuando un cliente rota su secreto. Y la consulta que de verdad sabe cuál es el secreto de
un destino ya existe: el directorio de destinos, que tiene variante sincrónica y asincrónica y
donde quien integra ya lee la URL de su base de datos.

## Decisión

1. Un destino puede traer su propio firmante: `signer` en `ResolvedEndpoint`, lo que devuelve el
   directorio, y en `Endpoint`, el destino de una entrega. Es opcional; sin él se firma con el del
   emisor, como hasta ahora.
2. El despacho pasa el firmante del directorio a la entrega, y `SendWebhook` firma con el del
   destino si viene, o con el suyo si no.
3. Lo que viaja es un firmante, nunca secretos sueltos. Así el destino no queda atado a un
   esquema: puede ser `standard_signer(secrets=[actual, anterior])`, uno con clave privada o uno
   combinado, con las mismas reglas de la sección 7 de la especificación.
4. Un firmante del destino que no puede firmar es el mismo error de quien integra que hoy: el
   intento no se hace ni se registra, y en el despacho la entrada no se cierra y el error sale en
   el resultado de la tanda.

## Consecuencias

- Es un agregado: quien no usa `signer` no ve ningún cambio, y la especificación no cambia de
  versión.
- Rotar el secreto de un cliente es cambiar lo que devuelve el directorio. Con el secreto nuevo y
  el anterior, cada mensaje sale con las dos firmas, en ese orden.
- El directorio se consulta en cada entrega, así que armar el firmante ahí cuesta una vez por
  intento. Si la consulta es cara, la caché es de quien integra.
- El firmante pasa por la memoria del emisor junto con el destino; no queda en la bandeja ni en
  el registro, que siguen guardando sólo el identificador.
- La salida de la decisión 0009, un objeto que elige el emisor según el destino, sigue
  funcionando, pero deja de ser lo recomendado.
