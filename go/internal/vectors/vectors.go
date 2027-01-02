// Package vectors lee los vectores de conformidad de la especificación, que
// están en spec/vectors, fuera del módulo. Sólo lo usan los tests.
package vectors

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

// Each corre una prueba por cada caso del vector, como «entregar/url». Cada
// caso se lee en un valor nuevo del tipo C.
func Each[C any](t *testing.T, id, kind string, run func(t *testing.T, c C)) {
	t.Helper()
	_, here, _, _ := runtime.Caller(0)
	path := filepath.Join(filepath.Dir(here), "..", "..", "..", "spec", "vectors", filepath.FromSlash(id)+".json")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("no se pudo leer el vector: %v", err)
	}
	var file struct {
		Spec  string `json:"spec"`
		ID    string `json:"id"`
		Kind  string `json:"kind"`
		Cases []json.RawMessage
	}
	if err := json.Unmarshal(raw, &file); err != nil {
		t.Fatalf("el vector no es JSON: %v", err)
	}
	if file.ID != id || file.Kind != kind || len(file.Cases) == 0 {
		t.Fatalf("el vector es %q de tipo %q con %d casos; se esperaba %q de tipo %q", file.ID, file.Kind, len(file.Cases), id, kind)
	}
	for _, each := range file.Cases {
		var name struct{ Name string }
		var c C
		if err := json.Unmarshal(each, &name); err != nil {
			t.Fatalf("un caso no se pudo leer: %v", err)
		}
		if err := json.Unmarshal(each, &c); err != nil {
			t.Fatalf("el caso %q no se pudo leer: %v", name.Name, err)
		}
		t.Run(name.Name, func(t *testing.T) { run(t, c) })
	}
}

// Spec es la versión de la especificación, como está en spec/VERSION.
func Spec(t *testing.T) string {
	t.Helper()
	_, here, _, _ := runtime.Caller(0)
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(here), "..", "..", "..", "spec", "VERSION"))
	if err != nil {
		t.Fatalf("no se pudo leer la versión de la especificación: %v", err)
	}
	return string(raw)
}

// ReleaseVersion es la versión de los paquetes, como está en el manifiesto
// del circuito de publicación.
func ReleaseVersion(t *testing.T) string {
	t.Helper()
	_, here, _, _ := runtime.Caller(0)
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(here), "..", "..", "..", ".release-please-manifest.json"))
	if err != nil {
		t.Fatalf("no se pudo leer el manifiesto de versiones: %v", err)
	}
	var manifest map[string]string
	if err := json.Unmarshal(raw, &manifest); err != nil {
		t.Fatalf("el manifiesto de versiones no es JSON: %v", err)
	}
	return manifest["."]
}
