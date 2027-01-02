package application_test

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/PabloAlaniz/omniwebhook/go/application"
	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

const now = int64(1700000000)

type fixedSigner struct {
	name    string
	problem domain.SigningProblem
	seen    []domain.OutgoingMessage
}

func (s *fixedSigner) Sign(message domain.OutgoingMessage) domain.Signing {
	s.seen = append(s.seen, message)
	if s.problem != "" {
		return domain.Signing{Problem: s.problem}
	}
	return domain.Signing{Headers: map[string]string{"webhook-id": message.ID, "webhook-signature": "v1," + s.name}}
}

type fakeTransport struct {
	response application.TransportResponse
	err      error
	requests []application.TransportRequest
}

func (f *fakeTransport) Post(_ context.Context, request application.TransportRequest) (application.TransportResponse, error) {
	f.requests = append(f.requests, request)
	return f.response, f.err
}

type fakeResolver struct {
	addresses []string
	err       error
	asked     []string
}

func (f *fakeResolver) Resolve(_ context.Context, host string) ([]string, error) {
	f.asked = append(f.asked, host)
	return f.addresses, f.err
}

type fakeLedger struct {
	records []application.AttemptRecord
	err     error
}

func (f *fakeLedger) Record(_ context.Context, record application.AttemptRecord) error {
	f.records = append(f.records, record)
	return f.err
}

type fixedClock int64

func (c fixedClock) Now() int64 { return int64(c) }

// Cada lectura avanza 40 ms: un intento mide 40.
type steppingTimer struct{ at int64 }

func (s *steppingTimer) NowMs() int64 { s.at += 40; return s.at }

type fixedRandom float64

func (r fixedRandom) Next() float64 { return float64(r) }

type harness struct {
	signer    *fixedSigner
	transport *fakeTransport
	resolver  *fakeResolver
	ledger    *fakeLedger
	options   application.SendOptions
}

func newHarness() *harness {
	h := &harness{
		signer:    &fixedSigner{name: "emisor"},
		transport: &fakeTransport{response: application.TransportResponse{Status: 200}},
		resolver:  &fakeResolver{addresses: []string{"93.184.216.34", "93.184.216.35"}},
		ledger:    &fakeLedger{},
	}
	h.options = application.SendOptions{
		Signer: h.signer, Transport: h.transport, Resolver: h.resolver, Ledger: h.ledger,
		Clock: fixedClock(now), Timer: &steppingTimer{}, Random: fixedRandom(0),
	}
	return h
}

func (h *harness) send(t *testing.T) *application.SendWebhook {
	t.Helper()
	send, err := application.NewSendWebhook(h.options)
	if err != nil {
		t.Fatal(err)
	}
	return send
}

func delivery(url string) application.Delivery {
	return application.Delivery{
		Endpoint:  application.Endpoint{ID: "ep_1", URL: url},
		MessageID: "msg_1",
		Payload:   []byte(`{"n":1}`),
		Attempt:   1,
	}
}

const destination = "https://hooks.ejemplo.test/entrada"

func TestADeliveredAttempt(t *testing.T) {
	h := newHarness()

	record, err := h.send(t).Execute(context.Background(), delivery(destination))

	want := application.AttemptRecord{
		MessageID: "msg_1", EndpointID: "ep_1", Attempt: 1, At: now,
		Class: domain.Delivered, State: domain.StateDelivered, Status: 200, DurationMs: 40,
	}
	if err != nil || record != want {
		t.Fatalf("Execute = %+v, %v", record, err)
	}
	if !reflect.DeepEqual(h.ledger.records, []application.AttemptRecord{want}) {
		t.Fatalf("en el registro quedó %+v", h.ledger.records)
	}
	if !reflect.DeepEqual(h.resolver.asked, []string{"hooks.ejemplo.test"}) {
		t.Fatalf("se resolvió %v", h.resolver.asked)
	}
	request := h.transport.requests[0]
	if request.URL != destination || request.Address.String() != "93.184.216.34" || string(request.Body) != `{"n":1}` || request.TimeoutSeconds != 20 {
		t.Fatalf("el pedido es %+v", request)
	}
	wantHeaders := map[string]string{
		"content-type": "application/json", "user-agent": domain.UserAgent,
		"webhook-id": "msg_1", "webhook-signature": "v1,emisor",
	}
	if !reflect.DeepEqual(request.Headers, wantHeaders) {
		t.Fatalf("las cabeceras son %v", request.Headers)
	}
	signed := h.signer.seen[0]
	if signed.ID != "msg_1" || signed.Timestamp != now || signed.EndpointID != "ep_1" || string(signed.Payload) != `{"n":1}` {
		t.Fatalf("se firmó %+v", signed)
	}
}

