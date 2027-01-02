package domain_test

import (
	"reflect"
	"strings"
	"testing"

	"github.com/PabloAlaniz/omniwebhook/go/domain"
	"github.com/PabloAlaniz/omniwebhook/go/internal/vectors"
)

func TestSpecVersion(t *testing.T) {
	if got := strings.TrimSpace(vectors.Spec(t)); got != domain.SpecVersion {
		t.Fatalf("la especificación es la %q y el paquete dice cumplir la %q", got, domain.SpecVersion)
	}
}

func TestTheVersionIsTheOneOfTheRelease(t *testing.T) {
	if got := vectors.ReleaseVersion(t); got != domain.PackageVersion {
		t.Fatalf("la versión publicada es la %q y el paquete dice ser la %q", got, domain.PackageVersion)
	}
}

func TestVectorAddresses(t *testing.T) {
	type c struct {
		Address  string
		Expected struct{ Blocked bool }
	}
	vectors.Each(t, "entregar/direcciones", "address", func(t *testing.T, c c) {
		if got := (domain.AllowedNetworks{}).Blocks(c.Address); got != c.Expected.Blocked {
			t.Fatalf("Blocks(%q) = %v", c.Address, got)
		}
	})
}

func TestVectorNetworks(t *testing.T) {
	type c struct {
		Network  string
		Expected struct{ Valid bool }
	}
	vectors.Each(t, "entregar/redes", "network", func(t *testing.T, c c) {
		if _, got := domain.ParseNetwork(c.Network); got != c.Expected.Valid {
			t.Fatalf("ParseNetwork(%q) = %v", c.Network, got)
		}
		_, err := domain.ParseAllowedNetworks([]string{c.Network})
		if (err == nil) != c.Expected.Valid {
			t.Fatalf("ParseAllowedNetworks(%q) = %v", c.Network, err)
		}
	})
}

func TestVectorURLs(t *testing.T) {
	type c struct {
		URL             string   `json:"url"`
		AllowHTTP       bool     `json:"allow_http"`
		AllowedNetworks []string `json:"allowed_networks"`
		Resolved        []string
		Expected        struct{ Result string }
	}
	vectors.Each(t, "entregar/url", "url", func(t *testing.T, c c) {
		allowed, err := domain.ParseAllowedNetworks(c.AllowedNetworks)
		if err != nil {
			t.Fatal(err)
		}
		if got := domain.EvaluateDestination(c.URL, c.AllowHTTP, allowed, c.Resolved); string(got) != c.Expected.Result {
			t.Fatalf("EvaluateDestination(%q) = %q, se esperaba %q", c.URL, got, c.Expected.Result)
		}
	})
}

func TestVectorDeliveryClass(t *testing.T) {
	type c struct {
		Status   *int
		Failure  *string
		Expected struct{ Class string }
	}
	vectors.Each(t, "entregar/clasificacion", "delivery-class", func(t *testing.T, c c) {
		var outcome domain.Outcome
		if c.Status != nil {
			outcome.Status = *c.Status
		}
		if c.Failure != nil {
			outcome.Failure = domain.Failure(*c.Failure)
		}
		if got := domain.Classify(outcome); string(got) != c.Expected.Class {
			t.Fatalf("Classify(%+v) = %q, se esperaba %q", outcome, got, c.Expected.Class)
		}
	})
}

func TestVectorRetries(t *testing.T) {
	type c struct {
		Attempt    int
		Now        int64
		Random     float64
		RetryAfter *string  `json:"retry_after"`
		Schedule   *[]int64 `json:"schedule"`
		MaxDelay   *int64   `json:"max_delay_seconds"`
		Jitter     *float64 `json:"jitter_ratio"`
		Expected   struct {
			Exhausted bool
			Delay     int64 `json:"delay_seconds"`
			NextAt    int64 `json:"next_at"`
		}
	}
	vectors.Each(t, "entregar/reintentos", "retry", func(t *testing.T, c c) {
		policy := domain.DefaultRetryPolicy()
		if c.Schedule != nil {
			policy.Schedule = *c.Schedule
		}
		if c.MaxDelay != nil {
			policy.MaxDelaySeconds = *c.MaxDelay
		}
		if c.Jitter != nil {
			policy.JitterRatio = *c.Jitter
		}
		if err := policy.Check(); err != nil {
			t.Fatal(err)
		}
		retryAfter := ""
		if c.RetryAfter != nil {
			retryAfter = *c.RetryAfter
		}
		got := policy.Next(c.Attempt, c.Now, c.Random, retryAfter)
		want := domain.NextAttempt{Exhausted: c.Expected.Exhausted, DelaySeconds: c.Expected.Delay, NextAt: c.Expected.NextAt}
		if got != want {
			t.Fatalf("Next = %+v, se esperaba %+v", got, want)
		}
	})
}

