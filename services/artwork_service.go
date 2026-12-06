package services

import (
	"path/filepath"
	"strings"

	"github.com/bobbyrc/merdeka/internal/artwork"
)

// ArtworkService provides Wails bindings for editing, validating, and saving artwork.xml
// and listing embedded presets and custom resource images.
type ArtworkService struct {
	sys *SystemService
}

// NewArtworkService constructs an ArtworkService backed by sys.
func NewArtworkService(sys *SystemService) *ArtworkService {
	return &ArtworkService{sys: sys}
}

// Load parses artwork.xml from pathOverride, or from <Folders.Config>/artwork.xml when empty.
func (a *ArtworkService) Load(pathOverride string) (artwork.Document, error) {
	return artwork.Load(a.resolvePath(pathOverride))
}

// Save serializes doc and writes it atomically, returning the reloaded Document.
func (a *ArtworkService) Save(pathOverride string, doc artwork.Document) (artwork.Document, error) {
	path := a.resolvePath(pathOverride)
	if err := artwork.Save(path, doc); err != nil {
		return artwork.Document{}, err
	}
	return artwork.Load(path)
}

// SaveRaw validates and atomically writes raw XML to artwork.xml, returning the reloaded Document.
func (a *ArtworkService) SaveRaw(pathOverride string, raw string) (artwork.Document, error) {
	path := a.resolvePath(pathOverride)
	if err := artwork.SaveRaw(path, raw); err != nil {
		return artwork.Document{}, err
	}
	return artwork.Load(path)
}

// Serialize converts a structured artwork Document into formatted XML.
func (a *ArtworkService) Serialize(doc artwork.Document) (string, error) {
	return artwork.SerializeXML(doc)
}

// Parse parses raw artwork.xml text into a structured Document.
func (a *ArtworkService) Parse(raw string) (artwork.Document, error) {
	return artwork.ParseXML(raw)
}

// Validate validates an artwork Document and returns all errors and warnings.
func (a *ArtworkService) Validate(doc artwork.Document) []artwork.ValidationIssue {
	issues := artwork.Validate(doc)
	if issues == nil {
		return []artwork.ValidationIssue{}
	}
	return issues
}

// ListPresets returns all built-in Skyscraper artwork.xml presets.
func (a *ArtworkService) ListPresets() []artwork.Preset {
	return artwork.ListPresets()
}

// ListResources returns sorted relative paths of supported image files under Skyscraper's resources folder.
func (a *ArtworkService) ListResources() ([]string, error) {
	return artwork.ListResources(a.sys.Folders().Resource)
}

func (a *ArtworkService) resolvePath(pathOverride string) string {
	if strings.TrimSpace(pathOverride) != "" {
		return pathOverride
	}
	return filepath.Join(a.sys.Folders().Config, "artwork.xml")
}
