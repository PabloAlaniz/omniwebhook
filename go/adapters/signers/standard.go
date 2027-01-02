package signers

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"strconv"
	"strings"

	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

// Las cabeceras de la firma.
const (
	headerID        = "webhook-id"
	headerTimestamp = "webhook-timestamp"
	headerSignature = "webhook-signature"
)

const secretPrefix = "whsec_"

// StandardSigner firma con secretos compartidos: la variante simétrica, v1.
type StandardSigner struct {
	keys [][]byte
}

// Standard arma un firmante con una lista de secretos. Cada uno es base64,
// con el prefijo whsec_ o sin él. Con más de uno se envía una firma por
// secreto, en el orden de la lista: así se rota un secreto sin cortar el
// servicio.
//
// No falla: sin secretos, o con alguno inutilizable, cada Sign devuelve
// Unconfigured. Un secreto no aparece nunca en un resultado ni en un error.
func Standard(secrets []string) *StandardSigner {
	keys := make([][]byte, len(secrets))
	for i, secret := range secrets {
		key, ok := decodeKey(strings.TrimPrefix(secret, secretPrefix))
		if !ok {
			return &StandardSigner{}
		}
		keys[i] = key
	}
	return &StandardSigner{keys: keys}
}

// Sign firma el mensaje: HMAC-SHA256 de «id.timestamp.payload», en base64,
// después de «v1,».
func (s *StandardSigner) Sign(message domain.OutgoingMessage) domain.Signing {
	if problem := domain.MessageProblem(message); problem != "" {
		return domain.Signing{Problem: problem}
	}
	if len(s.keys) == 0 {
		return domain.Signing{Problem: domain.Unconfigured}
	}
	timestamp := strconv.FormatInt(message.Timestamp, 10)
	signatures := make([]string, len(s.keys))
	for i, key := range s.keys {
		mac := hmac.New(sha256.New, key)
		mac.Write([]byte(message.ID + "." + timestamp + "."))
		mac.Write(message.Payload)
		signatures[i] = "v1," + base64.StdEncoding.EncodeToString(mac.Sum(nil))
	}
	return signed(message.ID, timestamp, signatures)
}

func signed(id, timestamp string, signatures []string) domain.Signing {
	return domain.Signing{Headers: map[string]string{
		headerID:        id,
		headerTimestamp: timestamp,
		headerSignature: strings.Join(signatures, " "),
	}}
}
