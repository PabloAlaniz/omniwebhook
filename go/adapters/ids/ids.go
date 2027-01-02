// Package ids genera identificadores de mensaje.
package ids

import (
	"crypto/rand"
	"encoding/hex"
)

// RandomMessageID es un identificador de mensaje nuevo: aleatorio, sin
// puntos y con prefijo msg_. Lo que sigue al prefijo es un UUID de la
// versión 4 sin guiones, como en los otros paquetes.
func RandomMessageID() string {
	var id [16]byte
	// crypto/rand no falla: si el sistema no puede dar azar, el programa termina.
	_, _ = rand.Read(id[:])
	id[6] = id[6]&0x0f | 0x40
	id[8] = id[8]&0x3f | 0x80
	return "msg_" + hex.EncodeToString(id[:])
}
