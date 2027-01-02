package domain

import "fmt"

// ConfigurationError es un error de quien integra: una opción inválida al
// armar el emisor, o un mensaje que no se puede enviar. Nunca lo provoca un
// destino; eso siempre termina en un resultado.
type ConfigurationError struct {
	// Message dice qué está mal. No lleva secretos ni la URL de destino.
	Message string
}

func (e *ConfigurationError) Error() string { return e.Message }

// Misconfigured arma un ConfigurationError.
func Misconfigured(format string, args ...any) error {
	return &ConfigurationError{Message: fmt.Sprintf(format, args...)}
}
