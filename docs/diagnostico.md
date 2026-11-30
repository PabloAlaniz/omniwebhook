# Diagnóstico

Qué mirar cuando un webhook no se procesa o no llega. El resultado de la recepción y el estado de
la entrega ya dicen qué pasó; esta página dice por qué suele pasar.

La respuesta HTTP no distingue los rechazos a propósito: todos los problemas de origen responden 401, para
no darle pistas a quien prueba firmas. El motivo está en `reception.outcome`. Registralo con un
[observador](recibir/validar-y-medir.md).

## Al recibir

| Resultado | Causa habitual | Qué revisar |
|---|---|---|
| `unconfigured` | La variable de entorno del secreto está vacía o no existe | La configuración del despliegue. En Standard Webhooks, que el secreto sea base64 |
| `missing` | Falta una cabecera que el esquema exige | Que el esquema sea el del emisor. Que el proxy o el balanceador no quite cabeceras |
| `ambiguous` | Una cabecera llegó repetida, o el pedido coincide con más de un emisor de la ruta | Qué hay delante del servicio que duplique cabeceras |
| `malformed` | La cabecera de firma no tiene la forma del esquema | Que el esquema sea el del emisor |
| `invalid` | El secreto no es el de ese endpoint, o el cuerpo cambió antes de verificar | Las dos causas de abajo |
| `stale` | El reloj del servidor está corrido, o el pedido es viejo | La hora del servidor. La tolerancia es de 300 segundos por defecto |
| `too_large` | El cuerpo supera el máximo | El límite del receptor y el de tu servidor |
| `unprocessable` | La firma es válida y tu validador rechazó el payload | El motivo que devuelve el validador |
| `in_progress` | Llegó un reintento mientras el primero seguía procesando | Cuánto tarda tu función contra el plazo de la reserva, 300 segundos por defecto |
| `failed` | Tu función lanzó | `reception.error` |

`duplicate` no es un problema: el emisor reintentó un evento que ya estaba procesado.

### `invalid` con el secreto correcto

Casi siempre el cuerpo que se verificó no es el que llegó. Un framework que interpreta el JSON y lo
vuelve a escribir cambia los bytes, y la firma deja de coincidir. Hay que pasarle al paquete el
cuerpo crudo: ver [el cuerpo crudo y tu framework](recibir/frameworks.md).

### `invalid` con el cuerpo crudo

Entonces es el secreto. Los emisores dan un secreto por endpoint y por ambiente: el de pruebas no
verifica los eventos de producción, y el de otro endpoint tampoco. Durante una rotación van los dos
en la lista.

### Reproducirlo sin el emisor

Guardá un pedido que falló, con sus cabeceras y su cuerpo, en el formato que escribe
`omniwebhook sign`, y verificalo desde la terminal:

```bash
omniwebhook verify --scheme stripe --secret-env FIRMA --request pedido.json
```

Dice el resultado y termina con 0 sólo si es `ok`. Los demás comandos están en
[la línea de comandos](cli.md).

## Al emitir

| Estado | Causa habitual | Qué revisar |
|---|---|---|
| `blocked` | La URL no es `https`, o resuelve a una dirección privada o local | `problem` dice cuál de las reglas falló. Ver la [política de URLs](emitir/seguridad-de-destinos.md) |
| `rejected` | El destino respondió un 4xx que no se reintenta, o una redirección | La URL registrada y lo que espera el destino |
| `gone` | El destino respondió 410 | Deshabilitar el destino |
| `pending` que no avanza | Nadie agendó el intento siguiente | Tu cola, o el despachador de la [bandeja de salida](emitir/bandeja-de-salida.md) |
| `exhausted` | Se acabaron los intentos | El [registro de entregas](emitir/registro-de-entregas.md), para ver qué respondió cada uno |

### El receptor dice que la firma no es válida

Las mismas dos causas, del otro lado: verifica un cuerpo que ya interpretó, o usa otro secreto. Lo
que conviene decirle está en [la firma](emitir/firma.md).

### Entregar a `localhost` mientras desarrollás

El destino queda `blocked`, porque es una dirección local. Hay que permitir esa red de forma
expresa: ver [entregar a una red propia](emitir/seguridad-de-destinos.md).
