package ledger_test

import (
	"context"
	"reflect"
	"testing"

	"github.com/PabloAlaniz/omniwebhook/go/adapters/ledger"
	"github.com/PabloAlaniz/omniwebhook/go/application"
	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

func TestKeepsTheAttemptsOfEachMessageInOrder(t *testing.T) {
	memory := ledger.NewMemory()
	first := application.AttemptRecord{MessageID: "msg_1", EndpointID: "ep_1", Attempt: 1, At: 100, Class: domain.Retryable}
	other := application.AttemptRecord{MessageID: "msg_2", EndpointID: "ep_1", Attempt: 1, At: 150, Class: domain.Gone}
	second := application.AttemptRecord{MessageID: "msg_1", EndpointID: "ep_1", Attempt: 2, At: 200, Class: domain.Delivered}
	for _, each := range []application.AttemptRecord{first, other, second} {
		if err := memory.Record(context.Background(), each); err != nil {
			t.Fatal(err)
		}
	}

	if got := memory.Attempts("msg_1", "ep_1"); !reflect.DeepEqual(got, []application.AttemptRecord{first, second}) {
		t.Fatalf("Attempts = %+v", got)
	}
	if got := memory.Attempts("msg_1", "ep_2"); len(got) != 0 {
		t.Fatalf("Attempts de otro destino = %+v", got)
	}
}

func TestSumsUpTheFailuresOfAnEndpoint(t *testing.T) {
	memory := ledger.NewMemory()
	for _, each := range []application.AttemptRecord{
		{EndpointID: "ep_1", At: 100, Class: domain.Retryable},
		{EndpointID: "ep_1", At: 200, Class: domain.Delivered},
		{EndpointID: "ep_1", At: 300, Class: domain.Retryable},
		{EndpointID: "ep_2", At: 310, Class: domain.Gone},
		{EndpointID: "ep_1", At: 400, Class: domain.Rejected},
	} {
		_ = memory.Record(context.Background(), each)
	}

	if got, want := memory.FailuresOf("ep_1", 0), (domain.FailureSummary{Failures: 2, FailingSince: 300}); got != want {
		t.Fatalf("FailuresOf = %+v", got)
	}
	// Desde que se lo rehabilitó, lo anterior no cuenta.
	if got, want := memory.FailuresOf("ep_1", 350), (domain.FailureSummary{Failures: 1, FailingSince: 400}); got != want {
		t.Fatalf("FailuresOf desde 350 = %+v", got)
	}
	if got := memory.FailuresOf("ep_2", 0); !got.Gone {
		t.Fatalf("FailuresOf de ep_2 = %+v", got)
	}
}
