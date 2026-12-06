package artwork

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestListPresetsAndRoundTripAllPresets(t *testing.T) {
	presets := ListPresets()
	if len(presets) != 17 {
		t.Fatalf("expected 17 presets (10 curated + 7 official), got %d", len(presets))
	}

	expectedIDs := map[string]string{
		"classic-miximage":      "miximage",
		"handheld-onion":        "miximage",
		"modern-card":           "miximage",
		"crt-retro":             "miximage",
		"arcade-cabinet":        "miximage",
		"hero-showcase":         "miximage",
		"clean-snap-logo":       "minimal",
		"pure-3d-box":           "minimal",
		"clean-flat-cover":      "minimal",
		"raw-passthrough":       "minimal",
		"artwork.xml":           "official",
		"artwork.xml.example1":  "official",
		"artwork.xml.example2":  "official",
		"artwork.xml.example3":  "official",
		"artwork.xml.example4":  "official",
		"batocera-artwork.xml":  "official",
		"retroarch-artwork.xml": "official",
	}

	seenOfficial := false
	for _, p := range presets {
		wantCat, ok := expectedIDs[p.ID]
		if !ok {
			t.Errorf("unexpected preset ID %q", p.ID)
			continue
		}
		delete(expectedIDs, p.ID)

		if p.Category != wantCat {
			t.Errorf("preset %q category = %q, want %q", p.ID, p.Category, wantCat)
		}
		if p.Category == "official" {
			seenOfficial = true
		} else {
			if seenOfficial {
				t.Errorf("curated preset %q (%s) appeared after official presets", p.ID, p.Category)
			}
			if strings.TrimSpace(p.Badge) == "" {
				t.Errorf("curated preset %q missing badge", p.ID)
			}
		}

		if strings.TrimSpace(p.XML) == "" {
			t.Errorf("preset %q has empty XML", p.ID)
			continue
		}

		doc1, err := ParseXML(p.XML)
		if err != nil {
			t.Errorf("ParseXML(%q) failed: %v", p.ID, err)
			continue
		}

		issues := Validate(doc1)
		for _, iss := range issues {
			if iss.Severity == "error" {
				t.Errorf("Validate(%q) returned error-severity issue: %+v", p.ID, iss)
			}
		}
		if len(issues) != 0 {
			t.Errorf("Validate(%q) returned unexpected issues: %+v", p.ID, issues)
		}

		serialized, err := SerializeXML(doc1)
		if err != nil {
			t.Errorf("SerializeXML(%q) failed: %v", p.ID, err)
			continue
		}

		if !strings.HasPrefix(serialized, "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<artwork>\n") {
			t.Errorf("SerializeXML(%q) missing expected header:\n%s", p.ID, serialized)
		}
		if !strings.HasSuffix(serialized, "</artwork>\n") {
			t.Errorf("SerializeXML(%q) missing expected footer:\n%s", p.ID, serialized)
		}

		doc2, err := ParseXML(serialized)
		if err != nil {
			t.Errorf("re-ParseXML(%q) failed: %v\nserialized:\n%s", p.ID, err, serialized)
			continue
		}

		if !reflect.DeepEqual(doc1.Outputs, doc2.Outputs) {
			t.Errorf("round-trip mismatch for %q:\ngot:  %+v\nwant: %+v", p.ID, doc2.Outputs, doc1.Outputs)
		}
	}

	if len(expectedIDs) != 0 {
		t.Errorf("missing expected presets: %v", expectedIDs)
	}
}

