package domain

import "strings"

const maxEventTypeLength = 256

func isSegments(text string) bool {
	for _, segment := range strings.Split(text, ".") {
		if segment == "" || strings.ContainsFunc(segment, func(r rune) bool {
			letter := (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z')
			return !letter && !(r >= '0' && r <= '9') && r != '-' && r != '_'
		}) {
			return false
		}
	}
	return true
}

// IsEventType dice si el texto es un tipo de evento (sección 8.6), como
// «pedido.creado» o «pedido.item.agregado».
func IsEventType(text string) bool {
	return len(text) <= maxEventTypeLength && isSegments(text)
}

// IsEventPattern dice si el texto es un patrón de tipos: un tipo exacto,
// «grupo.*» o «*».
func IsEventPattern(text string) bool {
	if len(text) > maxEventTypeLength {
		return false
	}
	return text == "*" || isSegments(strings.TrimSuffix(text, ".*"))
}

// Subscribes dice si un destino que declaró esos patrones recibe un evento
// de ese tipo. Con una lista nil recibe todos; con una lista vacía, ninguno.
//
// Un tipo o un patrón que no cumple la gramática devuelve un
// ConfigurationError: es un error de quien integra, no un evento que no
// coincide.
func Subscribes(patterns []string, eventType string) (bool, error) {
	if !IsEventType(eventType) {
		return false, Misconfigured("el tipo de evento no es válido")
	}
	if patterns == nil {
		return true, nil
	}
	for _, pattern := range patterns {
		if !IsEventPattern(pattern) {
			return false, Misconfigured("un patrón de tipos de evento no es válido")
		}
	}
	for _, pattern := range patterns {
		group, wildcard := strings.CutSuffix(pattern, "*")
		// «pedido.*» coincide con lo que empieza con «pedido.», a cualquier profundidad.
		if pattern == eventType || (wildcard && strings.HasPrefix(eventType, group)) {
			return true, nil
		}
	}
	return false, nil
}
