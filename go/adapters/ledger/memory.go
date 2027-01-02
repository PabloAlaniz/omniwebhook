// Package ledger tiene registros de entregas.
package ledger

import (
	"context"
	"sync"

	"github.com/PabloAlaniz/omniwebhook/go/application"
	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

// Memory es un registro de entregas en memoria: sirve para pruebas y para
// un proceso solo que no necesita conservarlo.
type Memory struct {
	mu       sync.Mutex
	attempts []application.AttemptRecord
}

// NewMemory arma un registro vacío.
func NewMemory() *Memory { return &Memory{} }

// Record guarda un intento que ya terminó.
func (m *Memory) Record(_ context.Context, attempt application.AttemptRecord) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.attempts = append(m.attempts, attempt)
	return nil
}

// Attempts son los intentos de un mensaje hacia un destino, en el orden en
// que se registraron.
func (m *Memory) Attempts(messageID, endpointID string) []application.AttemptRecord {
	m.mu.Lock()
	defer m.mu.Unlock()
	var found []application.AttemptRecord
	for _, attempt := range m.attempts {
		if attempt.MessageID == messageID && attempt.EndpointID == endpointID {
			found = append(found, attempt)
		}
	}
	return found
}

// FailuresOf es el resumen de fallos del destino: los intentos de since (en
// segundos) en adelante que son posteriores a su última entrega.
func (m *Memory) FailuresOf(endpointID string, since int64) domain.FailureSummary {
	m.mu.Lock()
	defer m.mu.Unlock()
	var summary domain.FailureSummary
	for _, attempt := range m.attempts {
		if attempt.EndpointID == endpointID && attempt.At >= since {
			summary = summary.With(domain.Attempt{At: attempt.At, Class: attempt.Class})
		}
	}
	return summary
}
