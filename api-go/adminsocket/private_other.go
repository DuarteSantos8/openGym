//go:build !unix

package adminsocket

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
)

// processUID is the JS fallback for platforms without getuid, so the default socket directory
// has the same name everywhere one server runs.
func processUID() string { return "u" }

// privateDir creates the directory 0700, or checks the one there is a directory. Windows has no
// Unix owner or mode bits to check, and keeps the rest.
func privateDir(dir string) error {
	if err := os.Mkdir(dir, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return err
	}
	st, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if !st.IsDir() || st.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("%s is not a directory", dir)
	}
	return nil
}
