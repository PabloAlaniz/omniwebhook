package signers_test

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"strings"
	"testing"

	"github.com/PabloAlaniz/omniwebhook/go/adapters/signers"
	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

// Un secreto y una semilla sintéticos, armados acá para que no queden
// escritos en el repositorio.
func syntheticSecret() string {
	return "whsec_" + base64.StdEncoding.EncodeToString([]byte("omniwebhook-secreto-sintetico-go"))
}

func syntheticKey() string {
	return "whsk_" + base64.StdEncoding.EncodeToString([]byte("omniwebhook-semilla-sintetica-go"))
}

var message = domain.OutgoingMessage{ID: "msg_1", Timestamp: 1700000000, Payload: []byte(`{"n":1}`), EndpointID: "ep_1"}

func TestCombinedCarriesBothSignaturesInOneHeader(t *testing.T) {
	symmetric, asymmetric := signers.Standard([]string{syntheticSecret()}), signers.StandardV2a([]string{syntheticKey()})
	combined, err := signers.Combined(symmetric, asymmetric)
	if err != nil {
		t.Fatal(err)
	}

	signing := combined.Sign(message)

	want := symmetric.Sign(message).Headers["webhook-signature"] + " " + asymmetric.Sign(message).Headers["webhook-signature"]
	if signing.Problem != "" || signing.Headers["webhook-signature"] != want {
		t.Fatalf("Sign = %+v, se esperaba la firma %q", signing, want)
	}
	if signing.Headers["webhook-id"] != "msg_1" || signing.Headers["webhook-timestamp"] != "1700000000" || len(signing.Headers) != 3 {
		t.Fatalf("las cabeceras son %v", signing.Headers)
	}
}

func TestTheAsymmetricSignatureVerifiesWithThePublicKey(t *testing.T) {
	signer := signers.StandardV2a([]string{syntheticKey()})

	signature, _ := strings.CutPrefix(signer.Sign(message).Headers["webhook-signature"], "v2a,")

	raw, err := base64.StdEncoding.DecodeString(signature)
	if err != nil {
		t.Fatal(err)
	}
	encoded, _ := strings.CutPrefix(signer.PublicKeys()[0], "whpk_")
	public, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		t.Fatal(err)
	}
	content := sha256.Sum256([]byte(`ep_1.msg_1.1700000000.{"n":1}`))
	if !ed25519.Verify(public, content[:], raw) {
		t.Fatal("la firma no verifica con la clave pública")
	}
}

func TestCombinedGivesTheProblemOfTheFirstThatCannotSign(t *testing.T) {
	combined, err := signers.Combined(signers.Standard([]string{syntheticSecret()}), signers.StandardV2a(nil))
	if err != nil {
		t.Fatal(err)
	}

	signing := combined.Sign(message)

	if signing.Problem != domain.Unconfigured || signing.Headers != nil {
		t.Fatalf("Sign = %+v", signing)
	}
}

func TestCombinedNeedsASigner(t *testing.T) {
	_, err := signers.Combined()

	var misconfigured *domain.ConfigurationError
	if !errors.As(err, &misconfigured) {
		t.Fatalf("el error es %v", err)
	}
}

func TestASecretThatCannotBeUsedNeverShowsUp(t *testing.T) {
	for _, secret := range []string{"whsec_", "whsec_abc", "whsec_ab==cd==", "whsec_a===", "whsec_ñañaña==", "whsec_===="} {
		if signing := signers.Standard([]string{syntheticSecret(), secret}).Sign(message); signing.Problem != domain.Unconfigured {
			t.Fatalf("con el secreto %q, Sign = %+v", secret, signing)
		}
	}
}
