// Package transport hace el POST de un intento sobre net/http.
package transport

import (
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"github.com/PabloAlaniz/omniwebhook/go/application"
	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

type addressKey struct{}

// NetHTTP es un transporte sobre net/http.
type NetHTTP struct {
	client *http.Client
}

// New arma un transporte sobre net/http. Se conecta a la dirección validada
// y no vuelve a resolver el nombre; el certificado se comprueba contra el
// nombre de la URL. No sigue redirecciones, no usa el proxy del entorno, no
// lee el cuerpo de la respuesta y no reutiliza conexiones: cada intento va a
// la dirección que se validó para ese intento.
func New() *NetHTTP { return NewWithTLS(nil) }

// NewWithTLS es New con otra configuración de TLS: sirve para confiar en la
// autoridad certificante de una red propia. Con nil, la del sistema.
func NewWithTLS(config *tls.Config) *NetHTTP {
	dialer := &net.Dialer{}
	return &NetHTTP{client: &http.Client{
		Transport: &http.Transport{
			Proxy: nil,
			// El nombre no se resuelve acá: uno que cambia de respuesta
			// desharía la validación.
			DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
				_, port, err := net.SplitHostPort(address)
				validated, ok := ctx.Value(addressKey{}).(netip.Addr)
				if err != nil || !ok || !validated.IsValid() {
					return nil, errors.New("no hay una dirección validada a la que conectarse")
				}
				return dialer.DialContext(ctx, network, net.JoinHostPort(validated.String(), port))
			},
			TLSClientConfig:   config,
			DisableKeepAlives: true,
		},
		// Una redirección mandaría el mensaje, con su firma, a donde nadie
		// registró.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

// Post envía el POST y devuelve el estado de la respuesta, o FailureTimeout
// o FailureNetwork si no la hubo. El tiempo de espera es el plazo del
// intento completo, no el de cada operación de red.
func (t *NetHTTP) Post(ctx context.Context, request application.TransportRequest) (application.TransportResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Duration(request.TimeoutSeconds*float64(time.Second)))
	defer cancel()
	ctx = context.WithValue(ctx, addressKey{}, request.Address)

	outgoing, err := http.NewRequestWithContext(ctx, http.MethodPost, "", bytes.NewReader(request.Body))
	if err != nil {
		return application.TransportResponse{Failure: domain.FailureNetwork}, nil
	}
	outgoing.URL = target(request.URL)
	outgoing.Host = outgoing.URL.Host
	for name, value := range request.Headers {
		outgoing.Header.Set(name, value)
	}
	response, err := t.client.Do(outgoing)
	if err != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return application.TransportResponse{Failure: domain.FailureTimeout}, nil
		}
		return application.TransportResponse{Failure: domain.FailureNetwork}, nil
	}
	// El cuerpo no se lee: con el estado alcanza, y un destino no elige
	// cuánto mandar.
	_ = response.Body.Close()
	return application.TransportResponse{Status: response.StatusCode, RetryAfter: response.Header.Get("Retry-After")}, nil
}

// target lee una URL de destino que ya pasó la política. La gramática de la
// sección 8.1 deja que después del host venga cualquier cosa, y url.Parse
// rechaza una ruta con un escape incompleto, como «/%»: esa se envía tal
// como está escrita. El fragmento no viaja.
func target(raw string) *url.URL {
	raw, _, _ = strings.Cut(raw, "#")
	if parsed, err := url.Parse(raw); err == nil {
		return parsed
	}
	scheme, rest, _ := strings.Cut(raw, "://")
	authority, tail := rest, "/"
	if start := strings.IndexAny(rest, "/?"); start >= 0 {
		authority, tail = rest[:start], rest[start:]
	}
	if !strings.HasPrefix(tail, "/") {
		tail = "/" + tail
	}
	return &url.URL{Scheme: strings.ToLower(scheme), Host: authority, Opaque: tail}
}
