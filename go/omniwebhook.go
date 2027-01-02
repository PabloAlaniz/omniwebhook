// Package omniwebhook emite webhooks firmados con las reglas de la
// especificación de omniwebhook, las mismas que los paquetes de TypeScript y
// Python.
//
// Este paquete arma el envío con lo que trae la biblioteca estándar. Las
// reglas solas, sin red, están en el paquete domain; los firmantes, en
// adapters/signers.
package omniwebhook

import (
	"github.com/PabloAlaniz/omniwebhook/go/adapters/dns"
	"github.com/PabloAlaniz/omniwebhook/go/adapters/ids"
	"github.com/PabloAlaniz/omniwebhook/go/adapters/system"
	"github.com/PabloAlaniz/omniwebhook/go/adapters/transport"
	"github.com/PabloAlaniz/omniwebhook/go/application"
)

// Los tipos del envío, para no importar el paquete application.
type (
	// SenderOptions son las opciones de NewSender.
	SenderOptions = application.SendOptions
	// Sender hace los intentos de entrega.
	Sender = application.SendWebhook
	// Endpoint es un destino: a dónde se entrega.
	Endpoint = application.Endpoint
	// Delivery es un intento a hacer.
	Delivery = application.Delivery
	// AttemptRecord es lo que queda registrado de cada intento.
	AttemptRecord = application.AttemptRecord
)

// NewSender arma el envío. Son obligatorios Signer y Ledger. Lo que no se
// indique toma el del sistema: el transporte sobre net/http, que se conecta a
// la dirección validada; el resolvedor del sistema operativo; el reloj y el
// azar.
//
// Devuelve un ConfigurationError si falta un puerto obligatorio o si una
// opción no es válida.
func NewSender(options SenderOptions) (*Sender, error) {
	if options.Transport == nil {
		options.Transport = transport.New()
	}
	if options.Resolver == nil {
		options.Resolver = dns.System()
	}
	if options.Clock == nil {
		options.Clock = system.Clock{}
	}
	if options.Timer == nil {
		options.Timer = system.NewTimer()
	}
	if options.Random == nil {
		options.Random = system.Random{}
	}
	return application.NewSendWebhook(options)
}

// RandomMessageID es un identificador de mensaje nuevo: aleatorio, sin
// puntos y con prefijo msg_. Se genera una vez por mensaje y se usa el mismo
// en todos sus intentos.
func RandomMessageID() string { return ids.RandomMessageID() }
