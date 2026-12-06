package discovery

import (
	"os"
	"os/user"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
)

// DriveInfo describes a removable or external mount point discovered on the host.
type DriveInfo struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

var darwinExcludedVolumeSubstrings = []string{
	"Recovery",
	"Preboot",
	"VM",
	"Time Machine",
	".timemachine",
}

// ListDrives enumerates readable external/removable drive mount points for the
// current operating system. It never fails or panics if mount roots do not exist.
func ListDrives() []DriveInfo {
	switch runtime.GOOS {
	case "darwin":
		return listDarwinDrives("/Volumes")
	case "linux":
		return listLinuxDrives(linuxMountRoots(currentUsername()))
	default:
		return []DriveInfo{}
	}
}

func currentUsername() string {
	if u, err := user.Current(); err == nil && u != nil && u.Username != "" {
		return u.Username
	}
	return os.Getenv("USER")
}

func linuxMountRoots(username string) []string {
	var roots []string
	if username != "" {
		roots = append(roots,
			filepath.Join("/media", username),
			filepath.Join("/run/media", username),
		)
	}
	roots = append(roots, "/mnt")
	return roots
}

func listDarwinDrives(volumesDir string) []DriveInfo {
	entries, err := os.ReadDir(volumesDir)
	if err != nil {
		return []DriveInfo{}
	}

	drives := make([]DriveInfo, 0, len(entries))
	for _, entry := range entries {
		name := entry.Name()
		if name == "" || strings.HasPrefix(name, ".") {
			continue
		}
		if isExcludedDarwinVolumeName(name) {
			continue
		}

		fullPath := filepath.Join(volumesDir, name)
		if isSymlinkToRoot(fullPath) {
			continue
		}
		if !isReadableDir(fullPath) {
			continue
		}

		drives = append(drives, DriveInfo{
			Name: name,
			Path: fullPath,
		})
	}

	sortDrives(drives)
	return drives
}

func listLinuxDrives(roots []string) []DriveInfo {
	seen := make(map[string]struct{})
	drives := make([]DriveInfo, 0)

	for _, root := range roots {
		entries, err := os.ReadDir(root)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			name := entry.Name()
			if name == "" || strings.HasPrefix(name, ".") {
				continue
			}

			fullPath := filepath.Clean(filepath.Join(root, name))
			if _, ok := seen[fullPath]; ok {
				continue
			}
			if !isReadableDir(fullPath) {
				continue
			}

			seen[fullPath] = struct{}{}
			drives = append(drives, DriveInfo{
				Name: name,
				Path: fullPath,
			})
		}
	}

	sortDrives(drives)
	return drives
}

func isExcludedDarwinVolumeName(name string) bool {
	for _, sub := range darwinExcludedVolumeSubstrings {
		if strings.Contains(name, sub) {
			return true
		}
	}
	return false
}

func isSymlinkToRoot(path string) bool {
	info, err := os.Lstat(path)
	if err != nil || info.Mode()&os.ModeSymlink == 0 {
		return false
	}
	if target, err := os.Readlink(path); err == nil && filepath.Clean(target) == "/" {
		return true
	}
	if resolved, err := filepath.EvalSymlinks(path); err == nil && filepath.Clean(resolved) == "/" {
		return true
	}
	return false
}

func isReadableDir(path string) bool {
	info, err := os.Stat(path)
	if err != nil || !info.IsDir() {
		return false
	}
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	_ = f.Close()
	return true
}

func sortDrives(drives []DriveInfo) {
	sort.Slice(drives, func(i, j int) bool {
		li := strings.ToLower(drives[i].Name)
		lj := strings.ToLower(drives[j].Name)
		if li != lj {
			return li < lj
		}
		if drives[i].Name != drives[j].Name {
			return drives[i].Name < drives[j].Name
		}
		return drives[i].Path < drives[j].Path
	})
}
