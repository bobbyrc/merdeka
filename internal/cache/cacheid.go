package cache

import (
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

const maxContentHashBytes int64 = 52428800 // 50 MiB

// filenameHashSuffixes matches NameTools::getCacheId in Skyscraper (case-sensitive QFileInfo::suffix).
var filenameHashSuffixes = map[string]bool{
	"uae":     true,
	"cue":     true,
	"conf":    true,
	"sh":      true,
	"svm":     true,
	"scummvm": true,
	"mds":     true,
	"zip":     true,
	"7z":      true,
	"gdi":     true,
	"ml":      true,
	"bat":     true,
	"au3":     true,
	"po":      true,
	"dsk":     true,
	"nib":     true,
}

// ComputeCacheID returns the 40-character lowercase SHA-1 cache ID for a ROM file,
// matching Skyscraper's NameTools::getCacheId semantics.
func ComputeCacheID(filePath string) (string, error) {
	stat, err := os.Stat(filePath)
	if err != nil {
		return "", err
	}
	if stat.IsDir() {
		return "", fmt.Errorf("cache: %q is a directory", filePath)
	}

	base := filepath.Base(filePath)
	suffix := qtSuffix(base)

	if filenameHashSuffixes[suffix] || stat.Size() > maxContentHashBytes || stat.Size() == 0 {
		sum := sha1.Sum([]byte(base))
		return hex.EncodeToString(sum[:]), nil
	}

	f, err := os.Open(filePath)
	if err != nil {
		return "", err
	}
	defer f.Close()

	h := sha1.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// qtSuffix returns the substring after the last '.' in fileName, matching QFileInfo::suffix().
func qtSuffix(fileName string) string {
	idx := strings.LastIndexByte(fileName, '.')
	if idx < 0 || idx+1 >= len(fileName) {
		return ""
	}
	return fileName[idx+1:]
}
