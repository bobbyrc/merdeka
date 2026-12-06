package services

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/bobbyrc/merdeka/internal/configini"
	"github.com/bobbyrc/merdeka/internal/skyscraper"
)

type stubMediaResolver struct {
	folders  skyscraper.Folders
	cacheDir string
}

func (s stubMediaResolver) Folders() skyscraper.Folders {
	return s.folders
}

func (s stubMediaResolver) EffectivePathsForPlatform(platform string) (configini.EffectivePlatformPaths, error) {
	return configini.EffectivePlatformPaths{
		CacheFolder: filepath.Join(s.cacheDir, platform),
	}, nil
}

func minimalPNGBytes() []byte {
	return []byte{
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
		0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
		0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
		0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
		0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
		0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
		0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
		0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
		0x42, 0x60, 0x82,
	}
}

func TestMediaMiddleware(t *testing.T) {
	root := t.TempDir()
	cacheBase := filepath.Join(root, "cache")
	resBase := filepath.Join(root, "resources")

	pngPath := filepath.Join(cacheBase, "snes", "covers", "screenscraper", "a1b2c3d4")
	if err := os.MkdirAll(filepath.Dir(pngPath), 0o755); err != nil {
		t.Fatal(err)
	}
	pngData := minimalPNGBytes()
	if err := os.WriteFile(pngPath, pngData, 0o644); err != nil {
		t.Fatal(err)
	}

	mp4Path := filepath.Join(cacheBase, "snes", "videos", "screenscraper", "clip.mp4")
	if err := os.MkdirAll(filepath.Dir(mp4Path), 0o755); err != nil {
		t.Fatal(err)
	}
	mp4Data := []byte("0123456789abcdef")
	if err := os.WriteFile(mp4Path, mp4Data, 0o644); err != nil {
		t.Fatal(err)
	}

	resSVGPath := filepath.Join(resBase, "frames", "crt.svg")
	if err := os.MkdirAll(filepath.Dir(resSVGPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(resSVGPath, []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`), 0o644); err != nil {
		t.Fatal(err)
	}

	outsideFile := filepath.Join(root, "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("top-secret"), 0o644); err != nil {
		t.Fatal(err)
	}
	symlinkEscape := filepath.Join(cacheBase, "snes", "escape-link")
	if err := os.Symlink(outsideFile, symlinkEscape); err != nil {
		t.Fatal(err)
	}

	nextCalled := false
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		nextCalled = true
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("next"))
	})

	handler := newMediaMiddleware(stubMediaResolver{
		folders:  skyscraper.Folders{Resource: resBase, Cache: cacheBase},
		cacheDir: cacheBase,
	})(next)

	t.Run("serves extensionless cached PNG with sniffed content-type", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/media/cache/snes/covers/screenscraper/a1b2c3d4", nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", rec.Code)
		}
		if got := rec.Header().Get("Content-Type"); got != "image/png" {
			t.Fatalf("expected Content-Type image/png, got %q", got)
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
			t.Fatalf("expected Cache-Control no-cache, got %q", got)
		}
		if !bytes.Equal(rec.Body.Bytes(), pngData) {
			t.Fatalf("body mismatch")
		}
	})

	t.Run("serves MP4 with video/mp4 and byte-range support", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/media/cache/snes/videos/screenscraper/clip.mp4", nil)
		req.Header.Set("Range", "bytes=0-3")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)

		if rec.Code != http.StatusPartialContent {
			t.Fatalf("expected 206, got %d", rec.Code)
		}
		if got := rec.Header().Get("Content-Type"); got != "video/mp4" {
			t.Fatalf("expected Content-Type video/mp4, got %q", got)
		}
		if got := rec.Body.String(); got != "0123" {
			t.Fatalf("expected range body %q, got %q", "0123", got)
		}
	})

	t.Run("serves resource SVG", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/media/resource/frames/crt.svg", nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", rec.Code)
		}
		if got := rec.Header().Get("Content-Type"); got != "image/svg+xml" {
			t.Fatalf("expected Content-Type image/svg+xml, got %q", got)
		}
	})

	t.Run("returns 404 on missing file or directory", func(t *testing.T) {
		for _, target := range []string{
			"/media/cache/snes/covers/screenscraper/does-not-exist",
			"/media/cache/snes/covers",
			"/media/resource/missing.png",
		} {
			req := httptest.NewRequest(http.MethodGet, target, nil)
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)

			if rec.Code != http.StatusNotFound {
				t.Fatalf("target %s: expected 404, got %d", target, rec.Code)
			}
		}
	})

	t.Run("returns 403 on path traversal attempts and symlink escapes", func(t *testing.T) {
		for _, target := range []string{
			"/media/cache/snes/../../secret.txt",
			"/media/cache/snes/%2e%2e/%2e%2e/secret.txt",
			"/media/cache/snes/..%2f..%2fsecret.txt",
			"/media/cache/snes/escape-link",
			"/media/resource/../secret.txt",
			"/media/resource/%2e%2e/secret.txt",
		} {
			req := httptest.NewRequest(http.MethodGet, target, nil)
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)

			if rec.Code != http.StatusForbidden {
				t.Fatalf("target %s: expected 403, got %d", target, rec.Code)
			}
		}
	})

	t.Run("delegates non-media routes to next handler", func(t *testing.T) {
		nextCalled = false
		req := httptest.NewRequest(http.MethodGet, "/index.html", nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)

		if !nextCalled || rec.Code != http.StatusOK || rec.Body.String() != "next" {
			t.Fatalf("expected delegation to next handler")
		}
	})
}
