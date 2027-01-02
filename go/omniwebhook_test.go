package omniwebhook_test

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	omniwebhook "github.com/PabloAlaniz/omniwebhook/go"
	"github.com/PabloAlaniz/omniwebhook/go/adapters/ledger"
	"github.com/PabloAlaniz/omniwebhook/go/adapters/signers"
	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

// Un secreto sintético, armado acá para que no quede escrito en el repositorio.
var secret = []byte("omniwebhook-secreto-sintetico-go")

func secretText() string { return "whsec_" + base64.StdEncoding.EncodeToString(secret) }

func TestSendsASignedWebhookFromEndToEnd(t *testing.T) {
	var headers http.Header
	var body []byte
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		headers = r.Header
		body, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer server.Close()
	attempts := ledger.NewMemory()
	sender, err := omniwebhook.NewSender(omniwebhook.SenderOptions{
		Signer:          signers.Standard([]string{secretText()}),
		Ledger:          attempts,
		AllowHTTP:       true,
		AllowedNetworks: []string{"127.0.0.0/8"},
	})
	if err != nil {
		t.Fatal(err)
	}

	record, err := sender.Execute(context.Background(), omniwebhook.Delivery{
		Endpoint:  omniwebhook.Endpoint{ID: "ep_1", URL: server.URL + "/entrada"},
		MessageID: "msg_1",
		Payload:   []byte(`{"type":"pedido.creado"}`),
		Attempt:   1,
	})

	if err != nil || record.State != domain.StateDelivered || record.Status != http.StatusNoContent {
		t.Fatalf("Execute = %+v, %v", record, err)
	}
	if len(attempts.Attempts("msg_1", "ep_1")) != 1 {
		t.Fatal("el intento no quedó en el registro")
	}
	// Lo comprueba quien recibe, sin el paquete: HMAC-SHA256 de «id.timestamp.cuerpo».
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte(headers.Get("webhook-id") + "." + headers.Get("webhook-timestamp") + "."))
	mac.Write(body)
	if want := "v1," + base64.StdEncoding.EncodeToString(mac.Sum(nil)); headers.Get("webhook-signature") != want {
		t.Fatalf("la firma es %q, se esperaba %q", headers.Get("webhook-signature"), want)
	}
	if headers.Get("webhook-id") != "msg_1" || string(body) != `{"type":"pedido.creado"}` {
		t.Fatalf("llegó el mensaje %q con %q", headers.Get("webhook-id"), body)
	}
	if got := headers.Get("user-agent"); !strings.HasPrefix(got, "omniwebhook/") || !strings.HasSuffix(got, " (go)") {
		t.Fatalf("user-agent = %q", got)
	}
	if got := headers.Get("content-type"); got != "application/json" {
		t.Fatalf("content-type = %q", got)
	}
}

func TestByDefaultItDoesNotDeliverToTheSameMachine(t *testing.T) {
	reached := false
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { reached = true }))
	defer server.Close()
	sender, err := omniwebhook.NewSender(omniwebhook.SenderOptions{
		Signer:    signers.Standard([]string{secretText()}),
		Ledger:    ledger.NewMemory(),
		AllowHTTP: true,
	})
	if err != nil {
		t.Fatal(err)
	}

	record, err := sender.Execute(context.Background(), omniwebhook.Delivery{
		Endpoint: omniwebhook.Endpoint{ID: "ep_1", URL: server.URL}, MessageID: "msg_1", Attempt: 1,
	})

	if err != nil || record.State != domain.StateBlocked || record.Problem != domain.BlockedAddress || reached {
		t.Fatalf("Execute = %+v, %v; llegó: %v", record, err, reached)
	}
}

func TestSignerAndLedgerAreRequired(t *testing.T) {
	if _, err := omniwebhook.NewSender(omniwebhook.SenderOptions{Ledger: ledger.NewMemory()}); err == nil {
		t.Fatal("sin firmante no falló")
	}
	if _, err := omniwebhook.NewSender(omniwebhook.SenderOptions{Signer: signers.Standard(nil)}); err == nil {
		t.Fatal("sin registro no falló")
	}
}