func TestParseAndRoundTripInterleavedChildrenAndAllEffects(t *testing.T) {
	input := `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot" width="1280" height="720" mpixels="1.5" aspect="keep" transform="smooth">
    <layer resource="screenshot" mode="multiply" opacity="85" x="-10" y="20" width="800" height="600" aspect="keepexpand" transform="fast" align="center" valign="middle">
      <balance red="-10" green="0" blue="15"/>
      <layer resource="cover" x="5" y="5">
        <blur softness="12"/>
        <layer resource="wheel"/>
        <brightness value="-50"/>
      </layer>
      <colorize hue="180" saturation="50"/>
      <contrast value="40"/>
      <frame file="frames/bezel.png" x="0" y="0" width="800" height="600" aspect="ignore"/>
      <gamebox side="wheel" rotate="90" sidescaling="both"/>
      <hue value="270"/>
      <mask file="masks/circle.png" x="10" y="10" width="780" height="580" aspect="keep"/>
      <opacity value="90"/>
      <rotate degrees="-45" axis="z"/>
      <rounded radius="16"/>
      <saturation value="100"/>
      <scanlines file="scan.png" scale="1.25" opacity="50" mode="overlay"/>
      <shadow distance="10" softness="8" opacity="75"/>
      <stroke width="4" color="#FF00AA" red="255" green="0" blue="170"/>
    </layer>
  </output>
  <output type="texture" resource="cover" mpixels="2"/>
</artwork>
`
	doc1, err := ParseXML(input)
	if err != nil {
		t.Fatalf("ParseXML failed: %v", err)
	}

	if issues := Validate(doc1); len(issues) != 0 {
		t.Fatalf("expected 0 validation issues, got: %+v", issues)
	}

	if len(doc1.Outputs) != 2 {
		t.Fatalf("expected 2 outputs, got %d", len(doc1.Outputs))
	}
	if doc1.Outputs[0].ID != "out-1" || doc1.Outputs[1].ID != "out-2" {
		t.Errorf("unexpected output IDs: %q, %q", doc1.Outputs[0].ID, doc1.Outputs[1].ID)
	}

	topLayer := doc1.Outputs[0].Layers[0]
	if topLayer.ID != "layer-1" {
		t.Errorf("expected top layer ID layer-1, got %q", topLayer.ID)
	}
	if len(topLayer.Children) != 15 {
		t.Fatalf("expected 15 children in topLayer, got %d", len(topLayer.Children))
	}

	// Verify exact interleaved order: balance (effect), layer-2 (layer), colorize (effect)...
	if topLayer.Children[0].Kind != "effect" || topLayer.Children[0].Effect.Type != "balance" || topLayer.Children[0].Effect.ID != "fx-1" {
		t.Errorf("child[0] mismatch: %+v", topLayer.Children[0])
	}
	if topLayer.Children[1].Kind != "layer" || topLayer.Children[1].Layer.ID != "layer-2" {
		t.Errorf("child[1] mismatch: %+v", topLayer.Children[1])
	}
	nested := topLayer.Children[1].Layer
	if len(nested.Children) != 3 {
		t.Fatalf("expected 3 children in nested layer, got %d", len(nested.Children))
	}
	if nested.Children[0].Kind != "effect" || nested.Children[0].Effect.Type != "blur" || nested.Children[0].Effect.ID != "fx-2" {
		t.Errorf("nested child[0] mismatch: %+v", nested.Children[0])
	}
	if nested.Children[1].Kind != "layer" || nested.Children[1].Layer.ID != "layer-3" {
		t.Errorf("nested child[1] mismatch: %+v", nested.Children[1])
	}
	if nested.Children[2].Kind != "effect" || nested.Children[2].Effect.Type != "brightness" || nested.Children[2].Effect.ID != "fx-3" {
		t.Errorf("nested child[2] mismatch: %+v", nested.Children[2])
	}
	if topLayer.Children[2].Kind != "effect" || topLayer.Children[2].Effect.Type != "colorize" || topLayer.Children[2].Effect.ID != "fx-4" {
		t.Errorf("child[2] mismatch: %+v", topLayer.Children[2])
	}

	serialized, err := SerializeXML(doc1)
	if err != nil {
		t.Fatalf("SerializeXML failed: %v", err)
	}

	// Check self-closing tags and 2-space indentation.
	if !strings.Contains(serialized, "        <layer resource=\"wheel\"/>\n") {
		t.Errorf("expected self-closing nested layer in serialized XML:\n%s", serialized)
	}
	if !strings.Contains(serialized, "      <shadow distance=\"10\" softness=\"8\" opacity=\"75\"/>\n") {
		t.Errorf("expected self-closing shadow effect in serialized XML:\n%s", serialized)
	}
	if !strings.Contains(serialized, "  <output type=\"texture\" resource=\"cover\" mpixels=\"2\"/>\n") {
		t.Errorf("expected self-closing output in serialized XML:\n%s", serialized)
	}

	doc2, err := ParseXML(serialized)
	if err != nil {
		t.Fatalf("re-ParseXML failed: %v", err)
	}
	if !reflect.DeepEqual(doc1.Outputs, doc2.Outputs) {
		t.Errorf("round-trip Outputs mismatch:\ngot:  %+v\nwant: %+v", doc2.Outputs, doc1.Outputs)
	}
}