func TestTheUserAgentNamesThePackage(t *testing.T) {
	if want := "omniwebhook/" + domain.PackageVersion + " (go)"; domain.UserAgent != want {
		t.Fatalf("UserAgent = %q, se esperaba %q", domain.UserAgent, want)
	}
}

func TestARetryableAttemptSaysWhenTheNextOneIs(t *testing.T) {
	h := newHarness()
	h.transport.response = application.TransportResponse{Status: 503, RetryAfter: "120"}
	h.options.Random = fixedRandom(0.5)

	record, err := h.send(t).Execute(context.Background(), delivery(destination))

	// retry-after gana sobre los 5 segundos de la lista; la variación es el 10 % por 0,5.
	if err != nil || record.Class != domain.Retryable || record.State != domain.StatePending || record.NextAt != now+126 || record.Status != 503 {
		t.Fatalf("Execute = %+v, %v", record, err)
	}
}

func TestTheLastAttemptIsExhausted(t *testing.T) {
	h := newHarness()
	h.transport.response = application.TransportResponse{Failure: domain.FailureTimeout}
	h.options.RetryPolicy = &domain.RetryPolicy{Schedule: []int64{10}, MaxDelaySeconds: 60}
	send := h.send(t)

	first, _ := send.Execute(context.Background(), delivery(destination))
	again := delivery(destination)
	again.Attempt = 2
	second, err := send.Execute(context.Background(), again)

	if first.State != domain.StatePending || first.NextAt != now+10 || first.Failure != domain.FailureTimeout || first.Status != 0 {
		t.Fatalf("el primero es %+v", first)
	}
	if err != nil || second.State != domain.StateExhausted || second.NextAt != 0 {
		t.Fatalf("el segundo es %+v, %v", second, err)
	}
}

func TestOtherAnswers(t *testing.T) {
	cases := []struct {
		name     string
		response application.TransportResponse
		err      error
		class    domain.Class
		state    domain.State
		failure  domain.Failure
	}{
		{"410", application.TransportResponse{Status: 410}, nil, domain.Gone, domain.StateGone, ""},
		{"400", application.TransportResponse{Status: 400}, nil, domain.Rejected, domain.StateRejected, ""},
		{"una redirección", application.TransportResponse{Status: 302}, nil, domain.Rejected, domain.StateRejected, ""},
		{"un error de red", application.TransportResponse{Failure: domain.FailureNetwork}, nil, domain.Retryable, domain.StatePending, domain.FailureNetwork},
		{"un transporte que falla", application.TransportResponse{}, errors.New("roto"), domain.Retryable, domain.StatePending, domain.FailureNetwork},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newHarness()
			h.transport.response, h.transport.err = c.response, c.err

			record, err := h.send(t).Execute(context.Background(), delivery(destination))

			if err != nil || record.Class != c.class || record.State != c.state || record.Failure != c.failure {
				t.Fatalf("Execute = %+v, %v", record, err)
			}
		})
	}
}

func TestADestinationThePolicyRejectsIsNotTried(t *testing.T) {
	cases := []struct {
		name      string
		url       string
		addresses []string
		problem   domain.Verdict
	}{
		{"http sin permiso", "http://hooks.ejemplo.test/", nil, domain.BadScheme},
		{"con credenciales", "https://usuario@hooks.ejemplo.test/", nil, domain.Credentials},
		{"sin forma de URL", "hooks.ejemplo.test", nil, domain.InvalidURL},
		{"un nombre que no existe", destination, []string{}, domain.Unresolved},
		{"una de las direcciones es interna", destination, []string{"93.184.216.34", "10.0.0.7"}, domain.BlockedAddress},
		{"una dirección literal interna", "https://127.0.0.1/", []string{"93.184.216.34"}, domain.BlockedAddress},
		{"los metadatos de la nube", "https://169.254.169.254/", nil, domain.BlockedAddress},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newHarness()
			h.resolver.addresses = c.addresses

			record, err := h.send(t).Execute(context.Background(), delivery(c.url))

			if err != nil || record.Class != domain.Blocked || record.State != domain.StateBlocked || record.Problem != c.problem {
				t.Fatalf("Execute = %+v, %v", record, err)
			}
			// Bloqueado no lleva motivo del fallo: ya lo dicen la clase y Problem.
			if record.Failure != "" || record.Status != 0 || record.NextAt != 0 {
				t.Fatalf("el registro es %+v", record)
			}
			if len(h.transport.requests) != 0 || len(h.ledger.records) != 1 {
				t.Fatalf("se hicieron %d envíos y quedaron %d registros", len(h.transport.requests), len(h.ledger.records))
			}
		})
	}
}

