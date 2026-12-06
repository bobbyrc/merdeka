package services

import (
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"github.com/bobbyrc/merdeka/internal/configini"
	"github.com/bobbyrc/merdeka/internal/skyscraper"
	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	cacheMediaPrefix    = "/media/cache/"
	resourceMediaPrefix = "/media/resource/"
)

type mediaPathResolver interface {
	Folders() skyscraper.Folders
	EffectivePathsForPlatform(platform string) (configini.EffectivePlatformPaths, error)
}

// NewMediaMiddleware returns an HTTP middleware that serves Skyscraper cached media
// under /media/cache/<platform>/<relpath...> and resource files under
// /media/resource/<relpath...> with strict path-traversal protection and byte-range support.
func NewMediaMiddleware(sys *SystemService) application.Middleware {
	return newMediaMiddleware(sys)
}

func newMediaMiddleware(resolver mediaPathResolver) application.Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if resolver == nil {
				next.ServeHTTP(w, r)
				return
			}

			switch {
			case strings.HasPrefix(r.URL.Path, cacheMediaPrefix):
				if r.Method != http.MethodGet && r.Method != http.MethodHead {
					http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
					return
				}
				rest, ok := extractMediaSubpath(r, cacheMediaPrefix)
				if !ok {
					http.Error(w, "invalid media path", http.StatusBadRequest)
					return
				}
				platform, relPath, hasSlash := strings.Cut(rest, "/")
				if platform == "." || platform == ".." || strings.ContainsAny(platform, "/\\\x00") {
					http.Error(w, "forbidden", http.StatusForbidden)
					return
				}
				if !hasSlash || platform == "" || relPath == "" {
					http.NotFound(w, r)
					return
				}

				eff, err := resolver.EffectivePathsForPlatform(platform)
				if err != nil || strings.TrimSpace(eff.CacheFolder) == "" {
					http.NotFound(w, r)
					return
				}
				serveScopedMedia(w, r, eff.CacheFolder, relPath)

			case strings.HasPrefix(r.URL.Path, resourceMediaPrefix):
				if r.Method != http.MethodGet && r.Method != http.MethodHead {
					http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
					return
				}
				relPath, ok := extractMediaSubpath(r, resourceMediaPrefix)
				if !ok {
					http.Error(w, "invalid media path", http.StatusBadRequest)
					return
				}
				if relPath == "" {
					http.NotFound(w, r)
					return
				}

				resRoot := resolver.Folders().Resource
				if strings.TrimSpace(resRoot) == "" {
					http.NotFound(w, r)
					return
				}
				serveScopedMedia(w, r, resRoot, relPath)

			default:
				next.ServeHTTP(w, r)
			}
		})
	}
}

func extractMediaSubpath(r *http.Request, prefix string) (string, bool) {
	if r.URL.RawPath != "" && strings.HasPrefix(r.URL.RawPath, prefix) {
		rawRest := strings.TrimPrefix(r.URL.RawPath, prefix)
		unescaped, err := url.PathUnescape(rawRest)
		if err != nil {
			return "", false
		}
		return unescaped, true
	}
	return strings.TrimPrefix(r.URL.Path, prefix), true
}

func serveScopedMedia(w http.ResponseWriter, r *http.Request, rootDir string, relPath string) {
	targetPath, status, err := resolveSafeMediaFile(rootDir, relPath)
	if err != nil {
		if status == http.StatusForbidden {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		http.NotFound(w, r)
		return
	}

	f, err := os.Open(targetPath)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()

	info, err := f.Stat()
	if err != nil || info.IsDir() {
		http.NotFound(w, r)
		return
	}

	contentType, err := detectMediaContentType(info.Name(), f)
	if err != nil {
		http.Error(w, "failed to read media", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeContent(w, r, info.Name(), info.ModTime(), f)
}

func resolveSafeMediaFile(rootDir string, relPath string) (string, int, error) {
	if strings.ContainsRune(relPath, 0) {
		return "", http.StatusForbidden, errors.New("null byte in path")
	}
	if strings.HasPrefix(relPath, "/") || strings.HasPrefix(relPath, "\\") || filepath.IsAbs(relPath) {
		return "", http.StatusForbidden, errors.New("absolute path not allowed")
	}

	segments := strings.FieldsFunc(relPath, func(r rune) bool {
		return r == '/' || r == '\\'
	})
	for _, seg := range segments {
		if seg == ".." {
			return "", http.StatusForbidden, errors.New("path traversal not allowed")
		}
	}

	cleaned := filepath.Clean(filepath.FromSlash(relPath))
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, ".."+string(filepath.Separator)) || filepath.IsAbs(cleaned) {
		return "", http.StatusForbidden, errors.New("invalid relative path")
	}

	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return "", http.StatusNotFound, err
	}
	absTarget := filepath.Join(absRoot, cleaned)

	rel, err := filepath.Rel(absRoot, absTarget)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", http.StatusForbidden, errors.New("escapes root directory")
	}

	evalRoot, err := filepath.EvalSymlinks(absRoot)
	if err != nil {
		return "", http.StatusNotFound, err
	}
	evalTarget, err := filepath.EvalSymlinks(absTarget)
	if err != nil {
		return "", http.StatusNotFound, err
	}

	evalRel, err := filepath.Rel(evalRoot, evalTarget)
	if err != nil || evalRel == "." || evalRel == ".." || strings.HasPrefix(evalRel, ".."+string(filepath.Separator)) {
		return "", http.StatusForbidden, errors.New("symlink escapes root directory")
	}

	info, err := os.Stat(evalTarget)
	if err != nil || info.IsDir() {
		return "", http.StatusNotFound, errors.New("file not found")
	}

	return evalTarget, 0, nil
}

func detectMediaContentType(filename string, f *os.File) (string, error) {
	switch strings.ToLower(filepath.Ext(filename)) {
	case ".mp4":
		return "video/mp4", nil
	case ".mkv":
		return "video/x-matroska", nil
	case ".webm":
		return "video/webm", nil
	case ".pdf":
		return "application/pdf", nil
	case ".svg":
		return "image/svg+xml", nil
	}

	var buf [512]byte
	n, err := io.ReadFull(f, buf[:])
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return "", err
	}
	contentType := http.DetectContentType(buf[:n])
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	return contentType, nil
}
