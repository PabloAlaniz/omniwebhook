package ids_test

import (
	"regexp"
	"testing"

	"github.com/PabloAlaniz/omniwebhook/go/adapters/ids"
	"github.com/PabloAlaniz/omniwebhook/go/domain"
)

var shape = regexp.MustCompile(`^msg_[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$`)

func TestAMessageIDIsNewEachTimeAndCanBeSigned(t *testing.T) {
	seen := map[string]bool{}
	for range 1000 {
		id := ids.RandomMessageID()
		if !shape.MatchString(id) || !domain.IsIdentifier(id) || seen[id] {
			t.Fatalf("RandomMessageID = %q", id)
		}
		seen[id] = true
	}
}
