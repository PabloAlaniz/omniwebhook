package domain

// Attempt es lo que hace falta saber de un intento para la salud de un destino.
type Attempt struct {
	// At es cuándo empezó el intento, en segundos.
	At int64
	// Class es la clase del resultado.
	Class Class
}

// FailureSummary son los fallos de un destino desde su última entrega
// (sección 8.5). El valor cero es el de un destino sin fallos.
type FailureSummary struct {
	// Failures es cuántos intentos fallaron desde la última entrega.
	Failures int
	// FailingSince es el menor At entre ellos. Sólo cuenta si Failures es
	// mayor que cero.
	FailingSince int64
	// Gone dice si alguno fue un 410.
	Gone bool
}

// SummarizeFailures es el resumen de fallos de un destino a partir de sus
// intentos, en el orden en que se registraron. Sólo cuentan los de since en
// adelante y posteriores a la última entrega.
func SummarizeFailures(attempts []Attempt, since int64) FailureSummary {
	var summary FailureSummary
	for _, attempt := range attempts {
		if attempt.At >= since {
			summary = summary.With(attempt)
		}
	}
	return summary
}

// With es el resumen con un intento más. Sirve para llevar la cuenta sin
// guardar los intentos.
func (s FailureSummary) With(attempt Attempt) FailureSummary {
	if attempt.Class == Delivered {
		return FailureSummary{}
	}
	if s.Failures == 0 || attempt.At < s.FailingSince {
		s.FailingSince = attempt.At
	}
	s.Failures++
	s.Gone = s.Gone || attempt.Class == Gone
	return s
}

// HealthPolicy dice cuándo dar por caído un destino (sección 8.5). Hacen
// falta las dos condiciones: muchos fallos en un rato son una caída que se
// recupera, y un fallo aislado hace una semana no dice nada.
type HealthPolicy struct {
	// WindowSeconds es cuánto tiene que llevar fallando, en segundos.
	WindowSeconds int64
	// MinFailures es cuántos fallos hacen falta, como mínimo.
	MinFailures int
}

// DefaultHealthPolicy es la de la sección 8.5: cinco fallos y cinco días.
func DefaultHealthPolicy() HealthPolicy {
	return HealthPolicy{WindowSeconds: 432000, MinFailures: 5}
}

// Check comprueba una política al configurarla. Devuelve un ConfigurationError.
func (p HealthPolicy) Check() error {
	if p.WindowSeconds <= 0 {
		return Misconfigured("WindowSeconds tiene que ser un entero mayor que cero")
	}
	if p.MinFailures <= 0 {
		return Misconfigured("MinFailures tiene que ser un entero mayor que cero")
	}
	return nil
}

// HealthStatus es la salud de un destino.
type HealthStatus string

// Los estados de salud de un destino.
const (
	// Healthy: no falló desde su última entrega.
	Healthy HealthStatus = "healthy"
	// Failing: viene fallando pero todavía no alcanza para darlo por caído.
	Failing HealthStatus = "failing"
	// Disabled: conviene deshabilitarlo.
	Disabled HealthStatus = "disabled"
)

// HealthReason dice por qué conviene deshabilitar un destino.
type HealthReason string

// Los motivos para deshabilitar un destino.
const (
	// ReasonGone: respondió 410.
	ReasonGone HealthReason = "gone"
	// ReasonFailing: juntó la cantidad de fallos y el tiempo de la política.
	ReasonFailing HealthReason = "failing"
)

// Health es la salud de un destino y, si es Disabled, el motivo.
type Health struct {
	Status HealthStatus
	// Reason está vacío salvo con Disabled.
	Reason HealthReason
}

// Of es la salud de un destino con ese resumen de fallos a la hora now, en
// segundos.
func (p HealthPolicy) Of(summary FailureSummary, now int64) Health {
	switch {
	case summary.Gone:
		return Health{Status: Disabled, Reason: ReasonGone}
	case summary.Failures == 0:
		return Health{Status: Healthy}
	case summary.Failures >= p.MinFailures && now-summary.FailingSince >= p.WindowSeconds:
		return Health{Status: Disabled, Reason: ReasonFailing}
	}
	return Health{Status: Failing}
}
