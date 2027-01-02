package transport_test

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"

	"github.com/PabloAlaniz/omniwebhook/go/adapters/transport"
	"github.com/PabloAlaniz/omniwebhook/go/application"
	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

var loopback = netip.MustParseAddr("127.0.0.1")

// named arma una URL con un nombre que no resuelve y el puerto del servidor:
// sólo llega si el transporte se conecta a la dirección validada.
func named(t *testing.T, server *httptest.Server, scheme, name string) string {
	t.Helper()
	_, port, err := net.SplitHostPort(server.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	return scheme + "://" + name + ":" + port + "/entrada"
}

func post(t *testing.T, sender *transport.NetHTTP, url string, timeout float64) application.TransportResponse {
	t.Helper()
	response, err := sender.Post(context.Background(), application.TransportRequest{
		URL:            url,
		Address:        loopback,
		Headers:        map[string]string{"content-type": "application/json", "webhook-id": "msg_1"},
		Body:           []byte(`{"n":1}`),
		TimeoutSeconds: timeout,
	})
	if err != nil {
		t.Fatal(err)
	}
	return response
}

func TestPostsToTheValidatedAddress(t *testing.T) {
	var got *http.Request
	var body string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		got, body = r, string(raw)
		w.Header().Set("Retry-After", "120")
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer server.Close()

	response := post(t, transport.New(), named(t, server, "http", "hooks.ejemplo.test"), 5)

	if response != (application.TransportResponse{Status: 429, RetryAfter: "120"}) {
		t.Fatalf("la respuesta es %+v", response)
	}
	if got.Method != http.MethodPost || got.URL.Path != "/entrada" || body != `{"n":1}` {
		t.Fatalf("llegó %s %s con %q", got.Method, got.URL.Path, body)
	}
	if got.Header.Get("webhook-id") != "msg_1" || got.Header.Get("content-type") != "application/json" {
		t.Fatalf("las cabeceras que llegaron son %v", got.Header)
	}
	if !strings.HasPrefix(got.Host, "hooks.ejemplo.test:") {
		t.Fatalf("el host que llegó es %q", got.Host)
	}
}

func TestDoesNotFollowRedirects(t *testing.T) {
	followed := false
	elsewhere := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { followed = true }))
	defer elsewhere.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, elsewhere.URL, http.StatusTemporaryRedirect)
	}))
	defer server.Close()

	response := post(t, transport.New(), named(t, server, "http", "hooks.ejemplo.test"), 5)

	if response.Status != http.StatusTemporaryRedirect || followed {
		t.Fatalf("la respuesta es %+v; siguió la redirección: %v", response, followed)
	}
}

func TestTheTimeoutIsForTheWholeAttempt(t *testing.T) {
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-release }))
	defer server.Close()
	defer close(release)

	started := time.Now()
	response := post(t, transport.New(), named(t, server, "http", "hooks.ejemplo.test"), 0.2)

	if response.Failure != domain.FailureTimeout {
		t.Fatalf("la respuesta es %+v", response)
	}
	if elapsed := time.Since(started); elapsed > 3*time.Second {
		t.Fatalf("tardó %s", elapsed)
	}
}

func TestDoesNotReadTheBody(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		chunk := strings.Repeat("x", 64*1024)
		// Un cuerpo que no termina hasta que se corta la conexión.
		for r.Context().Err() == nil {
			if _, err := io.WriteString(w, chunk); err != nil {
				return
			}
			w.(http.Flusher).Flush()
		}
	}))
	defer server.Close()

	started := time.Now()
	response := post(t, transport.New(), named(t, server, "http", "hooks.ejemplo.test"), 5)

	if response.Status != http.StatusOK {
		t.Fatalf("la respuesta es %+v", response)
	}
	if elapsed := time.Since(started); elapsed > 3*time.Second {
		t.Fatalf("tardó %s: se quedó leyendo el cuerpo", elapsed)
	}
}

func TestAConnectionThatFailsIsANetworkFailure(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	url := named(t, server, "http", "hooks.ejemplo.test")
	server.Close()

	if response := post(t, transport.New(), url, 5); response.Failure != domain.FailureNetwork {
		t.Fatalf("la respuesta es %+v", response)
	}
}

func TestTheCertificateIsCheckedAgainstTheNameInTheURL(t *testing.T) {
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	// Los saludos que fallan son parte de la prueba: no hace falta verlos.
	server.Config.ErrorLog = log.New(io.Discard, "", 0)
	server.StartTLS()
	defer server.Close()
	roots := x509.NewCertPool()
	roots.AddCert(server.Certificate())
	sender := transport.NewWithTLS(&tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12})

	// El certificado de prueba vale para example.com.
	if response := post(t, sender, named(t, server, "https", "example.com"), 5); response.Status != http.StatusNoContent {
		t.Fatalf("con el nombre del certificado la respuesta es %+v", response)
	}
	if response := post(t, sender, named(t, server, "https", "otro.ejemplo.test"), 5); response.Failure != domain.FailureNetwork {
		t.Fatalf("con otro nombre la respuesta es %+v", response)
	}
	// Sin confiar en la autoridad de prueba, tampoco.
	if response := post(t, transport.New(), named(t, server, "https", "example.com"), 5); response.Failure != domain.FailureNetwork {
		t.Fatalf("sin la autoridad la respuesta es %+v", response)
	}
}

func TestWithoutAValidatedAddressNothingIsSent(t *testing.T) {
	reached := false
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { reached = true }))
	defer server.Close()

	response, err := transport.New().Post(context.Background(), application.TransportRequest{URL: server.URL, TimeoutSeconds: 5})

	if err != nil || response.Failure != domain.FailureNetwork || reached {
		t.Fatalf("la respuesta es %+v, %v; llegó: %v", response, err, reached)
	}
}

// requestLines atiende en crudo y devuelve la primera línea de cada pedido:
// un servidor HTTP rechazaría por su cuenta una ruta con un escape incompleto.
func requestLines(t *testing.T) (port string, lines <-chan string) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	seen := make(chan string, 1)
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			line, _ := bufio.NewReader(conn).ReadString('\n')
			seen <- strings.TrimSpace(line)
			_, _ = io.WriteString(conn, "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n")
			_ = conn.Close()
		}
	}()
	_, port, _ = net.SplitHostPort(listener.Addr().String())
	return port, seen
}

func TestSendsThePathAsItIsWritten(t *testing.T) {
	cases := []struct{ rest, want string }{
		{"/entrada?canal=1#parte", "/entrada?canal=1"},
		// Un escape incompleto: url.Parse lo rechaza y la política lo acepta.
		{"/%", "/%"},
		{"/a/%zz?b=%#%", "/a/%zz?b=%"},
		{"?canal=%zz", "/?canal=%zz"},
		{"", "/"},
	}
	for _, c := range cases {
		t.Run(c.rest, func(t *testing.T) {
			port, lines := requestLines(t)

			response := post(t, transport.New(), "http://hooks.ejemplo.test:"+port+c.rest, 5)

			if got, want := <-lines, "POST "+c.want+" HTTP/1.1"; response.Status != http.StatusNoContent || got != want {
				t.Fatalf("la respuesta es %+v y llegó %q, se esperaba %q", response, got, want)
			}
		})
	}
}
