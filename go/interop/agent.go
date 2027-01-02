// El agente de Go para la prueba de interoperabilidad (tools/interop.py).
// Lee un pedido por línea en JSON y responde una línea en JSON: lo mismo que
// los agentes de los otros paquetes, para lo que este paquete implementa.
package main

import (
	"bufio"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"strings"

	"github.com/PabloAlaniz/omniwebhook/go/adapters/signers"
	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

type request struct {
	Command string

	// Firmar.
	Secrets    []string
	SecretKeys []string `json:"secret_keys"`
	ID         string   `json:"id"`
	Timestamp  int64
	Payload    string
	EndpointID string `json:"endpoint_id"`

	// La política de URLs.
	Address         string
	Network         string
	URL             string   `json:"url"`
	AllowHTTP       bool     `json:"allow_http"`
	AllowedNetworks []string `json:"allowed_networks"`
	Resolved        []string

	// La clasificación, los reintentos y la salud.
	Status   *int
	Failure  *string
	Attempts []struct {
		At    int64
		Class string `json:"delivery_class"`
	}
	Since  int64
	Now    int64
	Policy *struct {
		Window      *int64 `json:"window_seconds"`
		MinFailures *int   `json:"min_failures"`
	}
	Attempt    int
	Random     float64
	RetryAfter *string  `json:"retry_after"`
	Schedule   *[]int64 `json:"schedule"`
	MaxDelay   *int64   `json:"max_delay_seconds"`
	Jitter     *float64 `json:"jitter_ratio"`

	// Los tipos de evento.
	Type     string
	Patterns *[]string
}

type reply map[string]any

func signing(result domain.Signing) reply {
	if result.Problem != "" {
		return reply{"outcome": result.Problem}
	}
	return reply{"outcome": "signed", "headers": result.Headers}
}

func answer(r request) (reply, error) {
	switch r.Command {
	case "sign", "sign_key":
		payload, err := base64.StdEncoding.DecodeString(r.Payload)
		if err != nil {
			return nil, err
		}
		message := domain.OutgoingMessage{ID: r.ID, Timestamp: r.Timestamp, Payload: payload, EndpointID: r.EndpointID}
		if r.Command == "sign" {
			return signing(signers.Standard(r.Secrets).Sign(message)), nil
		}
		signer := signers.StandardV2a(r.SecretKeys)
		result := signing(signer.Sign(message))
		result["public_keys"] = signer.PublicKeys()
		return result, nil

	case "address":
		return reply{"blocked": (domain.AllowedNetworks{}).Blocks(r.Address)}, nil

	case "network":
		_, err := domain.ParseAllowedNetworks([]string{r.Network})
		return reply{"valid": err == nil}, nil

	case "url":
		allowed, err := domain.ParseAllowedNetworks(r.AllowedNetworks)
		if err != nil {
			return nil, err
		}
		result := reply{"result": domain.EvaluateDestination(r.URL, r.AllowHTTP, allowed, r.Resolved)}
		destination, verdict := domain.InspectDestination(r.URL, r.AllowHTTP)
		if verdict != domain.Allowed {
			return result, nil
		}
		result["host"], result["literal"], result["platform"] = destination.Host, nil, nil
		if destination.Literal.IsValid() {
			result["literal"] = destination.Host
		}
		// Lo que entiende el analizador de la plataforma, que es el que usa el transporte.
		if parsed, err := url.Parse(r.URL); err == nil {
			result["platform"] = reply{"host": strings.ToLower(parsed.Hostname()), "port": parsed.Port(), "scheme": parsed.Scheme + ":"}
		}
		return result, nil

	case "classify":
		var outcome domain.Outcome
		if r.Status != nil {
			outcome.Status = *r.Status
		} else if r.Failure != nil {
			outcome.Failure = domain.Failure(*r.Failure)
		}
		return reply{"class": domain.Classify(outcome)}, nil

	case "health":
		attempts := make([]domain.Attempt, len(r.Attempts))
		for i, each := range r.Attempts {
			attempts[i] = domain.Attempt{At: each.At, Class: domain.Class(each.Class)}
		}
		policy := domain.DefaultHealthPolicy()
		if r.Policy != nil && r.Policy.Window != nil {
			policy.WindowSeconds = *r.Policy.Window
		}
		if r.Policy != nil && r.Policy.MinFailures != nil {
			policy.MinFailures = *r.Policy.MinFailures
		}
		if err := policy.Check(); err != nil {
			return nil, err
		}
		summary := domain.SummarizeFailures(attempts, r.Since)
		health := policy.Of(summary, r.Now)
		var failingSince, reason any
		if summary.Failures > 0 {
			failingSince = summary.FailingSince
		}
		if health.Reason != "" {
			reason = health.Reason
		}
		return reply{
			"summary": reply{"failures": summary.Failures, "failing_since": failingSince, "gone": summary.Gone},
			"health":  reply{"status": health.Status, "reason": reason},
		}, nil

	case "event":
		result := reply{"valid_type": domain.IsEventType(r.Type), "valid_patterns": nil, "subscribed": nil}
		var patterns []string
		if r.Patterns != nil {
			patterns = append([]string{}, *r.Patterns...)
			valid := make([]bool, len(patterns))
			for i, pattern := range patterns {
				valid[i] = domain.IsEventPattern(pattern)
			}
			result["valid_patterns"] = valid
		}
		if subscribed, err := domain.Subscribes(patterns, r.Type); err == nil {
			result["subscribed"] = subscribed
		}
		return result, nil

	case "retry":
		policy := domain.DefaultRetryPolicy()
		if r.Schedule != nil {
			policy.Schedule = *r.Schedule
		}
		if r.MaxDelay != nil {
			policy.MaxDelaySeconds = *r.MaxDelay
		}
		if r.Jitter != nil {
			policy.JitterRatio = *r.Jitter
		}
		if err := policy.Check(); err != nil {
			return nil, err
		}
		retryAfter := ""
		if r.RetryAfter != nil {
			retryAfter = *r.RetryAfter
		}
		next := policy.Next(r.Attempt, r.Now, r.Random, retryAfter)
		if next.Exhausted {
			return reply{"exhausted": true}, nil
		}
		return reply{"exhausted": false, "delay_seconds": next.DelaySeconds, "next_at": next.NextAt}, nil
	}
	return nil, fmt.Errorf("el agente de Go no conoce el comando %q", r.Command)
}

func main() {
	lines := bufio.NewScanner(os.Stdin)
	lines.Buffer(make([]byte, 0, 1<<20), 1<<26)
	out := json.NewEncoder(os.Stdout)
	out.SetEscapeHTML(false)
	for lines.Scan() {
		if strings.TrimSpace(lines.Text()) == "" {
			continue
		}
		var r request
		result, err := reply(nil), json.Unmarshal(lines.Bytes(), &r)
		if err == nil {
			result, err = answer(r)
		}
		if err != nil {
			result = reply{"crashed": err.Error()}
		}
		_ = out.Encode(result)
	}
}