func TestALiteralAddressIsNotResolved(t *testing.T) {
	h := newHarness()

	record, err := h.send(t).Execute(context.Background(), delivery("https://[2606:4700::1]:8443/entrada"))

	if err != nil || record.State != domain.StateDelivered || len(h.resolver.asked) != 0 {
		t.Fatalf("Execute = %+v, %v; se resolvió %v", record, err, h.resolver.asked)
	}
	if got := h.transport.requests[0].Address.String(); got != "2606:4700::1" {
		t.Fatalf("se conectó a %s", got)
	}
}

func TestAnAllowedNetworkLetsAnInternalAddressThrough(t *testing.T) {
	h := newHarness()
	h.options.AllowHTTP, h.options.AllowedNetworks = true, []string{"10.0.0.0/8"}
	h.resolver.addresses = []string{"10.0.0.7"}

	record, err := h.send(t).Execute(context.Background(), delivery("http://interno.ejemplo.test/"))

	if err != nil || record.State != domain.StateDelivered {
		t.Fatalf("Execute = %+v, %v", record, err)
	}
}

func TestAResolutionThatFailsIsANetworkFailure(t *testing.T) {
	h := newHarness()
	h.resolver.err = errors.New("el servidor de nombres no responde")

	record, err := h.send(t).Execute(context.Background(), delivery(destination))

	if err != nil || record.Class != domain.Retryable || record.Failure != domain.FailureNetwork || record.NextAt != now+5 {
		t.Fatalf("Execute = %+v, %v", record, err)
	}
}

func TestTheSignerOfTheEndpointWins(t *testing.T) {
	h := newHarness()
	own := &fixedSigner{name: "destino"}
	each := delivery(destination)
	each.Endpoint.Signer = own

	if _, err := h.send(t).Execute(context.Background(), each); err != nil {
		t.Fatal(err)
	}

	if got := h.transport.requests[0].Headers["webhook-signature"]; got != "v1,destino" || len(h.signer.seen) != 0 {
		t.Fatalf("la firma es %q y el firmante del emisor firmó %d veces", got, len(h.signer.seen))
	}
}

func TestWhatCannotBeSentIsAnErrorAndLeavesNoRecord(t *testing.T) {
	cases := []struct {
		name   string
		change func(h *harness, d *application.Delivery)
	}{
		{"un intento cero", func(_ *harness, d *application.Delivery) { d.Attempt = 0 }},
		{"un payload más grande que el máximo", func(h *harness, d *application.Delivery) {
			h.options.MaxPayloadBytes = 4
		}},
		{"un mensaje que no se puede firmar", func(h *harness, _ *application.Delivery) { h.signer.problem = domain.InvalidID }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newHarness()
			each := delivery(destination)
			c.change(h, &each)

			_, err := h.send(t).Execute(context.Background(), each)

			var misconfigured *domain.ConfigurationError
			if !errors.As(err, &misconfigured) {
				t.Fatalf("el error es %v", err)
			}
			if strings.Contains(err.Error(), "hooks.ejemplo.test") {
				t.Fatalf("el error nombra el destino: %v", err)
			}
			if len(h.transport.requests) != 0 || len(h.ledger.records) != 0 {
				t.Fatalf("se hicieron %d envíos y quedaron %d registros", len(h.transport.requests), len(h.ledger.records))
			}
		})
	}
}

func TestThePayloadMayBeExactlyTheMaximum(t *testing.T) {
	h := newHarness()
	each := delivery(destination)
	each.Payload = make([]byte, domain.DefaultMaxPayloadBytes)

	if record, err := h.send(t).Execute(context.Background(), each); err != nil || record.State != domain.StateDelivered {
		t.Fatalf("Execute = %+v, %v", record, err)
	}
	each.Payload = make([]byte, domain.DefaultMaxPayloadBytes+1)
	if _, err := h.send(t).Execute(context.Background(), each); err == nil {
		t.Fatal("un byte más que el máximo se envió")
	}
}