func TestParseXMLErrors(t *testing.T) {
	cases := []struct {
		name string
		xml  string
	}{
		{"empty", ""},
		{"whitespace only", "   \n\t  "},
		{"wrong root", `<config><output type="cover"/></config>`},
		{"unclosed tag", `<artwork><output type="cover"></artwork>`},
		{"unexpected under artwork", `<artwork><layer resource="cover"/></artwork>`},
		{"unexpected under output", `<artwork><output type="cover"><shadow distance="5" softness="5" opacity="50"/></output></artwork>`},
		{"child under effect", `<artwork><output type="cover"><layer resource="cover"><shadow distance="5" softness="5" opacity="50"><blur softness="5"/></shadow></layer></output></artwork>`},
		{"bad width", `<artwork><output type="cover" width="abc"/></artwork>`},
		{"bad layer opacity", `<artwork><output type="cover"><layer opacity="xyz"/></output></artwork>`},
		{"bad mpixels NaN", `<artwork><output type="cover" mpixels="NaN"/></artwork>`},
		{"stray text", `<artwork>hello</artwork>`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := ParseXML(tc.xml); err == nil {
				t.Errorf("expected error for %s, got nil", tc.name)
			}
		})
	}
}

func TestValidateAllBlendModesAndErrorCases(t *testing.T) {
	// Verify all 18 valid blend modes pass.
	modes := []string{
		"colorburn", "colordoge", "darken", "destinationin", "destinationout",
		"destinationatop", "difference", "exclusion", "hardlight", "lighten",
		"multiply", "overlay", "screen", "softlight", "sourcein", "sourceout",
		"sourceatop", "xor",
	}
	for _, m := range modes {
		doc := Document{
			Outputs: []OutputNode{
				{
					Type: "screenshot",
					Layers: []LayerNode{
						{Resource: "screenshot", Mode: m},
					},
				},
			},
		}
		if issues := Validate(doc); len(issues) != 0 {
			t.Errorf("expected blend mode %q to be valid, got %+v", m, issues)
		}
	}

	intPtr := func(v int) *int { return &v }
	floatPtr := func(v float64) *float64 { return &v }

	badDoc := Document{
		Outputs: []OutputNode{
			{
				Type:      "video",
				Width:     intPtr(0),
				Height:    intPtr(-5),
				MPixels:   floatPtr(256),
				Aspect:    "stretch",
				Transform: "cubic",
				Layers: []LayerNode{
					{
						Mode:      "colordodge", // misspelled compared to spec's "colordoge"
						Opacity:   intPtr(101),
						Width:     intPtr(0),
						MPixels:   floatPtr(0),
						Aspect:    "bad",
						Transform: "bad",
						Align:     "top",
						VAlign:    "left",
						Children: []ChildItem{
							{Kind: "effect", Effect: &Effect{Type: "unknownfx", Attrs: map[string]string{}}},
							{Kind: "effect", Effect: &Effect{Type: "blur", Attrs: map[string]string{}}},
							{Kind: "effect", Effect: &Effect{Type: "shadow", Attrs: map[string]string{"distance": "300", "softness": "-1", "opacity": "101"}}},
							{Kind: "effect", Effect: &Effect{Type: "stroke", Attrs: map[string]string{"width": "-1", "color": "FF0000", "red": "256"}}},
							{Kind: "effect", Effect: &Effect{Type: "scanlines", Attrs: map[string]string{"scale": "0.05", "mode": "badmode", "extra": "1"}}},
							{Kind: "effect", Effect: &Effect{Type: "rotate", Attrs: map[string]string{"degrees": "361", "axis": "w"}}},
							{Kind: "effect", Effect: &Effect{Type: "gamebox", Attrs: map[string]string{"rotate": "360", "sidescaling": "all"}}},
							{Kind: "effect", Effect: &Effect{Type: "colorize", Attrs: map[string]string{"hue": "360", "saturation": "128"}}},
							{Kind: "effect", Effect: &Effect{Type: "rounded", Attrs: map[string]string{"radius": "-2"}}},
							{Kind: "effect", Effect: &Effect{Type: "frame", Attrs: map[string]string{}}},
						},
					},
				},
			},
		},
	}

	issues := Validate(badDoc)
	var errCount, warnCount int
	for _, iss := range issues {
		switch iss.Severity {
		case "error":
			errCount++
		case "warning":
			warnCount++
		default:
			t.Errorf("unexpected severity %q", iss.Severity)
		}
	}
	if errCount < 25 {
		t.Errorf("expected at least 25 validation errors on badDoc, got %d (issues: %+v)", errCount, issues)
	}
	if warnCount != 1 {
		t.Errorf("expected 1 warning for unknown attr on scanlines, got %d (issues: %+v)", warnCount, issues)
	}
}

