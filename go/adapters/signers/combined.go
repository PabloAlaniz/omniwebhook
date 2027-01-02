package signers

import (
	"strings"

	"github.com/PabloAlaniz/omniwebhook/go/application"
	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

// CombinedSigner firma un mismo mensaje con varios firmantes.
type CombinedSigner struct {
	signers []application.MessageSigner
}

// Combined firma un mismo mensaje con varios firmantes del formato estándar
// y junta sus firmas en una sola cabecera. Sirve para migrar de la firma
// simétrica a la asimétrica: cada receptor mira sólo las de su variante
// (sección 7.1).
//
// Si alguno no puede firmar, el mensaje no se firma: el resultado es el
// problema del primero. Devuelve un ConfigurationError si no hay firmantes.
func Combined(signers ...application.MessageSigner) (*CombinedSigner, error) {
	if len(signers) == 0 {
		return nil, domain.Misconfigured("hace falta al menos un firmante")
	}
	return &CombinedSigner{signers: signers}, nil
}

// Sign firma con cada firmante, en orden.
func (s *CombinedSigner) Sign(message domain.OutgoingMessage) domain.Signing {
	headers := map[string]string{}
	var signatures []string
	for _, signer := range s.signers {
		signing := signer.Sign(message)
		if signing.Problem != "" {
			return domain.Signing{Problem: signing.Problem}
		}
		for name, value := range signing.Headers {
			headers[name] = value
		}
		if signature, ok := signing.Headers[headerSignature]; ok {
			signatures = append(signatures, signature)
		}
	}
	headers[headerSignature] = strings.Join(signatures, " ")
	return domain.Signing{Headers: headers}
}
