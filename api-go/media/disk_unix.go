//go:build !windows

package media

import "syscall"

// freeBytes is the free space left on the filesystem holding p. ok is false for a filesystem that
// cannot say: no floor rather than refusing every upload.
func freeBytes(p string) (int64, bool) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(p, &st); err != nil {
		return 0, false
	}
	return int64(st.Bavail) * int64(st.Bsize), true
}
