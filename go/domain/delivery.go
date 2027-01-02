package domain

// Failure dice por qué un intento no llegó a tener respuesta.
type Failure string

// Los motivos por los que un intento no tiene respuesta.
const (
	// FailureNetwork es un error de red, incluida una resolución que falla.
	FailureNetwork Failure = "network"
	// FailureTimeout es un tiempo de espera agotado.
	FailureTimeout Failure = "timeout"
	// FailureBlocked es un intento que la política de URLs rechazó.
	FailureBlocked Failure = "blocked"
)

// Outcome es lo que pasó en un intento: hubo respuesta, o no la hubo y por qué.
type Outcome struct {
	// Status es el estado HTTP. Sólo cuenta si Failure está vacío.
	Status int
	// Failure dice por qué no hubo respuesta; vacío si la hubo.
	Failure Failure
}

// Class es la clase de un intento (sección 8.2).
type Class string

// Las clases de un intento.
const (
	Delivered Class = "delivered"
	Gone      Class = "gone"
	Retryable Class = "retryable"
	Rejected  Class = "rejected"
	Blocked   Class = "blocked"
)

// State es el estado de una entrega después de un intento (sección 8.4).
type State string

// Los estados de una entrega.
const (
	StatePending   State = "pending"
	StateDelivered State = "delivered"
	StateRejected  State = "rejected"
	StateBlocked   State = "blocked"
	StateGone      State = "gone"
	StateExhausted State = "exhausted"
)

// Classify clasifica un intento (sección 8.2). Un 2xx es Delivered y un 410,
// Gone. Son Retryable 408, 409, 425, 429, cualquier 5xx, un error de red y
// un tiempo de espera agotado. Un destino que la política de URLs rechazó es
// Blocked. Cualquier otra respuesta es Rejected.
func Classify(outcome Outcome) Class {
	switch status := outcome.Status; {
	case outcome.Failure == FailureBlocked:
		return Blocked
	case outcome.Failure != "":
		return Retryable
	case status >= 200 && status <= 299:
		return Delivered
	case status == 410:
		return Gone
	case status == 408, status == 409, status == 425, status == 429, status >= 500 && status <= 599:
		return Retryable
	}
	return Rejected
}

// StateAfter es el estado en que queda la entrega: una Retryable sigue
// pendiente sólo si hay un próximo intento.
func StateAfter(class Class, hasNextAttempt bool) State {
	switch {
	case class != Retryable:
		return State(class)
	case hasNextAttempt:
		return StatePending
	}
	return StateExhausted
}
