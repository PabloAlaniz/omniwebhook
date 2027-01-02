// Package signers firma lo que se emite con el formato Standard Webhooks
// (sección 7): con secreto compartido, con clave privada o con los dos.
package signers

import (
	"encoding/base64"
	"strings"
)

// decodeKey lee la parte en base64 de un secreto o de una clave. Sirve si no
// está vacía, su largo es múltiplo de cuatro y cumple ^[A-Za-z0-9+/]*={0,2}$.
func decodeKey(text string) ([]byte, bool) {
	if text == "" || len(text)%4 != 0 {
		return nil, false
	}
	body := strings.TrimRight(text, "=")
	if len(text)-len(body) > 2 || strings.ContainsFunc(body, func(r rune) bool {
		letter := (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z')
		return !letter && !(r >= '0' && r <= '9') && r != '+' && r != '/'
	}) {
		return nil, false
	}
	key, err := base64.StdEncoding.DecodeString(text)
	if err != nil || len(key) == 0 {
		return nil, false
	}
	return key, true
}
