# Guía para recibir

Recibir un webhook son cuatro pasos, y el paquete los hace en este orden:

1. **Verificar** el pedido con el esquema de firma del emisor.
2. **Reservar** el evento en el almacén, para que nadie más lo procese.
3. **Procesar**: ejecutar tu función.
4. **Completar** la reserva si salió bien, o **liberarla** si falló.

Tu función sólo corre si el paso 1 dio `ok` y el paso 2 consiguió la reserva.

## En esta guía

| | |
|---|---|
| [El cuerpo crudo y tu framework](recibir/frameworks.md) | Cómo pasarle al paquete el pedido sin tocar, en Fetch, `node:http`, Express, Starlette, Django y WSGI |
| [Esquemas de firma](recibir/esquemas.md) | Los emisores incluidos, la clave pública, varios emisores en una URL y los que no firman |
| [Datos por emisor](recibir/proveedores.md) | Las cabeceras, el secreto y la firma de cada emisor |
| [Almacenes de reservas](recibir/almacenes.md) | PostgreSQL, Redis, clave-valor, SQLite y Firestore; plazos y tamaño del cuerpo |
| [Qué responder](recibir/resultados.md) | Cada resultado, su estado HTTP y qué hace el emisor con él |
| [Validar el payload y medir](recibir/validar-y-medir.md) | Un validador después de la firma y un observador por recepción |
| [Probar tu integración](probar.md) | Pedidos firmados válidos e inválidos para tus tests |
| [Depurar desde la terminal](cli.md) | El comando `omniwebhook`: firmar, verificar y mandar |
| [Sincrónico o asincrónico, en Python](python-sync-async.md) | Qué variante hay de cada pieza |
