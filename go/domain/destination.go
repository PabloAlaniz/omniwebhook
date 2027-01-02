package domain

import (
	"net/netip"
	"strconv"
	"strings"
)

// Verdict es el resultado de la política de URLs de destino (sección 8.1):
// Allowed o el primer motivo de rechazo.
type Verdict string

// Los resultados de la política, en el orden en que se buscan.
const (
	Allowed        Verdict = "allowed"
	InvalidURL     Verdict = "invalid_url"
	BadScheme      Verdict = "scheme"
	Credentials    Verdict = "credentials"
	Unresolved     Verdict = "unresolved"
	BlockedAddress Verdict = "blocked_address"
)

// Destination es lo que se sabe de una URL de destino mirándola sola.
type Destination struct {
	// Host es el host en minúsculas, como está escrito; una IPv6 literal va
	// sin corchetes.
	Host string
	// Literal es la dirección, si el host es una dirección IP: no se
	// resuelve nada. Si no, es el valor cero.
	Literal netip.Addr
}

// InspectDestination revisa lo que se puede saber de la URL sola: forma,
// esquema y credenciales. No se la entrega a un analizador de URLs antes de
// comprobar su forma: los analizadores no coinciden ante una URL rara, y esa
// diferencia es lo que aprovecha quien quiere llegar a una dirección interna.
func InspectDestination(raw string, allowHTTP bool) (Destination, Verdict) {
	colon := strings.IndexByte(raw, ':')
	if colon < 1 || !isScheme(raw[:colon]) || strings.ContainsFunc(raw, forbidden) {
		return Destination{}, InvalidURL
	}
	scheme := strings.ToLower(raw[:colon])
	if scheme != "https" && (scheme != "http" || !allowHTTP) {
		return Destination{}, BadScheme
	}
	rest, ok := strings.CutPrefix(raw[colon+1:], "//")
	if !ok {
		return Destination{}, InvalidURL
	}
	authority := rest
	if end := strings.IndexAny(rest, "/?#"); end >= 0 {
		authority = rest[:end]
	}
	at := strings.LastIndexByte(authority, '@')
	destination, ok := hostAndPort(authority[at+1:])
	switch {
	case !ok:
		return Destination{}, InvalidURL
	case at >= 0:
		return Destination{}, Credentials
	}
	return destination, Allowed
}

func forbidden(r rune) bool { return r <= ' ' || r == 0x7f || r == '\\' }

func isScheme(text string) bool {
	for i, r := range text {
		letter := (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z')
		if !letter && (i == 0 || !((r >= '0' && r <= '9') || r == '+' || r == '.' || r == '-')) {
			return false
		}
	}
	return true
}

func hostAndPort(text string) (Destination, bool) {
	if strings.HasPrefix(text, "[") {
		end := strings.IndexByte(text, ']')
		if end < 0 {
			return Destination{}, false
		}
		port, hasPort := "", false
		if after := text[end+1:]; after != "" {
			if port, hasPort = strings.CutPrefix(after, ":"); !hasPort {
				return Destination{}, false
			}
		}
		inner := text[1:end]
		address, err := netip.ParseAddr(inner)
		if err != nil || !address.Is6() || address.Zone() != "" || !validPort(port, hasPort) {
			return Destination{}, false
		}
		return Destination{Host: strings.ToLower(inner), Literal: address.Unmap()}, true
	}
	host, port, hasPort := strings.Cut(text, ":")
	if !validPort(port, hasPort) {
		return Destination{}, false
	}
	host = strings.ToLower(host)
	if address, err := netip.ParseAddr(host); err == nil && address.Is4() {
		return Destination{Host: host, Literal: address}, true
	}
	if !isHostName(host) {
		return Destination{}, false
	}
	return Destination{Host: host}, true
}

func validPort(port string, present bool) bool {
	if !present {
		return true
	}
	if len(port) < 1 || len(port) > 5 || strings.TrimLeft(port, "0123456789") != "" {
		return false
	}
	number, _ := strconv.Atoi(port)
	return number <= 65535
}

func isHostName(host string) bool {
	if len(host) > 253 {
		return false
	}
	labels := strings.Split(strings.TrimSuffix(host, "."), ".")
	for _, label := range labels {
		if len(label) < 1 || len(label) > 63 || strings.ContainsFunc(label, func(r rune) bool {
			return !((r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_')
		}) {
			return false
		}
	}
	// Hay analizadores que leen como dirección un nombre que termina en un número.
	last := labels[len(labels)-1]
	digits := strings.TrimLeft(last, "0123456789") == ""
	hex := strings.HasPrefix(last, "0x") && strings.TrimLeft(last[2:], "0123456789abcdef") == ""
	return !digits && !hex
}

// SelectAddress elige la dirección a la que conectarse: tiene que haber
// alguna y ninguna puede estar bloqueada. Devuelve la primera.
func SelectAddress(addresses []string, allowed AllowedNetworks) (netip.Addr, Verdict) {
	if len(addresses) == 0 {
		return netip.Addr{}, Unresolved
	}
	for _, each := range addresses {
		if allowed.Blocks(each) {
			return netip.Addr{}, BlockedAddress
		}
	}
	first, _ := ParseAddress(addresses[0])
	return first, Allowed
}

// EvaluateDestination es la política completa, dadas las direcciones a las
// que resolvió el nombre. Si el host es una dirección literal, se evalúa esa
// y no las resueltas.
func EvaluateDestination(raw string, allowHTTP bool, allowed AllowedNetworks, resolved []string) Verdict {
	destination, verdict := InspectDestination(raw, allowHTTP)
	if verdict != Allowed {
		return verdict
	}
	if destination.Literal.IsValid() {
		resolved = []string{destination.Literal.String()}
	}
	_, verdict = SelectAddress(resolved, allowed)
	return verdict
}
