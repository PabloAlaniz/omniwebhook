package domain_test

import (
	"net/url"
	"strings"
	"testing"

	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

// Lo que interpreta entrada ajena nunca entra en pánico y siempre da uno de
// los resultados definidos. Sin -fuzz corren con estas semillas.

func FuzzInspectDestination(f *testing.F) {
	for _, seed := range []string{
		"https://hooks.ejemplo.test/entrada", "http://127.0.0.1:8080", "https://[::1]/", "https://usuario:clave@ejemplo.test",
		"https://ejemplo.test\\@interno", "HTTPS://EJEMPLO.TEST", "https://0x7f.1", "https://ejemplo.test.:443/?a#b",
		"ftp://ejemplo.test", "https:ejemplo.test", "https://[fe80::1%eth0]/", "https://1.2.3.4.5/", "https://ejemplo.test:99999",
		"", ":", "https://", "https://@", "https://[", "https://ñandú.test", "https://0.0.0.0/%",
	} {
		f.Add(seed, true)
		f.Add(seed, false)
	}
	f.Fuzz(func(t *testing.T, raw string, allowHTTP bool) {
		destination, verdict := domain.InspectDestination(raw, allowHTTP)
		switch verdict {
		case domain.InvalidURL, domain.BadScheme, domain.Credentials:
			if destination != (domain.Destination{}) {
				t.Fatalf("rechazada como %q y con destino %+v", verdict, destination)
			}
			return
		case domain.Allowed:
		default:
			t.Fatalf("InspectDestination(%q) = %q", raw, verdict)
		}
		// Lo que esta gramática acepta, el analizador de la plataforma lo lee
		// con el mismo host: no hay dos lecturas de una misma URL. Se compara
		// sin lo que viene después del host, que la política no interpreta.
		end := strings.Index(raw, "://") + 3
		if rest := strings.IndexAny(raw[end:], "/?#"); rest >= 0 {
			end += rest
		} else {
			end = len(raw)
		}
		parsed, err := url.Parse(raw[:end])
		if err != nil {
			t.Fatalf("aceptada y url.Parse(%q) falla: %v", raw[:end], err)
		}
		if parsed.User != nil {
			t.Fatalf("aceptada y url.Parse(%q) ve credenciales", raw)
		}
		host := strings.ToLower(parsed.Hostname())
		if destination.Literal.IsValid() && destination.Literal.Is6() {
			if again, ok := domain.ParseAddress(host); !ok || again != destination.Literal {
				t.Fatalf("el host de %q es %q para url.Parse y %q para la gramática", raw, host, destination.Host)
			}
		} else if host != destination.Host {
			t.Fatalf("el host de %q es %q para url.Parse y %q para la gramática", raw, host, destination.Host)
		}
	})
}

func FuzzAddressesAndNetworks(f *testing.F) {
	for _, seed := range []string{"10.0.0.1", "::ffff:10.0.0.1", "1.1.1.1", "010.0.0.1", "fe80::1%eth0", "10.0.0.0/8", "10.0.0.1/8", "::ffff:0:0/96", "::/0", "1.2.3.4/032", ""} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, text string) {
		address, ok := domain.ParseAddress(text)
		if ok && (address.Is4In6() || address.Zone() != "") {
			t.Fatalf("ParseAddress(%q) = %s", text, address)
		}
		if blocked := (domain.AllowedNetworks{}).Blocks(text); !ok && !blocked {
			t.Fatalf("%q no es una dirección y no está bloqueada", text)
		}
		if network, ok := domain.ParseNetwork(text); ok && network.Masked() != network {
			t.Fatalf("ParseNetwork(%q) = %s", text, network)
		}
	})
}

func FuzzRetryAfter(f *testing.F) {
	for _, seed := range []string{"120", "0", "-5", "1.5", "pronto", "Tue, 14 Nov 2023 22:23:20 GMT", "Fri, 31 Feb 2024 10:00:00 GMT", "99999999999999999999999999", ""} {
		f.Add(seed, int64(1700000000), 0.5, 1)
	}
	f.Fuzz(func(t *testing.T, retryAfter string, now int64, random float64, attempt int) {
		if !(random >= 0 && random < 1) || now < 0 || now > 1<<40 {
			t.Skip()
		}
		policy := domain.DefaultRetryPolicy()
		next := policy.Next(attempt, now, random, retryAfter)
		if next.Exhausted {
			if next != (domain.NextAttempt{Exhausted: true}) || (attempt >= 1 && attempt <= len(policy.Schedule)) {
				t.Fatalf("Next(%d) = %+v", attempt, next)
			}
			return
		}
		// Nunca antes que la espera de la lista ni después del tope con su variación.
		base, top := policy.Schedule[attempt-1], policy.MaxDelaySeconds+policy.MaxDelaySeconds/10
		if next.DelaySeconds < base || next.DelaySeconds > top || next.NextAt != now+next.DelaySeconds {
			t.Fatalf("Next(%d, %q) = %+v", attempt, retryAfter, next)
		}
	})
}
