package signers

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"strconv"
	"strings"

	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

const (
	privateKeyPrefix = "whsk_"
	publicKeyPrefix  = "whpk_"
)

// KeySigner firma con claves privadas Ed25519: la variante asimétrica, v2a
// (sección 7.1). Quien recibe verifica con la clave pública, sin secreto
// compartido.
type KeySigner struct {
	keys []ed25519.PrivateKey
}

// StandardV2a arma un firmante con una lista de claves privadas. Cada una es
// whsk_ seguido del base64 de los 32 bytes de la semilla Ed25519. Con más de
// una se envía una firma por clave, en el orden de la lista.
//
// No falla: sin claves, o con alguna inutilizable, cada Sign devuelve
// Unconfigured. Una clave privada no aparece nunca en un resultado ni en un
// error.
func StandardV2a(privateKeys []string) *KeySigner {
	keys := make([]ed25519.PrivateKey, len(privateKeys))
	for i, text := range privateKeys {
		encoded, prefixed := strings.CutPrefix(text, privateKeyPrefix)
		seed, ok := decodeKey(encoded)
		if !prefixed || !ok || len(seed) != ed25519.SeedSize {
			return &KeySigner{}
		}
		keys[i] = ed25519.NewKeyFromSeed(seed)
	}
	return &KeySigner{keys: keys}
}

// PublicKeys son las claves públicas que les corresponden a las privadas, en
// el mismo orden: whpk_ seguido del base64 de sus 32 bytes. Son lo que se le
// comunica a quien recibe, junto con el identificador del destino.
func (s *KeySigner) PublicKeys() []string {
	public := make([]string, len(s.keys))
	for i, key := range s.keys {
		public[i] = publicKeyPrefix + base64.StdEncoding.EncodeToString(key.Public().(ed25519.PublicKey))
	}
	return public
}

// Sign firma el mensaje: la firma Ed25519 de
// SHA-256(«endpoint_id.id.timestamp.payload»), en base64, después de «v2a,».
func (s *KeySigner) Sign(message domain.OutgoingMessage) domain.Signing {
	if problem := domain.MessageProblem(message); problem != "" {
		return domain.Signing{Problem: problem}
	}
	if !domain.IsIdentifier(message.EndpointID) {
		return domain.Signing{Problem: domain.InvalidEndpoint}
	}
	if len(s.keys) == 0 {
		return domain.Signing{Problem: domain.Unconfigured}
	}
	timestamp := strconv.FormatInt(message.Timestamp, 10)
	digest := sha256.New()
	digest.Write([]byte(message.EndpointID + "." + message.ID + "." + timestamp + "."))
	digest.Write(message.Payload)
	content := digest.Sum(nil)
	signatures := make([]string, len(s.keys))
	for i, key := range s.keys {
		signatures[i] = "v2a," + base64.StdEncoding.EncodeToString(ed25519.Sign(key, content))
	}
	return signed(message.ID, timestamp, signatures)
}