func TestLoadSaveAndSaveRaw(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "nested", "dir", "artwork.xml")

	// Non-existent file loads embedded default artwork.xml.
	doc, err := Load(target)
	if err != nil {
		t.Fatalf("Load non-existent failed: %v", err)
	}
	if doc.Path != target {
		t.Errorf("expected doc.Path %q, got %q", target, doc.Path)
	}
	if len(doc.Outputs) != 2 {
		t.Errorf("expected 2 outputs from default artwork.xml, got %d", len(doc.Outputs))
	}

	// Save creates parent directories and writes atomically.
	if err := Save(target, doc); err != nil {
		t.Fatalf("Save failed: %v", err)
	}
	if _, err := os.Stat(target); err != nil {
		t.Fatalf("expected saved file at %q: %v", target, err)
	}

	// Reload saved file.
	reloaded, err := Load(target)
	if err != nil {
		t.Fatalf("Load saved file failed: %v", err)
	}
	if !reflect.DeepEqual(doc.Outputs, reloaded.Outputs) {
		t.Errorf("reloaded outputs mismatch")
	}

	// SaveRaw rejects invalid XML without overwriting target.
	rawTarget := filepath.Join(dir, "raw", "artwork.xml")
	if err := SaveRaw(rawTarget, "<broken>"); err == nil {
		t.Fatalf("expected SaveRaw to fail on invalid XML")
	}
	if _, err := os.Stat(rawTarget); !os.IsNotExist(err) {
		t.Fatalf("expected %q not to exist after failed SaveRaw", rawTarget)
	}

	validRaw := `<?xml version="1.0" encoding="UTF-8"?><artwork><output type="cover"/></artwork>`
	if err := SaveRaw(rawTarget, validRaw); err != nil {
		t.Fatalf("SaveRaw valid failed: %v", err)
	}
	loadedRaw, err := Load(rawTarget)
	if err != nil {
		t.Fatalf("Load after SaveRaw failed: %v", err)
	}
	if loadedRaw.Raw != validRaw {
		t.Errorf("expected raw %q, got %q", validRaw, loadedRaw.Raw)
	}
	if len(loadedRaw.Outputs) != 1 || loadedRaw.Outputs[0].Type != "cover" {
		t.Errorf("unexpected outputs from SaveRaw: %+v", loadedRaw.Outputs)
	}
}

