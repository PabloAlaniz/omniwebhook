# 0014. El `user-agent` se puede reemplazar, con una opción propia

- Estado: aceptada
- Fecha: 2026-12-18

## Contexto

El primer sprint de la [hoja de ruta](../mantenimiento/roadmap.md) agregó una cabecera
`user-agent` propia al emitir, `omniwebhook/<versión> (<lenguaje>)`, y la sumó a las que quien
integra no puede reemplazar. La idea era que quien recibe siempre pudiera reconocer el tráfico.

En la práctica, el que adopta el paquete casi nunca empieza de cero: ya emite webhooks con su
propio código, y sus receptores ya lo conocen. Hay receptores que dejan pasar sólo los pedidos con
un `user-agent` exacto, en el firewall, en un WAF o en su propio código. Con la cabecera fija,
migrar a la librería cambia ese valor y corta la entrega a esos receptores hasta que cada uno
actualice su regla. Eso no depende de quien emite, así que la migración queda trabada.

La firma es la prueba de origen; el `user-agent` nunca lo fue. Que se pueda cambiar no le quita
nada a la seguridad de quien recibe.

## Decisión

1. El `user-agent` se puede reemplazar con una opción propia, `user_agent` (`userAgent` en
   TypeScript), como el tipo de contenido. Por defecto sigue siendo el del paquete.
2. Las cabeceras extra (`headers`) siguen sin poder reemplazarlo. Así queda un solo lugar donde
   se decide, y una cabecera extra puesta sin pensar no lo cambia.
3. El valor se revisa al armar el emisor: un texto no vacío de caracteres ASCII visibles y
   espacios, sin espacios en los bordes. Un salto de línea podría agregar cabeceras al pedido, y
   un carácter fuera de ASCII se rechaza distinto en cada transporte; mejor un error de
   configuración que un intento que falla siempre.

## Consecuencias

- Reemplaza lo que dijo la hoja de ruta sobre el `user-agent`: deja de estar entre las cabeceras
  que no se pueden cambiar, aunque sigue sin cambiarse con `headers`.
- Es un agregado: quien no usa la opción manda lo mismo que antes, y la especificación no cambia
  de versión.
- Con un valor propio, quien recibe ya no puede saber por la cabecera que el emisor usa esta
  librería. Si importa, el valor propio puede incluirla, como `MiTienda/2.1 omniwebhook/0.4.0`.
