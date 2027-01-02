# Decisiones de arquitectura

Cada decisión de diseño que condiciona al resto queda escrita acá, en un archivo numerado. Una
decisión no se edita para cambiarla: se agrega otra que la reemplaza y se actualiza el estado de la
anterior.

| N.º | Decisión | Estado |
|---|---|---|
| [0001](0001-arquitectura-en-capas.md) | Arquitectura en capas con dependencias hacia adentro | Aceptada |
| [0002](0002-formato-de-salida-estandar.md) | Formato de salida estándar, con la librería de referencia detrás de un puerto | Aceptada |
| [0003](0003-forma-de-la-url-de-destino.md) | La forma de la URL de destino se comprueba con una gramática propia | Aceptada |
| [0004](0004-variantes-sincronica-y-asincronica.md) | En Python, cada pieza con entrada/salida tiene variante sincrónica y asincrónica | Aceptada |
| [0005](0005-redes-permitidas.md) | Redes permitidas explícitas, sin habilitar nunca los metadatos de la nube | Aceptada |
| [0006](0006-dns-sobre-https.md) | DNS sobre HTTPS para entornos sin DNS del sistema | Aceptada |
| [0007](0007-firma-asimetrica.md) | Firma asimétrica: un esquema aparte y una dependencia opcional | Aceptada |
| [0008](0008-almacen-clave-valor.md) | Un almacén sobre cualquier clave-valor, con la garantía a la vista | Aceptada |
| [0009](0009-bandeja-de-salida.md) | Una bandeja de salida y el despacho de una tanda, sin planificador | Aceptada |
| [0010](0010-firma-asimetrica-al-emitir.md) | Firmar con clave privada: el destino entra al mensaje y la clave no sale del emisor | Aceptada |
| [0011](0011-primer-cambio-a-una-tabla-compartida.md) | Primer cambio a una tabla compartida: una columna nula y un registro que la tolera | Aceptada |
| [0012](0012-bandeja-sobre-sqlite.md) | Una bandeja sobre SQLite, sin bloqueo de filas | Aceptada |
| [0013](0013-firmante-por-destino.md) | Un firmante por destino, que llega desde el directorio | Aceptada |
| [0014](0014-user-agent-configurable.md) | El `user-agent` se puede reemplazar, con una opción propia | Aceptada |
| [0015](0015-paquete-de-go.md) | Un paquete de Go que empieza por emitir | Aceptada |
| [0016](0016-ipv6-que-llevan-una-ipv4.md) | Las IPv6 que llevan una IPv4 adentro se bloquean enteras | Aceptada |
