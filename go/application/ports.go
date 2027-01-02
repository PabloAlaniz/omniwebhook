// Package application tiene los casos de uso de omniwebhook y los puertos
// que necesitan. Depende sólo del dominio.
package application

import (
	"context"
	"net/netip"

	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

// MessageSigner firma cada intento (sección 7).
type MessageSigner interface {
	// Sign devuelve las cabeceras de la firma, o el problema que impide firmar.
	Sign(message domain.OutgoingMessage) domain.Signing
}

// Resolver resuelve el nombre de un destino, para validar las direcciones a
// las que apunta.
type Resolver interface {
	// Resolve devuelve las direcciones IP del nombre. Un nombre que no existe
	// da una lista vacía; un error es una resolución que falló, y el intento
	// cuenta como un error de red.
	Resolve(ctx context.Context, host string) ([]string, error)
}

// TransportRequest es el POST de un intento.
type TransportRequest struct {
	// URL es la URL de destino, ya validada.
	URL string
	// Address es la dirección validada a la que hay que conectarse, en vez
	// de resolver el nombre otra vez.
	Address netip.Addr
	// Headers son las cabeceras, con los nombres en minúsculas.
	Headers map[string]string
	// Body es el cuerpo, byte a byte como se firmó.
	Body []byte
	// TimeoutSeconds es el tiempo de espera del intento completo, en
	// segundos. Puede tener decimales, como 2.5.
	TimeoutSeconds float64
}

// TransportResponse es lo que devuelve el transporte: el estado HTTP y el
// valor de retry-after, o por qué no hubo respuesta.
type TransportResponse struct {
	// Status es el estado HTTP. Sólo cuenta si Failure está vacío.
	Status int
	// RetryAfter es el valor de la cabecera de ese nombre, vacío si no vino.
	RetryAfter string
	// Failure es FailureNetwork o FailureTimeout si no hubo respuesta.
	Failure domain.Failure
}

// Transport hace el POST de un intento. No sigue redirecciones ni lee el
// cuerpo de la respuesta.
type Transport interface {
	// Post envía el POST. Si devuelve un error, el intento cuenta como un
	// error de red.
	Post(ctx context.Context, request TransportRequest) (TransportResponse, error)
}

// AttemptRecord es lo que queda registrado de cada intento (sección 8.4).
// Nunca incluye la URL de destino.
type AttemptRecord struct {
	// MessageID es el identificador del mensaje: el mismo en todos sus intentos.
	MessageID string
	// EndpointID es el identificador del destino.
	EndpointID string
	// Attempt es el número de intento. El primero es el 1.
	Attempt int
	// At es cuándo empezó el intento, en segundos.
	At int64
	// Class es la clase del intento (sección 8.2).
	Class domain.Class
	// State es el estado en que quedó la entrega después de este intento.
	State domain.State
	// Status es el estado HTTP, o cero si no hubo respuesta.
	Status int
	// Problem es por qué la política de URLs rechazó el intento; vacío si no
	// lo rechazó.
	Problem domain.Verdict
	// DurationMs es cuánto tardó el intento, en milisegundos.
	DurationMs int64
	// NextAt es cuándo corresponde el próximo intento, en segundos. Sólo
	// cuenta si State es StatePending.
	NextAt int64
	// Failure es FailureTimeout o FailureNetwork si no hubo respuesta. Vacío
	// si la hubo, y también si la política de URLs rechazó el intento.
	Failure domain.Failure
}

// Ledger es el registro de entregas.
type Ledger interface {
	// Record guarda un intento que ya terminó.
	Record(ctx context.Context, attempt AttemptRecord) error
}

// Clock da la hora, en segundos desde la época Unix.
type Clock interface {
	Now() int64
}

// Timer mide cuánto tardó un intento.
type Timer interface {
	// NowMs es un instante en milisegundos. Sólo importa la diferencia entre dos.
	NowMs() int64
}

// RandomSource es de dónde sale la variación de los reintentos.
type RandomSource interface {
	// Next devuelve un número en [0, 1).
	Next() float64
}