func TestVectorHealth(t *testing.T) {
	type c struct {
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
		Expected struct {
			Summary struct {
				Failures     int
				FailingSince *int64 `json:"failing_since"`
				Gone         bool
			}
			Health struct {
				Status string
				Reason *string
			}
		}
	}
	vectors.Each(t, "entregar/salud", "endpoint-health", func(t *testing.T, c c) {
		attempts := make([]domain.Attempt, len(c.Attempts))
		for i, each := range c.Attempts {
			attempts[i] = domain.Attempt{At: each.At, Class: domain.Class(each.Class)}
		}
		summary := domain.SummarizeFailures(attempts, c.Since)
		want := domain.FailureSummary{Failures: c.Expected.Summary.Failures, Gone: c.Expected.Summary.Gone}
		if c.Expected.Summary.FailingSince != nil {
			want.FailingSince = *c.Expected.Summary.FailingSince
		}
		if (c.Expected.Summary.FailingSince == nil) != (summary.Failures == 0) {
			t.Fatalf("el resumen tiene %d fallos y el vector dice failing_since = %v", summary.Failures, c.Expected.Summary.FailingSince)
		}
		if summary != want {
			t.Fatalf("SummarizeFailures = %+v, se esperaba %+v", summary, want)
		}

		policy := domain.DefaultHealthPolicy()
		if c.Policy != nil && c.Policy.Window != nil {
			policy.WindowSeconds = *c.Policy.Window
		}
		if c.Policy != nil && c.Policy.MinFailures != nil {
			policy.MinFailures = *c.Policy.MinFailures
		}
		if err := policy.Check(); err != nil {
			t.Fatal(err)
		}
		health := policy.Of(summary, c.Now)
		wantHealth := domain.Health{Status: domain.HealthStatus(c.Expected.Health.Status)}
		if c.Expected.Health.Reason != nil {
			wantHealth.Reason = domain.HealthReason(*c.Expected.Health.Reason)
		}
		if health != wantHealth {
			t.Fatalf("Of = %+v, se esperaba %+v", health, wantHealth)
		}
	})
}

func TestVectorEventTypes(t *testing.T) {
	type c struct {
		Type     string
		Patterns *[]string
		Expected struct {
			ValidType     bool    `json:"valid_type"`
			ValidPatterns *[]bool `json:"valid_patterns"`
			Subscribed    *bool
		}
	}
	vectors.Each(t, "entregar/tipos", "event-match", func(t *testing.T, c c) {
		if got := domain.IsEventType(c.Type); got != c.Expected.ValidType {
			t.Fatalf("IsEventType(%q) = %v", c.Type, got)
		}
		var patterns []string
		if c.Patterns != nil {
			patterns = append([]string{}, *c.Patterns...)
			valid := make([]bool, len(patterns))
			for i, pattern := range patterns {
				valid[i] = domain.IsEventPattern(pattern)
			}
			if c.Expected.ValidPatterns == nil || !reflect.DeepEqual(valid, *c.Expected.ValidPatterns) {
				t.Fatalf("IsEventPattern de %q = %v, se esperaba %v", patterns, valid, c.Expected.ValidPatterns)
			}
		}
		subscribed, err := domain.Subscribes(patterns, c.Type)
		switch {
		case c.Expected.Subscribed == nil && err == nil:
			t.Fatalf("Subscribes(%q, %q) = %v, se esperaba un error", patterns, c.Type, subscribed)
		case c.Expected.Subscribed != nil && (err != nil || subscribed != *c.Expected.Subscribed):
			t.Fatalf("Subscribes(%q, %q) = %v, %v; se esperaba %v", patterns, c.Type, subscribed, err, *c.Expected.Subscribed)
		}
	})
}
