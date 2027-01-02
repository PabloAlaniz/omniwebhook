// Package system tiene el reloj, el medidor de tiempo y el azar del sistema.
package system

import (
	"math/rand/v2"
	"time"
)

// Clock es el reloj del sistema.
type Clock struct{}

// Now es la hora actual, en segundos desde la época Unix.
func (Clock) Now() int64 { return time.Now().Unix() }

// Timer mide con el reloj monótono del sistema.
type Timer struct {
	start time.Time
}

// NewTimer arma un medidor de tiempo.
func NewTimer() Timer { return Timer{start: time.Now()} }

// NowMs son los milisegundos desde que se armó el medidor.
func (t Timer) NowMs() int64 { return time.Since(t.start).Milliseconds() }

// Random es el azar del sistema.
type Random struct{}

// Next devuelve un número en [0, 1).
func (Random) Next() float64 { return rand.Float64() }
