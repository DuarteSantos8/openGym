//go:build windows

package media

import (
	"syscall"
	"unsafe"
)

var (
	modkernel32             = syscall.NewLazyDLL("kernel32.dll")
	procGetDiskFreeSpaceExW = modkernel32.NewProc("GetDiskFreeSpaceExW")
)

// freeBytes is the free space left on the filesystem holding p. ok is false for a filesystem that
// cannot say: no floor rather than refusing every upload.
func freeBytes(p string) (int64, bool) {
	path, err := syscall.UTF16PtrFromString(p)
	if err != nil {
		return 0, false
	}
	var avail, total, free uint64
	ok, _, _ := procGetDiskFreeSpaceExW.Call(uintptr(unsafe.Pointer(path)),
		uintptr(unsafe.Pointer(&avail)), uintptr(unsafe.Pointer(&total)), uintptr(unsafe.Pointer(&free)))
	if ok == 0 {
		return 0, false
	}
	return int64(avail), true
}
