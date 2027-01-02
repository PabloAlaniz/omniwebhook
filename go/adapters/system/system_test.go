package system_test

import (
	"testing"
	"time"

	"github.com/PabloAlaniz/omniwebhook/go/adapters/system"
)

func TestTheClockIsInSeconds(t *testing.T) {
	before := time.Now().Unix()

	if got := (system.Clock{}).Now(); got < before || got > before+5 {
		t.Fatalf("Now = %d, ahora es %d", got, before)
	}
}

func TestTheTimerOnlyGoesForward(t *testing.T) {
	timer := system.NewTimer()

	first := timer.NowMs()
	time.Sleep(5 * time.Millisecond)

	if second := timer.NowMs(); first < 0 || second < first+4 {
		t.Fatalf("NowMs fue %d y después %d", first, second)
	}
}

func TestRandomIsBetweenZeroAndOne(t *testing.T) {
	for range 1000 {
		if got := (system.Random{}).Next(); got < 0 || got >= 1 {
			t.Fatalf("Next = %v", got)
		}
	}
}
