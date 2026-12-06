package artwork

import (
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

//go:embed assets/*
var assetsFS embed.FS

type presetMeta struct {
	id          string
	filename    string
	xml         string
	name        string
	description string
	category    string
	badge       string
}

var presetDefs = []presetMeta{
	{
		id:          "classic-miximage",
		name:        "Classic Miximage",
		description: "Rounded screenshot, 3D box art bottom-left, glowing logo top-right",
		category:    "miximage",
		badge:       "Popular",
		xml: `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot" width="640" height="480">
    <layer resource="screenshot" width="520" height="390" align="center" valign="middle" y="-12">
      <rounded radius="12"/>
      <shadow distance="6" softness="8" opacity="70"/>
    </layer>
    <layer resource="cover" height="240" x="18" y="-16" align="left" valign="bottom">
      <gamebox side="wheel" rotate="90"/>
      <shadow distance="7" softness="8" opacity="75"/>
    </layer>
    <layer resource="wheel" width="260" x="-18" y="16" align="right" valign="top">
      <shadow distance="5" softness="6" opacity="80"/>
    </layer>
  </output>
  <output type="cover" width="320"/>
  <output type="wheel" width="400"/>
  <output type="marquee" width="480"/>
</artwork>
`,
	},
	{
		id:          "handheld-onion",
		name:        "Handheld 4:3 (OnionOS / Miyoo)",
		description: "Tuned for 4:3 handheld screens—edge-to-edge screenshot, 3D box & bold logo",
		category:    "miximage",
		badge:       "640×480",
		xml: `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot" width="640" height="480">
    <layer resource="screenshot" width="560" height="400" align="right" valign="bottom" x="-14" y="-14">
      <rounded radius="10"/>
      <stroke width="2" color="#ffffff"/>
      <shadow distance="6" softness="8" opacity="75"/>
    </layer>
    <layer resource="cover" height="250" x="14" y="-14" align="left" valign="bottom">
      <gamebox side="wheel" rotate="90"/>
      <shadow distance="6" softness="8" opacity="80"/>
    </layer>
    <layer resource="wheel" width="300" x="18" y="14" align="left" valign="top">
      <shadow distance="5" softness="6" opacity="85"/>
    </layer>
  </output>
</artwork>
`,
	},
	{
		id:          "modern-card",
		name:        "Modern Blurred Backdrop",
		description: "Full-bleed blurred cover backdrop, crisp centered screenshot & top-left logo",
		category:    "miximage",
		badge:       "HD 16:9",
		xml: `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot" width="800" height="450">
    <layer resource="cover" width="800" height="450" aspect="keepexpand" align="center" valign="middle">
      <blur softness="14"/>
      <brightness value="-55"/>
      <saturation value="25"/>
    </layer>
    <layer resource="screenshot" width="540" height="360" align="right" valign="middle" x="-28">
      <rounded radius="14"/>
      <stroke width="3" color="#e2e8f0"/>
      <shadow distance="8" softness="12" opacity="80"/>
    </layer>
    <layer resource="wheel" width="240" x="24" y="28" align="left" valign="top">
      <shadow distance="5" softness="7" opacity="85"/>
    </layer>
    <layer resource="cover" height="220" x="34" y="-24" align="left" valign="bottom">
      <gamebox side="wheel" rotate="90"/>
      <shadow distance="6" softness="9" opacity="80"/>
    </layer>
  </output>
</artwork>
`,
	},
	{
		id:          "crt-retro",
		name:        "CRT Retro Display",
		description: "Warm CRT scanlines, bezel stroke, rounded glass & subtle corner logo",
		category:    "miximage",
		badge:       "Scanlines",
		xml: `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot" width="640" height="480">
    <layer resource="screenshot" width="580" height="430" align="center" valign="middle">
      <scanlines scale="1.0" opacity="45" mode="overlay"/>
      <contrast value="18"/>
      <rounded radius="24"/>
      <stroke width="4" color="#1e293b"/>
      <shadow distance="6" softness="10" opacity="75"/>
    </layer>
    <layer resource="wheel" width="220" x="-22" y="-20" align="right" valign="bottom">
      <shadow distance="4" softness="6" opacity="85"/>
    </layer>
  </output>
</artwork>
`,
	},
	{
		id:          "arcade-cabinet",
		name:        "Arcade Cabinet",
		description: "Top marquee banner, scanlined gameplay screen & compact 3D box",
		category:    "miximage",
		badge:       "Marquee",
		xml: `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot" width="640" height="480">
    <layer resource="marquee" width="560" height="108" aspect="keep" align="center" valign="top" y="10">
      <rounded radius="8"/>
      <shadow distance="5" softness="7" opacity="75"/>
    </layer>
    <layer resource="screenshot" width="460" height="325" align="left" valign="bottom" x="22" y="-18">
      <scanlines scale="1.0" opacity="35" mode="overlay"/>
      <rounded radius="10"/>
      <shadow distance="6" softness="8" opacity="70"/>
    </layer>
    <layer resource="cover" height="215" x="-18" y="-18" align="right" valign="bottom">
      <gamebox side="wheel" rotate="90"/>
      <shadow distance="6" softness="8" opacity="80"/>
    </layer>
  </output>
</artwork>
`,
	},
	{
		id:          "hero-showcase",
		name:        "Hero 3D Box Showcase",
		description: "Large hero 3D box on the left overlapping a sharp screenshot on the right",
		category:    "miximage",
		badge:       "3D Box",
		xml: `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot" width="640" height="480">
    <layer resource="screenshot" width="430" height="320" align="right" valign="bottom" x="-16" y="-22">
      <rounded radius="12"/>
      <shadow distance="6" softness="8" opacity="70"/>
    </layer>
    <layer resource="cover" height="340" x="14" y="-14" align="left" valign="bottom">
      <gamebox side="wheel" rotate="90"/>
      <shadow distance="8" softness="10" opacity="80"/>
    </layer>
    <layer resource="wheel" width="270" x="-18" y="18" align="right" valign="top">
      <shadow distance="5" softness="6" opacity="85"/>
    </layer>
  </output>
</artwork>
`,
	},
	{
		id:          "clean-snap-logo",
		name:        "Clean Screenshot + Logo",
		description: "Uncluttered full-frame screenshot with floating game logo",
		category:    "minimal",
		badge:       "Minimal",
		xml: `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot" width="640" height="480">
    <layer resource="screenshot" width="600" height="440" align="center" valign="middle">
      <rounded radius="12"/>
      <shadow distance="5" softness="8" opacity="65"/>
    </layer>
    <layer resource="wheel" width="240" x="-20" y="-18" align="right" valign="bottom">
      <shadow distance="4" softness="6" opacity="85"/>
    </layer>
  </output>
</artwork>
`,
	},
	{
		id:          "pure-3d-box",
		name:        "Pure 3D Box Art",
		description: "Standalone isometric 3D box art with soft shadow on transparent canvas",
		category:    "minimal",
		badge:       "3D Box",
		xml: `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="cover" width="480" height="480">
    <layer resource="cover" height="420" align="center" valign="middle">
      <gamebox side="wheel" rotate="90"/>
      <shadow distance="8" softness="12" opacity="75"/>
    </layer>
  </output>
  <output type="screenshot" width="640" height="480"/>
</artwork>
`,
	},
	{
		id:          "clean-flat-cover",
		name:        "Rounded Flat Cover",
		description: "Crisp rounded box art with subtle drop shadow plus clean screenshots",
		category:    "minimal",
		badge:       "Clean",
		xml: `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="cover" width="400" height="540">
    <layer resource="cover" width="360" height="500" aspect="keep" align="center" valign="middle">
      <rounded radius="12"/>
      <shadow distance="6" softness="10" opacity="65"/>
    </layer>
  </output>
  <output type="screenshot" width="640" height="480"/>
</artwork>
`,
	},
	{
		id:          "raw-passthrough",
		name:        "Raw Media (No Compositing)",
		description: "Outputs original scraped covers, screenshots, wheels & marquees untouched",
		category:    "minimal",
		badge:       "Passthrough",
		xml: `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot" width="640" height="480"/>
  <output type="cover" width="400"/>
  <output type="wheel" width="400"/>
  <output type="marquee" width="480"/>
</artwork>
`,
	},
	{
		id:          "artwork.xml",
		filename:    "assets/artwork.xml",
		name:        "Default (Skyscraper)",
		description: "Standard Skyscraper composite with rounded screenshot, 3D cover gamebox, wheel overlay, and marquee passthrough.",
		category:    "official",
	},
	{
		id:          "artwork.xml.example1",
		filename:    "assets/artwork.xml.example1",
		name:        "Example 1 (Annotated Default)",
		description: "Annotated Skyscraper screenshot composite with rounded corners, stroke, 3D gamebox cover, and wheel overlay.",
		category:    "official",
	},
	{
		id:          "artwork.xml.example2",
		filename:    "assets/artwork.xml.example2",
		name:        "Example 2 (Raw Export)",
		description: "Exports unedited cover, screenshot, wheel, and marquee artwork directly from the scraping source.",
		category:    "official",
	},
	{
		id:          "artwork.xml.example3",
		filename:    "assets/artwork.xml.example3",
		name:        "Example 3 (Mask & Frame)",
		description: "Screenshot masked and framed with custom PNG overlays and a centered drop-shadowed wheel.",
		category:    "official",
	},
	{
		id:          "artwork.xml.example4",
		filename:    "assets/artwork.xml.example4",
		name:        "Example 4 (Contrast & Brightness)",
		description: "Low-contrast background screenshot paired with a high-contrast, brightened wheel centered on top.",
		category:    "official",
	},
	{
		id:          "batocera-artwork.xml",
		filename:    "assets/batocera-artwork.xml",
		name:        "Batocera (Passthrough)",
		description: "Empty artwork definition so Batocera copies scraped media files as-is for the gamelist.",
		category:    "official",
	},
	{
		id:          "retroarch-artwork.xml",
		filename:    "assets/retroarch-artwork.xml",
		name:        "RetroArch (Standard)",
		description: "Exports raw cover, screenshot, and wheel outputs for RetroArch playlists.",
		category:    "official",
	},
}

func defaultArtworkXML() string {
	data, err := assetsFS.ReadFile("assets/artwork.xml")
	if err != nil {
		panic(fmt.Sprintf("embedded default artwork.xml missing: %v", err))
	}
	return string(data)
}

// ListPresets returns all embedded Gemba/Skyscraper artwork.xml presets.
func ListPresets() []Preset {
	presets := make([]Preset, 0, len(presetDefs))
	for _, def := range presetDefs {
		xmlStr := def.xml
		if xmlStr == "" && def.filename != "" {
			data, err := assetsFS.ReadFile(def.filename)
			if err != nil {
				continue
			}
			xmlStr = string(data)
		}
		presets = append(presets, Preset{
			ID:          def.id,
			Name:        def.name,
			Description: def.description,
			Category:    def.category,
			Badge:       def.badge,
			XML:         xmlStr,
		})
	}
	return presets
}

var supportedResourceExts = map[string]bool{
	".png":  true,
	".jpg":  true,
	".jpeg": true,
	".webp": true,
	".gif":  true,
	".bmp":  true,
}

// ListResources recursively walks resourceDir and returns sorted slash-separated
// relative paths of supported image files. If resourceDir does not exist, it returns
// an empty slice and nil error.
func ListResources(resourceDir string) ([]string, error) {
	if resourceDir == "" {
		return []string{}, nil
	}

	info, err := os.Stat(resourceDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return []string{}, nil
		}
		return nil, err
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("resource path %q is not a directory", resourceDir)
	}

	resources := []string{}
	err = filepath.WalkDir(resourceDir, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			return nil
		}
		ext := strings.ToLower(filepath.Ext(d.Name()))
		if !supportedResourceExts[ext] {
			return nil
		}
		rel, err := filepath.Rel(resourceDir, path)
		if err != nil {
			return err
		}
		resources = append(resources, filepath.ToSlash(rel))
		return nil
	})
	if err != nil {
		return nil, err
	}

	sort.Strings(resources)
	return resources, nil
}
