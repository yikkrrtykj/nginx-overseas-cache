//go:build !linux

package ops

import "errors"

func ReadConsole() (ConsoleReport, error) {
	return ConsoleReport{}, errors.New("host diagnostics unavailable on this platform")
}
