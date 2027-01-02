// Package dns resuelve los nombres de los destinos.
package dns

import (
	"context"
	"errors"
	"net"
	"net/netip"
)

// Lookup devuelve todas las direcciones de un nombre.
type Lookup func(ctx context.Context, host string) ([]netip.Addr, error)

// SystemResolver resuelve nombres con el sistema operativo.
type SystemResolver struct {
	lookup Lookup
}

// System resuelve nombres con el sistema operativo. Un nombre que no existe
// da una lista vacía.
func System() *SystemResolver {
	return WithLookup(func(ctx context.Context, host string) ([]netip.Addr, error) {
		return net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	})
}

// WithLookup resuelve con la función que se le pasa, para usar otro
// resolvedor con las mismas reglas.
func WithLookup(lookup Lookup) *SystemResolver {
	return &SystemResolver{lookup: lookup}
}

// Resolve devuelve las direcciones del nombre.
func (r *SystemResolver) Resolve(ctx context.Context, host string) ([]string, error) {
	found, err := r.lookup(ctx, host)
	var problem *net.DNSError
	if errors.As(err, &problem) && problem.IsNotFound {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	addresses := make([]string, len(found))
	for i, address := range found {
		addresses[i] = address.Unmap().WithZone("").String()
	}
	return addresses, nil
}
