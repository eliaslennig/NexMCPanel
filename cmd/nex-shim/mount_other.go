//go:build !linux

package main

import "errors"

func mountOverlay(dir string) (func(), error) {
	return nil, errors.New("nex-shim: containers require Linux")
}
