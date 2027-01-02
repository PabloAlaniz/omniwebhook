package signers_test

import (
	"reflect"
	"testing"

	"github.com/PabloAlaniz/omniwebhook/go/adapters/signers"
	"github.com/PabloAlaniz/omniwebhook/go/domain"
	"github.com/PabloAlaniz/omniwebhook/go/internal/vectors"
)

type signCase struct {
	Secrets    []string
	ID         string `json:"id"`
	Timestamp  int64
	Payload    string
	EndpointID *string `json:"endpoint_id"`
	Expected   struct {
		Headers    map[string]string
		Error      string
		PublicKeys []string `json:"public_keys"`
	}
}

func (c signCase) message() domain.OutgoingMessage {
	message := domain.OutgoingMessage{ID: c.ID, Timestamp: c.Timestamp, Payload: []byte(c.Payload)}
	if c.EndpointID != nil {
		message.EndpointID = *c.EndpointID
	}
	return message
}

func (c signCase) check(t *testing.T, got domain.Signing) {
	t.Helper()
	if string(got.Problem) != c.Expected.Error {
		t.Fatalf("el problema es %q, se esperaba %q", got.Problem, c.Expected.Error)
	}
	if !reflect.DeepEqual(got.Headers, c.Expected.Headers) {
		t.Fatalf("las cabeceras son %v, se esperaban %v", got.Headers, c.Expected.Headers)
	}
}

func TestVectorSignStandard(t *testing.T) {
	vectors.Each(t, "firmar/standard", "sign", func(t *testing.T, c signCase) {
		c.check(t, signers.Standard(c.Secrets).Sign(c.message()))
	})
}

func TestVectorSignStandardV2a(t *testing.T) {
	vectors.Each(t, "firmar/standard-v2a", "sign", func(t *testing.T, c signCase) {
		signer := signers.StandardV2a(c.Secrets)
		c.check(t, signer.Sign(c.message()))
		if c.Expected.Error == "" {
			if got := signer.PublicKeys(); !reflect.DeepEqual(got, c.Expected.PublicKeys) {
				t.Fatalf("las claves públicas son %v, se esperaban %v", got, c.Expected.PublicKeys)
			}
		}
	})
}
