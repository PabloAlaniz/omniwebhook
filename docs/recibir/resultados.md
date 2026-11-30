# Qué responder

`toResponse` y `to_response` arman la respuesta con el estado sugerido y sin cuerpo: la respuesta no
le dice a quien llama cuál de las comprobaciones falló. Si armás la respuesta a mano,
`httpStatusFor(outcome)` (`http_status_for(outcome)`) da el estado.

| Resultado | Estado | Qué pasó |
|---|---|---|
| `ok` | 200 | Se procesó |
| `duplicate` | 200 | Ya se había procesado |
| `in_progress` | 409 | Otro proceso lo está procesando |
| `missing`, `ambiguous`, `malformed`, `invalid`, `stale` | 401 | No se pudo comprobar el origen |
| `too_large` | 413 | El cuerpo supera el tamaño máximo |
| `unprocessable` | 422 | La firma es válida pero el payload no tiene la forma esperada |
| `unconfigured` | 500 | Falta un secreto utilizable |
| `failed` | 500 | Falló el procesamiento y la reserva quedó libre |

Seis casos que conviene entender:

- **`unprocessable` responde 422.** La firma era válida pero el payload no pasó tu validador.
  Reintentar no lo arregla; lo que conviene es registrar el motivo.
- **`too_large` responde 413.** No es un problema de origen sino de tamaño, y reintentar no lo
  arregla: la mayoría de los emisores deja de intentar ante un 4xx.
- **`duplicate` responde 200.** El evento ya se procesó; un error haría que el emisor siga
  reintentando.
- **`failed` responde 500 y libera la reserva.** El emisor reintenta y el reintento se procesa. El
  error de tu función viene adjunto en el resultado, para que lo registres.
- **`in_progress` responde 409.** Otro proceso tiene reservado el mismo evento y todavía no
  terminó. Conviene que el emisor reintente: si el primero terminó bien, el reintento da
  `duplicate`; si falló, se procesa.
- **`unconfigured` responde 500.** No hay secretos, o alguno de la lista no se puede usar con el
  esquema. No depende del pedido: lo dan todos hasta que corrijas la configuración.

```ts
const reception = await receive.execute(pedido, procesar);
if (reception.outcome === 'failed') logger.error(reception.error);
```
