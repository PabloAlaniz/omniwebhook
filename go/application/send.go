package application

import (
	"context"
	"fmt"
	"math"
	"strings"

	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

const (
	// DefaultTimeoutSeconds es el tiempo de espera de un intento, en
	// segundos, si no se indica otro.
	DefaultTimeoutSeconds = 20
	// DefaultContentType es el tipo de contenido del envío si no se indica otro.
	DefaultContentType = "application/json"
)

// Endpoint es un destino: a dónde se entrega.
type Endpoint struct {
	// ID es cómo llama al destino quien integra. Es lo que queda en el
	// registro, en lugar de la URL.
	ID string
	// URL es a dónde se envía. Tiene que pasar la política de URLs de
	// destino (sección 8.1).
	URL string
	// Signer es el firmante de este destino. Si viene, el mensaje se firma
	// con él y no con el del emisor (sección 7).
	Signer MessageSigner
}

// Delivery es un intento a hacer: un mensaje, su destino y el número de intento.
type Delivery struct {
	// Endpoint es el destino.
	Endpoint Endpoint
	// MessageID es el mismo en todos los intentos de un mensaje.
	MessageID string
	// Payload es el cuerpo, byte a byte como se va a firmar y enviar.
	Payload []byte
	// Attempt es el número de este intento. El primero es el 1.
	Attempt int
}

// SendOptions es lo que necesita SendWebhook: los puertos y las opciones del
// envío. Los puertos son obligatorios; en las opciones, el valor cero es el
// valor por defecto.
type SendOptions struct {
	// Signer firma cada intento.
	Signer MessageSigner
	// Transport hace el POST.
	Transport Transport
	// Resolver resuelve el nombre del destino.
	Resolver Resolver
	// Ledger es dónde se registra cada intento.
	Ledger Ledger
	// Clock da la hora: es la marca de tiempo de la firma y el At del registro.
	Clock Clock
	// Timer mide cuánto tardó el intento.
	Timer Timer
	// Random es de dónde sale la variación de los reintentos.
	Random RandomSource

	// RetryPolicy es la política de reintentos. Con nil, la de la sección
	// 8.3: diez intentos.
	RetryPolicy *domain.RetryPolicy
	// AllowHTTP permite destinos http. Por defecto sólo se entrega a https.
	AllowHTTP bool
	// AllowedNetworks son redes, como 192.168.0.0/16, a las que se permite
	// entregar aunque estén en un rango bloqueado. Los servicios de
	// metadatos de las nubes no se permiten nunca.
	AllowedNetworks []string
	// TimeoutSeconds es el tiempo de espera del intento completo, en
	// segundos. Acepta decimales. Con cero, 20.
	TimeoutSeconds float64
	// ContentType es el valor de la cabecera content-type. Vacío,
	// application/json.
	ContentType string
	// MaxPayloadBytes es el tamaño máximo del payload. Uno más grande no se
	// envía. Con cero, 262 144 (256 KiB).
	MaxPayloadBytes int
	// Headers son cabeceras extra. No reemplazan las de la firma, la del
	// tipo de contenido ni user-agent.
	Headers map[string]string
	// UserAgent es el valor de la cabecera user-agent: caracteres ASCII
	// visibles y espacios, sin espacios en los bordes. Vacío, el que
	// identifica al paquete y su versión.
	UserAgent string
}

// SendWebhook hace un intento de entrega (sección 8): firma, valida el
// destino, envía, clasifica y dice cuándo corresponde el próximo intento. No
// programa el reintento: eso lo hace quien integra, llamando de nuevo con
// Attempt + 1 cuando llegue NextAt.
type SendWebhook struct {
	options         SendOptions
	retry           domain.RetryPolicy
	allowed         domain.AllowedNetworks
	timeoutSeconds  float64
	maxPayloadBytes int
	headers         map[string]string
}

// NewSendWebhook arma el caso de uso. Devuelve un ConfigurationError si
// falta un puerto o si una opción no es válida.
func NewSendWebhook(options SendOptions) (*SendWebhook, error) {
	if options.Signer == nil || options.Transport == nil || options.Resolver == nil || options.Ledger == nil ||
		options.Clock == nil || options.Timer == nil || options.Random == nil {
		return nil, domain.Misconfigured("faltan puertos: Signer, Transport, Resolver, Ledger, Clock, Timer y Random son obligatorios")
	}
	send := &SendWebhook{
		options:         options,
		retry:           domain.DefaultRetryPolicy(),
		timeoutSeconds:  DefaultTimeoutSeconds,
		maxPayloadBytes: domain.DefaultMaxPayloadBytes,
		headers:         map[string]string{},
	}
	if options.RetryPolicy != nil {
		send.retry = *options.RetryPolicy
	}
	if err := send.retry.Check(); err != nil {
		return nil, err
	}
	var err error
	if send.allowed, err = domain.ParseAllowedNetworks(options.AllowedNetworks); err != nil {
		return nil, err
	}
	if options.TimeoutSeconds != 0 {
		if !(options.TimeoutSeconds > 0) || math.IsInf(options.TimeoutSeconds, 1) {
			return nil, domain.Misconfigured("TimeoutSeconds tiene que ser un número finito mayor que cero")
		}
		send.timeoutSeconds = options.TimeoutSeconds
	}
	if options.MaxPayloadBytes != 0 {
		if options.MaxPayloadBytes < 0 {
			return nil, domain.Misconfigured("MaxPayloadBytes tiene que ser un entero mayor que cero")
		}
		send.maxPayloadBytes = options.MaxPayloadBytes
	}
	userAgent := domain.UserAgent
	if options.UserAgent != "" {
		userAgent = options.UserAgent
	}
	if !isHeaderValue(userAgent) {
		return nil, domain.Misconfigured(
			"UserAgent tiene que ser un texto de caracteres ASCII visibles y espacios, sin espacios en los bordes")
	}
	// Los nombres van en minúsculas para que una cabecera extra no conviva
	// con la firma, el tipo de contenido ni user-agent.
	for name, value := range options.Headers {
		send.headers[strings.ToLower(name)] = value
	}
	send.headers["content-type"] = DefaultContentType
	if options.ContentType != "" {
		send.headers["content-type"] = options.ContentType
	}
	send.headers["user-agent"] = userAgent
	return send, nil
}

// isHeaderValue dice si el texto sirve como valor de cabecera: no vacío, de
// caracteres ASCII visibles y espacios, sin espacios en los bordes.
func isHeaderValue(text string) bool {
	if text == "" || text[0] == ' ' || text[len(text)-1] == ' ' {
		return false
	}
	for i := 0; i < len(text); i++ {
		if text[i] < 0x20 || text[i] > 0x7e {
			return false
		}
	}
	return true
}

type attempted struct {
	outcome    domain.Outcome
	retryAfter string
	problem    domain.Verdict
}

func blocked(problem domain.Verdict) attempted {
	return attempted{outcome: domain.Outcome{Failure: domain.FailureBlocked}, problem: problem}
}

var networkFailure = attempted{outcome: domain.Outcome{Failure: domain.FailureNetwork}}

// Execute hace un intento y devuelve lo que quedó en el registro. Un destino
// que falla, o que la política de URLs rechaza, no es un error: queda dicho
// en State.
//
// Devuelve un ConfigurationError si Attempt no es mayor que cero, si el
// payload supera el máximo o si el mensaje no se puede firmar. En esos casos
// no se envía ni se registra nada. Tampoco se registra nada si el contexto
// se cancela antes de terminar: devuelve su error. Si el registro falla,
// devuelve el intento junto con ese error.
func (s *SendWebhook) Execute(ctx context.Context, delivery Delivery) (AttemptRecord, error) {
	if delivery.Attempt <= 0 {
		return AttemptRecord{}, domain.Misconfigured("Attempt tiene que ser un entero mayor que cero")
	}
	if len(delivery.Payload) > s.maxPayloadBytes {
		return AttemptRecord{}, domain.Misconfigured("el payload supera el máximo de %d bytes: no se envía", s.maxPayloadBytes)
	}

	at := s.options.Clock.Now()
	started := s.options.Timer.NowMs()
	result, err := s.attempt(ctx, delivery, at)
	if err != nil {
		return AttemptRecord{}, err
	}
	if err := ctx.Err(); err != nil {
		// Lo cortó quien llama, no el destino: no es un intento que contar.
		return AttemptRecord{}, err
	}
	duration := s.options.Timer.NowMs() - started

	record := AttemptRecord{
		MessageID:  delivery.MessageID,
		EndpointID: delivery.Endpoint.ID,
		Attempt:    delivery.Attempt,
		At:         at,
		Class:      domain.Classify(result.outcome),
		Problem:    result.problem,
		DurationMs: duration,
	}
	if result.outcome.Failure == "" {
		record.Status = result.outcome.Status
	} else if result.outcome.Failure != domain.FailureBlocked {
		// Un intento bloqueado no lleva motivo del fallo: ya lo dicen su
		// clase y Problem.
		record.Failure = result.outcome.Failure
	}
	hasNext := false
	if record.Class == domain.Retryable {
		next := s.retry.Next(delivery.Attempt, s.options.Clock.Now(), s.options.Random.Next(), result.retryAfter)
		if hasNext = !next.Exhausted; hasNext {
			record.NextAt = next.NextAt
		}
	}
	record.State = domain.StateAfter(record.Class, hasNext)

	if err := s.options.Ledger.Record(ctx, record); err != nil {
		return record, fmt.Errorf("no se pudo registrar el intento: %w", err)
	}
	return record, nil
}

// CheckDestination revisa un destino con la política de URLs completa
// (sección 8.1), sin enviar nada. Usa lo mismo que cada intento: este
// Resolver, AllowHTTP y AllowedNetworks. Una IP literal no se resuelve.
//
// Sirve para rechazar una URL cuando se registra. No reemplaza la revisión
// de cada intento: el nombre puede resolver a otra dirección más adelante.
//
// Si el Resolver falla devuelve su error: un fallo de resolución no es un
// veredicto.
func (s *SendWebhook) CheckDestination(ctx context.Context, url string) (domain.Verdict, error) {
	destination, verdict := domain.InspectDestination(url, s.options.AllowHTTP)
	if verdict != domain.Allowed {
		return verdict, nil
	}
	addresses := []string{destination.Literal.String()}
	if !destination.Literal.IsValid() {
		var err error
		if addresses, err = s.options.Resolver.Resolve(ctx, destination.Host); err != nil {
			return "", fmt.Errorf("no se pudo resolver el nombre del destino: %w", err)
		}
	}
	_, verdict = domain.SelectAddress(addresses, s.allowed)
	return verdict, nil
}

func (s *SendWebhook) attempt(ctx context.Context, delivery Delivery, at int64) (attempted, error) {
	// El firmante del destino, si trae uno, gana sobre el del emisor.
	signer := s.options.Signer
	if delivery.Endpoint.Signer != nil {
		signer = delivery.Endpoint.Signer
	}
	signing := signer.Sign(domain.OutgoingMessage{
		ID:         delivery.MessageID,
		Timestamp:  at,
		Payload:    delivery.Payload,
		EndpointID: delivery.Endpoint.ID,
	})
	if signing.Problem != "" {
		return attempted{}, domain.Misconfigured("no se puede firmar el mensaje: %s", signing.Problem)
	}

	destination, verdict := domain.InspectDestination(delivery.Endpoint.URL, s.options.AllowHTTP)
	if verdict != domain.Allowed {
		return blocked(verdict), nil
	}
	addresses := []string{destination.Literal.String()}
	if !destination.Literal.IsValid() {
		var err error
		if addresses, err = s.options.Resolver.Resolve(ctx, destination.Host); err != nil {
			return networkFailure, nil
		}
	}
	address, verdict := domain.SelectAddress(addresses, s.allowed)
	if verdict != domain.Allowed {
		return blocked(verdict), nil
	}

	headers := make(map[string]string, len(s.headers)+len(signing.Headers))
	for name, value := range s.headers {
		headers[name] = value
	}
	for name, value := range signing.Headers {
		headers[strings.ToLower(name)] = value
	}
	response, err := s.options.Transport.Post(ctx, TransportRequest{
		URL:            delivery.Endpoint.URL,
		Address:        address,
		Headers:        headers,
		Body:           delivery.Payload,
		TimeoutSeconds: s.timeoutSeconds,
	})
	switch {
	case err != nil:
		return networkFailure, nil
	case response.Failure != "":
		return attempted{outcome: domain.Outcome{Failure: response.Failure}}, nil
	}
	return attempted{outcome: domain.Outcome{Status: response.Status}, retryAfter: response.RetryAfter}, nil
}
