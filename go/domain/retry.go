package domain

import (
	"math"
	"strconv"
	"strings"
	"time"
)

// RetryPolicy es la política de reintentos (sección 8.3). Es un dato.
type RetryPolicy struct {
	// Schedule son las esperas entre un intento y el siguiente, en segundos.
	// Hay un intento más que esperas: con una lista vacía hay uno solo.
	Schedule []int64
	// MaxDelaySeconds es el tope de cada espera antes de sumarle la
	// variación, también cuando el destino pide más con retry-after.
	MaxDelaySeconds int64
	// JitterRatio es la variación al azar que se le suma a cada espera, como
	// fracción de ella.
	JitterRatio float64
}

// DefaultRetryPolicy es la política de la sección 8.3: diez intentos, un
// día de tope y hasta un 10 % de variación.
func DefaultRetryPolicy() RetryPolicy {
	return RetryPolicy{
		Schedule:        []int64{5, 300, 1800, 7200, 18000, 36000, 50400, 72000, 86400},
		MaxDelaySeconds: 86400,
		JitterRatio:     0.1,
	}
}

// Check comprueba una política al configurarla, para no descubrir el error
// en un reintento. Devuelve un ConfigurationError.
func (p RetryPolicy) Check() error {
	for _, delay := range p.Schedule {
		if delay < 0 {
			return Misconfigured("Schedule tiene que ser una lista de enteros no negativos")
		}
	}
	if p.MaxDelaySeconds <= 0 {
		return Misconfigured("MaxDelaySeconds tiene que ser un entero mayor que cero")
	}
	if !(p.JitterRatio >= 0) || math.IsInf(p.JitterRatio, 1) {
		return Misconfigured("JitterRatio tiene que ser un número finito no negativo")
	}
	return nil
}

// NextAttempt es el próximo intento: no queda ninguno, o cuánto hay que
// esperar y en qué momento corresponde.
type NextAttempt struct {
	// Exhausted dice que no hay más intentos. Los otros campos quedan en cero.
	Exhausted bool
	// DelaySeconds es la espera, en segundos.
	DelaySeconds int64
	// NextAt es cuándo corresponde, en segundos desde la época Unix.
	NextAt int64
}

// Next dice cuándo corresponde el próximo intento después del intento
// número attempt (el primero es el 1), que falló y se puede reintentar. now
// es la hora actual en segundos, random un número en [0, 1) y retryAfter el
// valor de la cabecera de ese nombre, vacío si no vino.
func (p RetryPolicy) Next(attempt int, now int64, random float64, retryAfter string) NextAttempt {
	if attempt < 1 || attempt > len(p.Schedule) {
		return NextAttempt{Exhausted: true}
	}
	delay := p.Schedule[attempt-1]
	if requested, ok := RetryAfterSeconds(retryAfter, now); ok && requested > delay {
		delay = requested
	}
	delay = min(delay, p.MaxDelaySeconds)
	delay += int64(math.Floor(float64(delay) * p.JitterRatio * random))
	return NextAttempt{DelaySeconds: delay, NextAt: now + delay}
}

// RetryAfterSeconds son los segundos que pide retry-after: un entero de
// segundos, o una fecha HTTP como «Sun, 06 Nov 1994 08:49:37 GMT». El
// segundo valor es falso si falta, no se entiende o ya pasó.
func RetryAfterSeconds(value string, now int64) (int64, bool) {
	if value == "" {
		return 0, false
	}
	if strings.TrimLeft(value, "0123456789") == "" {
		seconds, err := strconv.ParseInt(value, 10, 64)
		if err != nil {
			// Tantos dígitos que no entran: pide más que cualquier tope.
			return math.MaxInt64, true
		}
		return seconds, true
	}
	at, ok := parseHTTPDate(value)
	if !ok || at < now {
		return 0, false
	}
	return at - now, true
}

const (
	weekdays = "Mon Tue Wed Thu Fri Sat Sun"
	months   = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec"
)

// parseHTTPDate lee una fecha con la forma exacta «Sun, 06 Nov 1994 08:49:37
// GMT» y devuelve su época Unix. El día de la semana tiene que ser uno, pero
// no se comprueba que sea el de la fecha. Una fecha que no existe, como un 31
// de febrero o una hora 25, no se acepta.
func parseHTTPDate(text string) (int64, bool) {
	// «Sun, 06 Nov 1994 08:49:37 GMT»: 29 caracteres, con los separadores fijos.
	if len(text) != 29 || text[3:5] != ", " || text[7] != ' ' || text[11] != ' ' || text[16] != ' ' ||
		text[19] != ':' || text[22] != ':' || text[25:] != " GMT" {
		return 0, false
	}
	weekday, month := strings.Index(weekdays, text[:3]), strings.Index(months, text[8:11])
	if weekday%4 != 0 || month%4 != 0 || strings.Contains(text[:3], " ") || strings.Contains(text[8:11], " ") {
		return 0, false
	}
	var parts [5]int
	for i, digits := range []string{text[5:7], text[12:16], text[17:19], text[20:22], text[23:25]} {
		if strings.TrimLeft(digits, "0123456789") != "" {
			return 0, false
		}
		parts[i], _ = strconv.Atoi(digits)
	}
	day, year, hour, minute, second := parts[0], parts[1], parts[2], parts[3], parts[4]
	at := time.Date(year, time.Month(month/4+1), day, hour, minute, second, 0, time.UTC)
	// time.Date acomoda lo que se pasa de rango: si cambió algo, la fecha no existe.
	if at.Day() != day || at.Hour() != hour || at.Minute() != minute || at.Second() != second {
		return 0, false
	}
	return at.Unix(), true
}
