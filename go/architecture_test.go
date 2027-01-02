package omniwebhook_test

import (
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

const module = "github.com/PabloAlaniz/omniwebhook/go"

// Las capas, de adentro hacia afuera, con lo que puede importar cada una del
// módulo. La decisión está en docs/adr/0001-arquitectura-en-capas.md.
var layers = []struct {
	dir     string
	allowed []string
}{
	{"domain", nil},
	{"application", []string{"domain"}},
	{"adapters", []string{"domain", "application"}},
}

// Lo que el dominio no puede tocar: entrada y salida, red, azar ni el
// contexto de un pedido. De «time» sólo usa el análisis de fechas; que no
// lee el reloj lo comprueba TestTheDomainDoesNotReadTheClock.
var notInTheDomain = []string{"os", "io", "net", "net/http", "net/url", "context", "math/rand", "math/rand/v2", "crypto/rand", "database/sql", "log", "log/slog", "syscall"}

func imports(t *testing.T, dir string, withTests bool) map[string][]string {
	t.Helper()
	found := map[string][]string{}
	err := filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || !strings.HasSuffix(path, ".go") {
			return err
		}
		if !withTests && strings.HasSuffix(path, "_test.go") {
			return nil
		}
		file, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.ImportsOnly)
		if err != nil {
			return err
		}
		for _, each := range file.Imports {
			name, _ := strconv.Unquote(each.Path.Value)
			found[path] = append(found[path], name)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return found
}

func TestDependenciesPointInwards(t *testing.T) {
	for _, layer := range layers {
		for path, names := range imports(t, layer.dir, false) {
			for _, name := range names {
				rest, own := strings.CutPrefix(name, module)
				if !own {
					continue
				}
				inner := strings.SplitN(strings.TrimPrefix(rest, "/"), "/", 2)[0]
				ok := inner == layer.dir && layer.dir == "adapters"
				for _, allowed := range layer.allowed {
					ok = ok || inner == allowed
				}
				if !ok {
					t.Errorf("%s importa %s: la capa %s sólo puede importar %v", path, name, layer.dir, layer.allowed)
				}
			}
		}
	}
}

func TestTheDomainDoesNoInputOrOutput(t *testing.T) {
	for path, names := range imports(t, "domain", false) {
		for _, name := range names {
			for _, forbidden := range notInTheDomain {
				if name == forbidden {
					t.Errorf("%s importa %s: el dominio son reglas puras", path, name)
				}
			}
		}
	}
}

func TestTheDomainDoesNotReadTheClock(t *testing.T) {
	err := filepath.WalkDir("domain", func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return err
		}
		source, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		for _, call := range []string{"time.Now(", "time.Since(", "time.Until(", "time.Sleep(", "time.After(", "time.Tick("} {
			if strings.Contains(string(source), call) {
				t.Errorf("%s usa %s): la hora llega inyectada", path, call)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

// El paquete no tiene dependencias: todo lo que importa es suyo o de la
// biblioteca estándar, también en los tests.
func TestThereAreNoExternalDependencies(t *testing.T) {
	for path, names := range imports(t, ".", true) {
		for _, name := range names {
			first := strings.SplitN(name, "/", 2)[0]
			if strings.Contains(first, ".") && !strings.HasPrefix(name, module) {
				t.Errorf("%s importa %s, que no es de la biblioteca estándar", path, name)
			}
		}
	}
	mod, err := os.ReadFile("go.mod")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(mod), "require") {
		t.Error("go.mod tiene dependencias")
	}
}
