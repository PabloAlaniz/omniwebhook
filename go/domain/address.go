package domain

import (
	"net/netip"
	"strings"
)

func prefixes(list ...string) []netip.Prefix {
	out := make([]netip.Prefix, len(list))
	for i, each := range list {
		out[i] = netip.MustParsePrefix(each)
	}
	return out
}

var (
	// Los rangos que no son la internet pública (sección 8.1).
	blockedNetworks = prefixes(
		"0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8",
		"169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24",
		"192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24",
		"224.0.0.0/4", "240.0.0.0/4",
		"::/128", "::1/128", "64:ff9b::/96", "64:ff9b:1::/48", "100::/64",
		"2001::/32", "2001:db8::/32", "2002::/16", "fc00::/7", "fe80::/10", "ff00::/8",
	)
	// Donde las nubes responden con las credenciales de la máquina. Ninguna
	// lista de redes permitidas las habilita.
	metadataNetworks = prefixes("169.254.0.0/16", "100.100.100.200/32", "fd00:ec2::254/128")
	// Las IPv6 que envuelven una IPv4.
	mappedNetwork = netip.MustParsePrefix("::ffff:0:0/96")
)

func within(address netip.Addr, networks []netip.Prefix) bool {
	for _, network := range networks {
		if network.Contains(address) {
			return true
		}
	}
	return false
}

// ParseAddress lee una dirección IP escrita completa: una IPv4 de cuatro
// números decimales sin ceros a la izquierda, o una IPv6 sin identificador
// de zona. Una IPv6 que envuelve una IPv4 vuelve como esa IPv4.
func ParseAddress(text string) (netip.Addr, bool) {
	address, err := netip.ParseAddr(text)
	if err != nil || address.Zone() != "" {
		return netip.Addr{}, false
	}
	return address.Unmap(), true
}

// AllowedNetworks son las redes a las que se permite entregar aunque estén
// en un rango bloqueado. El valor cero no permite ninguna.
type AllowedNetworks struct {
	networks []netip.Prefix
}

// ParseAllowedNetworks lee una lista de redes permitidas, cada una escrita
// dirección/prefijo. Devuelve un ConfigurationError si alguna no tiene la
// forma de la sección 8.1.
func ParseAllowedNetworks(networks []string) (AllowedNetworks, error) {
	parsed := make([]netip.Prefix, len(networks))
	for i, text := range networks {
		network, ok := ParseNetwork(text)
		if !ok {
			return AllowedNetworks{}, Misconfigured(
				"una red permitida no tiene la forma dirección/prefijo, con los bits fuera del prefijo en cero")
		}
		parsed[i] = network
	}
	return AllowedNetworks{networks: parsed}, nil
}

// ParseNetwork lee una red escrita dirección/prefijo: el prefijo es un
// decimal sin ceros a la izquierda, los bits que quedan fuera de él son
// cero y no es una red IPv6 de las que envuelven una IPv4.
func ParseNetwork(text string) (netip.Prefix, bool) {
	slash := strings.LastIndexByte(text, '/')
	if slash < 0 || !isDecimal(text[slash+1:]) {
		return netip.Prefix{}, false
	}
	network, err := netip.ParsePrefix(text)
	if err != nil || network.Addr().Zone() != "" || network.Masked() != network {
		return netip.Prefix{}, false
	}
	if network.Addr().Is6() && network.Bits() >= mappedNetwork.Bits() && mappedNetwork.Contains(network.Addr()) {
		return netip.Prefix{}, false
	}
	return network, true
}

// isDecimal dice si el texto es un número decimal sin ceros a la izquierda.
func isDecimal(text string) bool {
	if text == "" || (len(text) > 1 && text[0] == '0') {
		return false
	}
	return strings.TrimLeft(text, "0123456789") == ""
}

// Blocks dice si no se puede entregar a esa dirección. Lo que no es una
// dirección IP está bloqueado.
func (a AllowedNetworks) Blocks(address string) bool {
	parsed, ok := ParseAddress(address)
	return !ok || a.BlocksAddr(parsed)
}

// BlocksAddr es Blocks para una dirección ya leída.
func (a AllowedNetworks) BlocksAddr(address netip.Addr) bool {
	address = address.Unmap()
	if !address.IsValid() || address.Zone() != "" || within(address, metadataNetworks) {
		return true
	}
	return within(address, blockedNetworks) && !within(address, a.networks)
}
