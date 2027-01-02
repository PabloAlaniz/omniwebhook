package dns_test

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"reflect"
	"testing"

	"github.com/PabloAlaniz/omniwebhook/go/adapters/dns"
)

func resolving(found []netip.Addr, err error) *dns.SystemResolver {
	return dns.WithLookup(func(context.Context, string) ([]netip.Addr, error) { return found, err })
}

func TestResolvesToEveryAddress(t *testing.T) {
	found := []netip.Addr{netip.MustParseAddr("93.184.216.34"), netip.MustParseAddr("::ffff:10.0.0.1"), netip.MustParseAddr("2606:4700::1")}

	got, err := resolving(found, nil).Resolve(context.Background(), "hooks.ejemplo.test")

	// La IPv6 que envuelve una IPv4 sale como esa IPv4.
	if want := []string{"93.184.216.34", "10.0.0.1", "2606:4700::1"}; err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("Resolve = %v, %v", got, err)
	}
}

func TestANameThatDoesNotExistResolvesToNothing(t *testing.T) {
	got, err := resolving(nil, &net.DNSError{Err: "no such host", IsNotFound: true}).Resolve(context.Background(), "no-existe.ejemplo.test")

	if err != nil || len(got) != 0 {
		t.Fatalf("Resolve = %v, %v", got, err)
	}
}

func TestAResolutionThatFailsIsAnError(t *testing.T) {
	failure := &net.DNSError{Err: "server misbehaving", IsTemporary: true}

	got, err := resolving(nil, failure).Resolve(context.Background(), "hooks.ejemplo.test")

	if !errors.Is(err, failure) || got != nil {
		t.Fatalf("Resolve = %v, %v", got, err)
	}
}

func TestTheSystemResolverReadsALiteralAddress(t *testing.T) {
	got, err := dns.System().Resolve(context.Background(), "127.0.0.1")

	if err != nil || !reflect.DeepEqual(got, []string{"127.0.0.1"}) {
		t.Fatalf("Resolve = %v, %v", got, err)
	}
}
