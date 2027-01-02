package omniwebhook_test

import (
	"context"
	"fmt"
	"os"

	omniwebhook "github.com/PabloAlaniz/omniwebhook/go"
	"github.com/PabloAlaniz/omniwebhook/go/adapters/ledger"
	"github.com/PabloAlaniz/omniwebhook/go/adapters/signers"
	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

// Un intento de entrega: firmar, validar el destino, enviar y saber cuándo
// corresponde el siguiente.
func Example() {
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
	// attempt.State: delivered, pending (con attempt.NextAt), rejected, blocked, gone o exhausted
	if attempt.State == domain.StatePending {
		fmt.Println("el próximo intento es en", attempt.NextAt)
	}
}

// Revisar una URL cuando se la registra, antes de guardarla.
func ExampleSender_CheckDestination() {
	sender, err := omniwebhook.NewSender(omniwebhook.SenderOptions{
		Signer: signers.Standard([]string{os.Getenv("WEBHOOK_SIGNING_SECRET")}),
		Ledger: ledger.NewMemory(),
	})
	if err != nil {
		panic(err)
	}

	verdict, err := sender.CheckDestination(context.Background(), "https://127.0.0.1/webhooks")
	fmt.Println(verdict, err)
	// Output: blocked_address <nil>
}

// Las reglas solas, sin enviar nada: para quien ya tiene su propio envío.
func Example_rules() {
	policy := domain.DefaultRetryPolicy()
	next := policy.Next(1, 1700000000, 0, "120")
	fmt.Println(domain.Classify(domain.Outcome{Status: 503}), next.DelaySeconds)

	summary := domain.FailureSummary{}.With(domain.Attempt{At: 1700000000, Class: domain.Gone})
	fmt.Println(domain.DefaultHealthPolicy().Of(summary, 1700000000).Status)
	// Output:
	// retryable 120
	// disabled
}
