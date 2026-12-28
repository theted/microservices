package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

func ask(command, query string, timeout time.Duration) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	handler(command, timeout)(w, httptest.NewRequest("GET", "/"+query, nil))
	return w
}

func TestAnswers(t *testing.T) {
	for _, test := range []struct{ name, command, want string }{
		{"stdin", `read n; echo $((3 * n + 1))`, "82"},
		{"$N", `echo $((3 * N + 1))`, "82"},
		{"the last integer counts", `echo "READY 64K. ? 82"`, "82"},
		{"a wrong answer is the client's business", `echo -5`, "-5"},
	} {
		w := ask(test.command, "?n=27", 5*time.Second)
		if w.Code != http.StatusOK || w.Body.String() != test.want {
			t.Errorf("%s: got %d %q, want %q", test.name, w.Code, w.Body, test.want)
		}
		if timing := w.Header().Get("Server-Timing"); !regexp.MustCompile(`^run;dur=\d+\.\d\d$`).MatchString(timing) {
			t.Errorf("%s: Server-Timing is %q", test.name, timing)
		}
	}
}

func TestJunkIsRefused(t *testing.T) {
	for _, query := range []string{"", "?n=", "?n=0", "?n=-1", "?n=banana", "?n=1.5", "?n=4294967296", "?n=1;id"} {
		if w := ask("echo 1", query, time.Second); w.Code != http.StatusBadRequest {
			t.Errorf("%q: got %d, want 400", query, w.Code)
		}
	}
}

func TestHeadRunsNothing(t *testing.T) {
	file := filepath.Join(t.TempDir(), "ran")
	w := httptest.NewRecorder()
	handler("touch "+file, time.Second)(w, httptest.NewRequest("HEAD", "/?n=27", nil))
	if w.Code != http.StatusNoContent {
		t.Errorf("got %d, want 204", w.Code)
	}
	if _, err := os.Stat(file); err == nil {
		t.Error("the program ran")
	}
}

func TestFailures(t *testing.T) {
	for _, test := range []struct {
		name, command string
		code          int
		says          string
	}{
		{"a crash", "echo 82; exit 3", http.StatusInternalServerError, "exit status 3"},
		{"no number", "echo hello", http.StatusInternalServerError, "it printed no number"},
		{"endless output", "yes 12345", http.StatusInternalServerError, "more than 1 MB"},
		{"too slow", "sleep 30 | cat", http.StatusGatewayTimeout, "took longer than 500ms"},
	} {
		started := time.Now()
		w := ask(test.command, "?n=27", 500*time.Millisecond)
		if w.Code != test.code || !strings.Contains(w.Body.String(), test.says) {
			t.Errorf("%s: got %d %q, want %d %q", test.name, w.Code, w.Body, test.code, test.says)
		}
		if took := time.Since(started); took > 3*time.Second {
			t.Errorf("%s: took %v", test.name, took)
		}
	}
}

// A program that leaves something running in the background must not leave it
// running for good.
func TestNothingIsLeftBehind(t *testing.T) {
	file := filepath.Join(t.TempDir(), "late")
	command := "(sleep 1; touch " + file + ") >/dev/null 2>&1 & echo 82"
	if w := ask(command, "?n=27", 5*time.Second); w.Body.String() != "82" {
		t.Fatalf("got %d %q", w.Code, w.Body)
	}
	time.Sleep(1500 * time.Millisecond)
	if _, err := os.Stat(file); err == nil {
		t.Error("the background process outlived its request")
	}
}
