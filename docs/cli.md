# Depurar desde la terminal

Los dos paquetes instalan el mismo comando, `omniwebhook`, para probar una integración sin escribir
código. Con npm se corre con `npx omniwebhook`; con Python, `omniwebhook` o `python -m omniwebhook`.

```bash
export FIRMA='el secreto del emisor'

# Mandar un evento firmado a tu servidor local
omniwebhook send --scheme stripe --secret-env FIRMA --body evento.json \
  --url http://localhost:3000/webhooks

# Ver el pedido que mandaría el emisor, y guardarlo
omniwebhook sign --scheme stripe --secret-env FIRMA --body evento.json > pedido.json

# Verificar un pedido guardado: dice el resultado y termina con 0 sólo si es ok
omniwebhook verify --scheme stripe --secret-env FIRMA --request pedido.json
```

El secreto se lee de una variable de entorno y nunca va como argumento, para que no quede en el
historial de la terminal. `--timestamp` firma con otra hora, para provocar un `stale`; `--body -` y
`--request -` leen de la entrada estándar. Sirve para los esquemas de firma, los mismos que
cubren las ayudas para probar; los de token no están. Los de
clave pública se firman con la clave privada en la variable de entorno y se verifican con la
pública; `standard-v2a` pide además `--endpoint-id`. `omniwebhook keygen` genera un par nuevo.

Es una herramienta de desarrollo: `send` manda a la URL que le digas, sin la política de URLs de
destino que aplica la emisión.
