package artwork

import (
	"strconv"
	"strings"
)

// ScrapedResources indicates which of Skyscraper's 5 scraped artwork types
// are referenced by an artwork.xml Document.
type ScrapedResources struct {
	Cover      bool
	Screenshot bool
	Wheel      bool
	Marquee    bool
	Texture    bool
}

// RequiredResources inspects doc and reports which of Skyscraper's 5 scraped
// artwork types are referenced. It returns false when doc has no outputs.
func RequiredResources(doc Document) (ScrapedResources, bool) {
	if len(doc.Outputs) == 0 {
		return ScrapedResources{}, false
	}

	var res ScrapedResources
	for _, out := range doc.Outputs {
		if strings.TrimSpace(out.Resource) != "" {
			res.mark(out.Resource)
		} else if len(out.Layers) == 0 {
			res.mark(out.Type)
		}
		for _, layer := range out.Layers {
			res.walkLayer(layer)
		}
	}
	return res, true
}

func (r *ScrapedResources) mark(name string) {
	switch strings.ToLower(strings.TrimSpace(name)) {
	case "cover":
		r.Cover = true
	case "screenshot":
		r.Screenshot = true
	case "wheel":
		r.Wheel = true
	case "marquee":
		r.Marquee = true
	case "texture":
		r.Texture = true
	}
}

func (r *ScrapedResources) walkLayer(layer LayerNode) {
	r.mark(layer.Resource)
	for _, child := range layer.Children {
		switch child.Kind {
		case "layer":
			if child.Layer != nil {
				r.walkLayer(*child.Layer)
			}
		case "effect":
			if child.Effect != nil && strings.EqualFold(child.Effect.Type, "gamebox") {
				r.mark(child.Effect.Attrs["side"])
			}
		}
	}
}

// CacheConfigOverrides returns Skyscraper cache config keys mapped to "true"
// or "false" based on which artwork resources are required.
func (r ScrapedResources) CacheConfigOverrides() map[string]string {
	return map[string]string{
		"cacheCovers":      strconv.FormatBool(r.Cover),
		"cacheScreenshots": strconv.FormatBool(r.Screenshot),
		"cacheWheels":      strconv.FormatBool(r.Wheel),
		"cacheMarquees":    strconv.FormatBool(r.Marquee),
		"cacheTextures":    strconv.FormatBool(r.Texture),
	}
}

// AnyDisabled reports whether at least one of the 5 scraped resource types is
// unused and can be skipped.
func (r ScrapedResources) AnyDisabled() bool {
	return !r.Cover || !r.Screenshot || !r.Wheel || !r.Marquee || !r.Texture
}

// NeededNames returns the sorted lowercase names of required resource types.
func (r ScrapedResources) NeededNames() []string {
	return r.filterNames(true)
}

// SkippedNames returns the sorted lowercase names of unused resource types.
func (r ScrapedResources) SkippedNames() []string {
	return r.filterNames(false)
}

func (r ScrapedResources) filterNames(want bool) []string {
	entries := []struct {
		name    string
		enabled bool
	}{
		{"cover", r.Cover},
		{"marquee", r.Marquee},
		{"screenshot", r.Screenshot},
		{"texture", r.Texture},
		{"wheel", r.Wheel},
	}
	var names []string
	for _, e := range entries {
		if e.enabled == want {
			names = append(names, e.name)
		}
	}
	return names
}
