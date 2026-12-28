// The runner is the only HTTP server in the project. Every language container
// runs it in front of that language's program, so each program stays a plain
// "read n, print the next number" and no language is timed on its web server.
package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Far more than any answer needs. A program that prints without end is stopped
// here, before it fills the machine's memory.
const maxOutput = 1 << 20

var (
	integer    = regexp.MustCompile(`-?\d+`)
	errTooMuch = errors.New("it printed more than 1 MB")
)

// output keeps what a program prints, up to maxOutput. The buffer is not
// embedded: io.Copy would find its ReadFrom and go around the limit.
type output struct {
	kept bytes.Buffer
	full bool
}

func (o *output) Write(p []byte) (int, error) {
	if o.kept.Len()+len(p) > maxOutput {
		o.full = true
		return 0, errTooMuch // closes the pipe, which ends the program
	}
	return o.kept.Write(p)
}

// run gives the program n and returns the last integer it prints.
func run(ctx context.Context, command, digits string) (answer []byte, took time.Duration, err error) {
	var stdout, stderr output
	cmd := exec.CommandContext(ctx, "/bin/sh", "-c", command)
	cmd.Env = append(os.Environ(), "N="+digits)
	cmd.Stdin = strings.NewReader(digits + "\n")
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	// Run it in its own process group, so a timeout takes down everything it started.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = time.Second

	started := time.Now()
	err = cmd.Run()
	took = time.Since(started)
	if cmd.Process != nil {
		sweep(cmd.Process.Pid)
	}

	if stdout.full || stderr.full {
		err = errTooMuch
	}
	if err != nil {
		log.Printf("n=%s: %v %s", digits, err, strings.TrimSpace(stderr.kept.String()))
		return nil, took, err
	}
	// Whatever the program prints, the last integer is its answer.
	found := integer.FindAll(stdout.kept.Bytes(), -1)
	if len(found) == 0 {
		log.Printf("n=%s: no number in the output %s", digits, strings.TrimSpace(stderr.kept.String()))
		return nil, took, errors.New("it printed no number")
	}
	return found[len(found)-1], took, nil
}

// sweep ends whatever the program left running. The runner is the container's
// first process, so it also has to collect those processes once they are dead.
func sweep(group int) {
	syscall.Kill(-group, syscall.SIGKILL)
	for {
		if _, err := syscall.Wait4(-group, nil, 0, nil); err != nil && err != syscall.EINTR {
			return
		}
	}
}

func handler(command string, timeout time.Duration) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// The client asks this to see which languages are up. Nothing runs.
		if r.Method == http.MethodHead {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		n, err := strconv.ParseUint(r.URL.Query().Get("n"), 10, 32)
		if err != nil || n == 0 {
			http.Error(w, "need ?n=<positive integer>", http.StatusBadRequest)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), timeout)
		defer cancel()
		answer, took, err := run(ctx, command, strconv.FormatUint(n, 10))
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			http.Error(w, fmt.Sprintf("%s: took longer than %v", command, timeout), http.StatusGatewayTimeout)
			return
		}
		if err != nil {
			http.Error(w, fmt.Sprintf("%s: %v", command, err), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/plain")
		w.Header().Set("Server-Timing", fmt.Sprintf("run;dur=%.2f", took.Seconds()*1000))
		w.Write(answer)
	}
}

func main() {
	command := os.Getenv("STEP_CMD")
	timeout := 10 * time.Second
	if seconds, err := strconv.Atoi(os.Getenv("STEP_TIMEOUT")); err == nil && seconds > 0 {
		timeout = time.Duration(seconds) * time.Second
	}
	http.HandleFunc("GET /", handler(command, timeout))
	log.Printf("running %q for every request on :8000", command)
	log.Fatal(http.ListenAndServe(":8000", nil))
}
