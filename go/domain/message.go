package domain

import "strings"

// OutgoingMessage es un mensaje a emitir (sección 7).
type OutgoingMessage struct {
	// ID identifica al mensaje, no al intento: es el mismo en todos los reintentos.
	ID string
	// Timestamp es la hora del intento, en segundos.
	Timestamp int64
	// Payload es el cuerpo, byte a byte como se va a enviar.
	Payload []byte
	// EndpointID es el identificador del destino. Lo necesita la firma
	// asimétrica (sección 7.1).
	EndpointID string
}

// DefaultMaxPayloadBytes es el tamaño máximo del payload de un mensaje, en
// bytes, si no se indica otro (sección 7).
const DefaultMaxPayloadBytes = 262144

// SigningProblem dice por qué no se pudo firmar un mensaje.
type SigningProblem string

// Los problemas al firmar, en el orden en que se buscan.
const (
	// InvalidID: el identificador está vacío o tiene un punto.
	InvalidID SigningProblem = "invalid_id"
	// InvalidTimestamp: la hora es anterior a la época Unix.
	InvalidTimestamp SigningProblem = "invalid_timestamp"
	// InvalidEndpoint: la firma asimétrica necesita el identificador del
	// destino, y falta o tiene un punto.
	InvalidEndpoint SigningProblem = "invalid_endpoint"
	// Unconfigured: no hay secretos o claves, o alguno no se puede usar.
	Unconfigured SigningProblem = "unconfigured"
)

// Signing es el resultado de firmar: las cabeceras que lleva el envío, o el
// problema que lo impide.
type Signing struct {
	// Problem está vacío si se firmó.
	Problem SigningProblem
	// Headers son las cabeceras de la firma, con los nombres en minúsculas.
	Headers map[string]string
}

// MessageProblem es lo que impide firmar un mensaje, mirando sólo el
// mensaje; vacío si nada lo impide.
func MessageProblem(message OutgoingMessage) SigningProblem {
	switch {
	case !IsIdentifier(message.ID):
		return InvalidID
	case message.Timestamp < 0:
		return InvalidTimestamp
	}
	return ""
}

// IsIdentifier dice si el texto sirve como identificador de un mensaje o de
// un destino: no está vacío ni contiene un punto.
func IsIdentifier(text string) bool {
	return text != "" && !strings.Contains(text, ".")
}