func TestExtraHeadersDoNotReplaceTheOnesOfTheAttempt(t *testing.T) {
	h := newHarness()
	h.options.Headers = map[string]string{
		"X-Origen": "pruebas", "Webhook-Signature": "v1,ajena", "User-Agent": "otro", "Content-Type": "text/plain",
	}
	h.options.UserAgent, h.options.ContentType = "mi-servicio/1.2 (pruebas)", "application/cloudevents+json"

	if _, err := h.send(t).Execute(context.Background(), delivery(destination)); err != nil {
		t.Fatal(err)
	}

	want := map[string]string{
		"x-origen": "pruebas", "content-type": "application/cloudevents+json", "user-agent": "mi-servicio/1.2 (pruebas)",
		"webhook-id": "msg_1", "webhook-signature": "v1,emisor",
	}
	if got := h.transport.requests[0].Headers; !reflect.DeepEqual(got, want) {
		t.Fatalf("las cabeceras son %v", got)
	}
}

func TestOptionsThatAreNotValid(t *testing.T) {
	cases := []struct {
		name   string
		change func(o *application.SendOptions)
	}{
		{"sin firmante", func(o *application.SendOptions) { o.Signer = nil }},
		{"sin registro", func(o *application.SendOptions) { o.Ledger = nil }},
		{"una red permitida con bits fuera del prefijo", func(o *application.SendOptions) { o.AllowedNetworks = []string{"10.0.0.1/8"} }},
		{"un tiempo de espera negativo", func(o *application.SendOptions) { o.TimeoutSeconds = -1 }},
		{"un máximo de payload negativo", func(o *application.SendOptions) { o.MaxPayloadBytes = -1 }},
		{"un user-agent con salto de línea", func(o *application.SendOptions) { o.UserAgent = "uno\r\ndos: tres" }},
		{"un user-agent con espacios en los bordes", func(o *application.SendOptions) { o.UserAgent = " uno" }},
		{"un user-agent fuera de ASCII", func(o *application.SendOptions) { o.UserAgent = "señal" }},
		{"una espera negativa", func(o *application.SendOptions) {
			o.RetryPolicy = &domain.RetryPolicy{Schedule: []int64{-1}, MaxDelaySeconds: 60}
		}},
		{"un tope en cero", func(o *application.SendOptions) { o.RetryPolicy = &domain.RetryPolicy{Schedule: []int64{5}} }},
		{"una variación negativa", func(o *application.SendOptions) {
			o.RetryPolicy = &domain.RetryPolicy{MaxDelaySeconds: 60, JitterRatio: -0.1}
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newHarness()
			c.change(&h.options)

			_, err := application.NewSendWebhook(h.options)

			var misconfigured *domain.ConfigurationError
			if !errors.As(err, &misconfigured) {
				t.Fatalf("el error es %v", err)
			}
		})
	}
}

func TestACancelledContextLeavesNoRecord(t *testing.T) {
	h := newHarness()
	h.transport.response = application.TransportResponse{Failure: domain.FailureNetwork}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	_, err := h.send(t).Execute(ctx, delivery(destination))

	if !errors.Is(err, context.Canceled) || len(h.ledger.records) != 0 {
		t.Fatalf("el error es %v y quedaron %d registros", err, len(h.ledger.records))
	}
}

func TestALedgerThatFailsReturnsTheAttemptAndTheError(t *testing.T) {
	h := newHarness()
	h.ledger.err = errors.New("sin lugar")

	record, err := h.send(t).Execute(context.Background(), delivery(destination))

	if !errors.Is(err, h.ledger.err) || record.State != domain.StateDelivered {
		t.Fatalf("Execute = %+v, %v", record, err)
	}
}

func TestCheckDestination(t *testing.T) {
	h := newHarness()
	send := h.send(t)

	if verdict, err := send.CheckDestination(context.Background(), destination); err != nil || verdict != domain.Allowed {
		t.Fatalf("CheckDestination = %q, %v", verdict, err)
	}
	if verdict, err := send.CheckDestination(context.Background(), "http://hooks.ejemplo.test/"); err != nil || verdict != domain.BadScheme {
		t.Fatalf("CheckDestination = %q, %v", verdict, err)
	}
	if verdict, err := send.CheckDestination(context.Background(), "https://10.0.0.7/"); err != nil || verdict != domain.BlockedAddress {
		t.Fatalf("CheckDestination = %q, %v", verdict, err)
	}
	h.resolver.err = errors.New("el servidor de nombres no responde")
	if verdict, err := send.CheckDestination(context.Background(), destination); !errors.Is(err, h.resolver.err) || verdict != "" {
		t.Fatalf("CheckDestination = %q, %v", verdict, err)
	}
	if len(h.transport.requests) != 0 || len(h.ledger.records) != 0 {
		t.Fatal("revisar un destino envió o registró algo")
	}
}
