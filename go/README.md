# omniwebhook para Go

Emite webhooks firmados con las mismas reglas que los paquetes de TypeScript y Python: las de la
[especificación](../spec/SPEC.md), comprobadas con los mismos vectores de conformidad.

- **Firma** con [Standard Webhooks](https://www.standardwebhooks.com/): con secreto compartido,
  con clave privada Ed25519, o con las dos a la vez para migrar.
- **No entrega a direcciones internas.** Revisa la URL y todas las direcciones del nombre antes de
  cada intento, y se conecta a una de las que revisó.
- **Dice cuándo reintentar** y cuándo conviene deshabilitar un destino.
- **Sin dependencias**: sólo la biblioteca estándar. Go 1.25 o superior.

Este paquete **sólo emite**. Para recibir, con verificación e idempotencia, están los paquetes de
TypeScript y Python.

```bash
go get github.com/PabloAlaniz/omniwebhook/go
```

## Emitir

```go
package main

import (
	"context"
	"fmt"
	"os"

	omniwebhook "github.com/PabloAlaniz/omniwebhook/go"
	"github.com/PabloAlaniz/omniwebhook/go/adapters/ledger"
	"github.com/PabloAlaniz/omniwebhook/go/adapters/signers"
)

func main() {
	sender, err := omniwebhook.NewSender(omniwebhook.SenderOptions{
		Signer: signers.Standard([]string{os.Getenv("WEBHOOK_SIGNING_SECRET")}),
		Ledger: ledger.NewMemory(),
	})
	if err != nil {
		panic(err)
	}

	attempt, err := sender.Execute(context.Background(), omniwebhook.Delivery{
		Endpoint:  omniwebhook.Endpoint{ID: "ep_42", URL: "https://cliente.example/webhooks"},
		MessageID: omniwebhook.RandomMessageID(),
		Payload:   []byte(`{"type":"pedido.creado"}`),
		Attempt:   1,
	})
	if err != nil {
		panic(err)
	}
	fmt.Println(attempt.State, attempt.NextAt)
}
```

`attempt.State` es `delivered`, `pending` (con `attempt.NextAt`), `rejected`, `blocked`, `gone` o
`exhausted`. Cada llamada es un intento: el paquete dice cuándo corresponde el siguiente, pero no
lo programa. Un destino que falla no es un error; `err` queda para lo que es de quien integra,
como un mensaje que no se puede firmar.

`sender.CheckDestination(ctx, url)` revisa una URL con la misma política, sin enviar nada: sirve
para rechazarla cuando se la registra.

## Sólo las reglas

Quien ya tiene su propio envío puede usar las reglas sueltas, que no tocan la red ni el reloj:

```go
policy := domain.DefaultRetryPolicy()
class := domain.Classify(domain.Outcome{Status: 503})
next := policy.Next(1, now, random, retryAfter)

summary = summary.With(domain.Attempt{At: now, Class: class})
health := domain.DefaultHealthPolicy().Of(summary, now)
```

## Qué trae

| Paquete | Qué hay |
|---|---|
| `omniwebhook` (la raíz) | `NewSender`, con el transporte, el resolvedor, el reloj y el azar del sistema |
| `domain` | La política de URLs, la clasificación, los reintentos, la salud de un destino y los tipos de evento |
| `application` | El intento de entrega y los puertos: firmante, transporte, resolvedor, registro |
| `adapters/signers` | `Standard` (secreto compartido), `StandardV2a` (clave privada) y `Combined` |
| `adapters/transport` | El POST sobre `net/http`: sin redirecciones, sin proxy y sin leer el cuerpo |
| `adapters/dns` | El resolvedor del sistema operativo |
| `adapters/ledger` | Un registro de entregas en memoria |

El registro de entregas es un puerto de un solo método: para guardarlo en una base alcanza con
implementar `Record`.

## Lo que no trae

No recibe. Tampoco tiene registro de entregas sobre PostgreSQL o SQLite, bandeja de salida ni
despacho: eso está en los otros dos paquetes. El porqué está en la
[decisión 0015](../docs/adr/0015-paquete-de-go.md).

## Licencia

MIT.
