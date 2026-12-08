package core

import (
	"os"
	"path/filepath"
)

// SyncDir fsyncs a directory so a rename inside it is on disk. Best effort (durable.js syncDir).
func SyncDir(dir string) {
	f, err := os.Open(dir)
	if err != nil {
		return
	}
	_ = f.Sync()
	_ = f.Close()
}

// SyncFile fsyncs a file that is already written (an upload streamed to disk).
func SyncFile(file string) error {
	f, err := os.OpenFile(file, os.O_RDWR, 0)
	if err != nil {
		return err
	}
	defer f.Close()
	return f.Sync()
}

// AtomicWrite puts content at file durably: temporary file, fsync, rename, fsync of the
// directory (durable.js atomicWrite). mode 0 means the default 0644.
func AtomicWrite(file string, content []byte, mode os.FileMode) error {
	if mode == 0 {
		mode = 0o644
	}
	tmp := file + ".tmp"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, mode)
	if err != nil {
		return err
	}
	if _, err = f.Write(content); err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	_ = os.Chmod(tmp, mode) // a host filesystem that refuses chmod
	if err := os.Rename(tmp, file); err != nil {
		return err
	}
	SyncDir(filepath.Dir(file))
	return nil
}