func TestListResources(t *testing.T) {
	dir := t.TempDir()

	// Non-existent dir returns empty slice, nil error.
	missing, err := ListResources(filepath.Join(dir, "does-not-exist"))
	if err != nil {
		t.Fatalf("expected nil error for missing resourceDir, got %v", err)
	}
	if len(missing) != 0 {
		t.Errorf("expected empty slice, got %v", missing)
	}

	files := []string{
		"frame.png",
		"sub/mask.JPG",
		"sub/deep/overlay.webp",
		"anim.gif",
		"tile.bmp",
		"photo.jpeg",
		"notes.txt",
		"sub/artwork.xml",
	}
	for _, f := range files {
		full := filepath.Join(dir, filepath.FromSlash(f))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte("data"), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	got, err := ListResources(dir)
	if err != nil {
		t.Fatalf("ListResources failed: %v", err)
	}
	want := []string{
		"anim.gif",
		"frame.png",
		"photo.jpeg",
		"sub/deep/overlay.webp",
		"sub/mask.JPG",
		"tile.bmp",
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("ListResources mismatch:\ngot:  %v\nwant: %v", got, want)
	}
}

func TestRequiredResources(t *testing.T) {
	t.Run("default embedded artwork.xml", func(t *testing.T) {
		doc, err := ParseXML(defaultArtworkXML())
		if err != nil {
			t.Fatalf("ParseXML(default) failed: %v", err)
		}

		res, ok := RequiredResources(doc)
		if !ok {
			t.Fatalf("expected ok=true, got false")
		}

		want := ScrapedResources{
			Cover:      true,
			Screenshot: true,
			Wheel:      true,
			Marquee:    false,
			Texture:    false,
		}
		if res != want {
			t.Fatalf("res = %+v, want %+v", res, want)
		}
		if !res.AnyDisabled() {
			t.Errorf("expected AnyDisabled()=true")
		}

		wantOverrides := map[string]string{
			"cacheCovers":      "true",
			"cacheScreenshots": "true",
			"cacheWheels":      "true",
			"cacheMarquees":    "false",
			"cacheTextures":    "false",
		}
		if got := res.CacheConfigOverrides(); !reflect.DeepEqual(got, wantOverrides) {
			t.Errorf("CacheConfigOverrides() = %v, want %v", got, wantOverrides)
		}

		wantNeeded := []string{"cover", "screenshot", "wheel"}
		if got := res.NeededNames(); !reflect.DeepEqual(got, wantNeeded) {
			t.Errorf("NeededNames() = %v, want %v", got, wantNeeded)
		}

		wantSkipped := []string{"marquee", "texture"}
		if got := res.SkippedNames(); !reflect.DeepEqual(got, wantSkipped) {
			t.Errorf("SkippedNames() = %v, want %v", got, wantSkipped)
		}
	})

	t.Run("output without layers or resource defaults to type", func(t *testing.T) {
		doc, err := ParseXML(`<artwork><output type="cover"/></artwork>`)
		if err != nil {
			t.Fatalf("ParseXML failed: %v", err)
		}

		res, ok := RequiredResources(doc)
		if !ok {
			t.Fatalf("expected ok=true, got false")
		}
		want := ScrapedResources{Cover: true}
		if res != want {
			t.Errorf("res = %+v, want %+v", res, want)
		}
	})

	t.Run("nested layers referencing texture and marquee", func(t *testing.T) {
		xml := `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot">
    <layer resource="">
      <layer resource="texture">
        <layer resource="MARQUEE"/>
      </layer>
    </layer>
  </output>
</artwork>`
		doc, err := ParseXML(xml)
		if err != nil {
			t.Fatalf("ParseXML failed: %v", err)
		}

		res, ok := RequiredResources(doc)
		if !ok {
			t.Fatalf("expected ok=true, got false")
		}
		want := ScrapedResources{
			Marquee: true,
			Texture: true,
		}
		if res != want {
			t.Errorf("res = %+v, want %+v", res, want)
		}
	})

	t.Run("gamebox side references texture", func(t *testing.T) {
		xml := `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="cover">
    <layer resource="cover">
      <gamebox side="texture" rotate="90"/>
    </layer>
  </output>
</artwork>`
		doc, err := ParseXML(xml)
		if err != nil {
			t.Fatalf("ParseXML failed: %v", err)
		}

		res, ok := RequiredResources(doc)
		if !ok {
			t.Fatalf("expected ok=true, got false")
		}
		want := ScrapedResources{
			Cover:   true,
			Texture: true,
		}
		if res != want {
			t.Errorf("res = %+v, want %+v", res, want)
		}
	})

	t.Run("custom image resource ignored", func(t *testing.T) {
		xml := `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot">
    <layer resource="frame.png"/>
    <layer resource="overlays/bezel.png"/>
  </output>
</artwork>`
		doc, err := ParseXML(xml)
		if err != nil {
			t.Fatalf("ParseXML failed: %v", err)
		}

		res, ok := RequiredResources(doc)
		if !ok {
			t.Fatalf("expected ok=true, got false")
		}
		want := ScrapedResources{}
		if res != want {
			t.Errorf("res = %+v, want %+v", res, want)
		}
		if !res.AnyDisabled() {
			t.Errorf("expected AnyDisabled()=true")
		}
		if len(res.NeededNames()) != 0 {
			t.Errorf("expected empty NeededNames(), got %v", res.NeededNames())
		}
		wantSkipped := []string{"cover", "marquee", "screenshot", "texture", "wheel"}
		if got := res.SkippedNames(); !reflect.DeepEqual(got, wantSkipped) {
			t.Errorf("SkippedNames() = %v, want %v", got, wantSkipped)
		}
	})

	t.Run("empty document returns ok false", func(t *testing.T) {
		doc, err := ParseXML(`<artwork/>`)
		if err != nil {
			t.Fatalf("ParseXML failed: %v", err)
		}

		res, ok := RequiredResources(doc)
		if ok {
			t.Fatalf("expected ok=false, got true")
		}
		if res != (ScrapedResources{}) {
			t.Errorf("expected zero ScrapedResources, got %+v", res)
		}
	})

	t.Run("all 5 resources present", func(t *testing.T) {
		xml := `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="cover"/>
  <output type="screenshot"/>
  <output type="wheel"/>
  <output type="marquee"/>
  <output type="texture"/>
</artwork>`
		doc, err := ParseXML(xml)
		if err != nil {
			t.Fatalf("ParseXML failed: %v", err)
		}

		res, ok := RequiredResources(doc)
		if !ok {
			t.Fatalf("expected ok=true, got false")
		}
		want := ScrapedResources{
			Cover:      true,
			Screenshot: true,
			Wheel:      true,
			Marquee:    true,
			Texture:    true,
		}
		if res != want {
			t.Errorf("res = %+v, want %+v", res, want)
		}
		if res.AnyDisabled() {
			t.Errorf("expected AnyDisabled()=false")
		}
		if len(res.SkippedNames()) != 0 {
			t.Errorf("expected empty SkippedNames(), got %v", res.SkippedNames())
		}
		wantNeeded := []string{"cover", "marquee", "screenshot", "texture", "wheel"}
		if got := res.NeededNames(); !reflect.DeepEqual(got, wantNeeded) {
			t.Errorf("NeededNames() = %v, want %v", got, wantNeeded)
		}
		wantOverrides := map[string]string{
			"cacheCovers":      "true",
			"cacheScreenshots": "true",
			"cacheWheels":      "true",
			"cacheMarquees":    "true",
			"cacheTextures":    "true",
		}
		if got := res.CacheConfigOverrides(); !reflect.DeepEqual(got, wantOverrides) {
			t.Errorf("CacheConfigOverrides() = %v, want %v", got, wantOverrides)
		}
	})
}
