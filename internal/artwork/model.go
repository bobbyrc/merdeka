package artwork

import (
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
)

// Effect represents a visual effect element nested inside a <layer>.
type Effect struct {
	ID    string            `json:"id"`
	Type  string            `json:"type"`
	Attrs map[string]string `json:"attrs"`
}

// LayerNode represents a <layer> element inside an <output> or another <layer>.
type LayerNode struct {
	ID        string      `json:"id"`
	Resource  string      `json:"resource,omitempty"`
	Mode      string      `json:"mode,omitempty"`
	Opacity   *int        `json:"opacity,omitempty"`
	X         *int        `json:"x,omitempty"`
	Y         *int        `json:"y,omitempty"`
	Width     *int        `json:"width,omitempty"`
	Height    *int        `json:"height,omitempty"`
	MPixels   *float64    `json:"mpixels,omitempty"`
	Aspect    string      `json:"aspect,omitempty"`
	Transform string      `json:"transform,omitempty"`
	Align     string      `json:"align,omitempty"`
	VAlign    string      `json:"valign,omitempty"`
	Children  []ChildItem `json:"children,omitempty"`
}

// ChildItem preserves the interleaved ordering of nested layers and effects inside a layer.
type ChildItem struct {
	Kind   string     `json:"kind"` // "layer" | "effect"
	Layer  *LayerNode `json:"layer,omitempty"`
	Effect *Effect    `json:"effect,omitempty"`
}

// OutputNode represents a top-level <output> element inside <artwork>.
type OutputNode struct {
	ID        string      `json:"id"`
	Type      string      `json:"type"`
	Resource  string      `json:"resource,omitempty"`
	Width     *int        `json:"width,omitempty"`
	Height    *int        `json:"height,omitempty"`
	MPixels   *float64    `json:"mpixels,omitempty"`
	Aspect    string      `json:"aspect,omitempty"`
	Transform string      `json:"transform,omitempty"`
	Layers    []LayerNode `json:"layers,omitempty"`
}

// Document represents a parsed Skyscraper artwork.xml file.
type Document struct {
	Path    string       `json:"path"`
	Outputs []OutputNode `json:"outputs"`
	Raw     string       `json:"raw"`
}

// Preset represents a built-in Skyscraper artwork.xml template.
type Preset struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Category    string `json:"category,omitempty"`
	Badge       string `json:"badge,omitempty"`
	XML         string `json:"xml"`
}

// ValidationIssue describes a semantic validation error or warning in a Document.
type ValidationIssue struct {
	Path     string `json:"path"`
	Severity string `json:"severity"` // "error" | "warning"
	Message  string `json:"message"`
}

var validOutputTypes = map[string]bool{
	"cover":      true,
	"marquee":    true,
	"screenshot": true,
	"texture":    true,
	"wheel":      true,
}

var validBlendModes = map[string]bool{
	"colorburn":       true,
	"colordoge":       true,
	"darken":          true,
	"destinationin":   true,
	"destinationout":  true,
	"destinationatop": true,
	"difference":      true,
	"exclusion":       true,
	"hardlight":       true,
	"lighten":         true,
	"multiply":        true,
	"overlay":         true,
	"screen":          true,
	"softlight":       true,
	"sourcein":        true,
	"sourceout":       true,
	"sourceatop":      true,
	"xor":             true,
}

var validAspects = map[string]bool{
	"ignore":     true,
	"keep":       true,
	"keepexpand": true,
}

var validTransforms = map[string]bool{
	"fast":   true,
	"smooth": true,
}

var validAligns = map[string]bool{
	"left":   true,
	"center": true,
	"right":  true,
}

var validVAligns = map[string]bool{
	"top":    true,
	"middle": true,
	"bottom": true,
}

var validAxes = map[string]bool{
	"x": true,
	"y": true,
	"z": true,
}

var validSideScalings = map[string]bool{
	"width":  true,
	"height": true,
	"both":   true,
}

type attrKind int

const (
	attrString attrKind = iota
	attrIntRange
	attrIntMin
	attrIntAny
	attrFloatRange
	attrEnum
	attrBlendMode
	attrHexColor
)

type attrSpec struct {
	name     string
	required bool
	kind     attrKind
	minInt   int
	maxInt   int
	minFloat float64
	maxFloat float64
	enumVals map[string]bool
}

var effectSpecs = map[string][]attrSpec{
	"balance": {
		{name: "red", kind: attrIntRange, minInt: -255, maxInt: 255},
		{name: "green", kind: attrIntRange, minInt: -255, maxInt: 255},
		{name: "blue", kind: attrIntRange, minInt: -255, maxInt: 255},
	},
	"blur": {
		{name: "softness", required: true, kind: attrIntRange, minInt: 0, maxInt: 100},
	},
	"brightness": {
		{name: "value", required: true, kind: attrIntRange, minInt: -255, maxInt: 255},
	},
	"colorize": {
		{name: "hue", required: true, kind: attrIntRange, minInt: 0, maxInt: 359},
		{name: "saturation", kind: attrIntRange, minInt: -127, maxInt: 127},
	},
	"contrast": {
		{name: "value", required: true, kind: attrIntRange, minInt: -255, maxInt: 255},
	},
	"frame": {
		{name: "file", required: true, kind: attrString},
		{name: "x", kind: attrIntAny},
		{name: "y", kind: attrIntAny},
		{name: "width", kind: attrIntMin, minInt: 1},
		{name: "height", kind: attrIntMin, minInt: 1},
		{name: "aspect", kind: attrEnum, enumVals: validAspects},
	},
	"gamebox": {
		{name: "side", kind: attrString},
		{name: "rotate", kind: attrIntRange, minInt: 0, maxInt: 359},
		{name: "sidescaling", kind: attrEnum, enumVals: validSideScalings},
	},
	"hue": {
		{name: "value", required: true, kind: attrIntRange, minInt: 0, maxInt: 359},
	},
	"mask": {
		{name: "file", required: true, kind: attrString},
		{name: "x", kind: attrIntAny},
		{name: "y", kind: attrIntAny},
		{name: "width", kind: attrIntMin, minInt: 1},
		{name: "height", kind: attrIntMin, minInt: 1},
		{name: "aspect", kind: attrEnum, enumVals: validAspects},
	},
	"opacity": {
		{name: "value", required: true, kind: attrIntRange, minInt: 0, maxInt: 100},
	},
	"rotate": {
		{name: "degrees", required: true, kind: attrFloatRange, minFloat: -360, maxFloat: 360},
		{name: "axis", kind: attrEnum, enumVals: validAxes},
	},
	"rounded": {
		{name: "radius", required: true, kind: attrIntMin, minInt: 0},
	},
	"saturation": {
		{name: "value", required: true, kind: attrIntRange, minInt: -255, maxInt: 255},
	},
	"scanlines": {
		{name: "file", kind: attrString},
		{name: "scale", kind: attrFloatRange, minFloat: 0.1, maxFloat: 2.0},
		{name: "opacity", kind: attrIntRange, minInt: 0, maxInt: 100},
		{name: "mode", kind: attrBlendMode},
	},
	"shadow": {
		{name: "distance", required: true, kind: attrIntRange, minInt: 0, maxInt: 255},
		{name: "softness", required: true, kind: attrIntRange, minInt: 0, maxInt: 100},
		{name: "opacity", required: true, kind: attrIntRange, minInt: 0, maxInt: 100},
	},
	"stroke": {
		{name: "width", required: true, kind: attrIntMin, minInt: 0},
		{name: "color", kind: attrHexColor},
		{name: "red", kind: attrIntRange, minInt: 0, maxInt: 255},
		{name: "green", kind: attrIntRange, minInt: 0, maxInt: 255},
		{name: "blue", kind: attrIntRange, minInt: 0, maxInt: 255},
	},
}

// Validate checks a Document against the Gemba/Skyscraper artwork.xml specification
// and returns all discovered errors and warnings.
func Validate(doc Document) []ValidationIssue {
	var issues []ValidationIssue
	for i, out := range doc.Outputs {
		outPath := fmt.Sprintf("outputs[%d]", i)
		issues = append(issues, validateOutput(outPath, out)...)
	}
	return issues
}

func validateOutput(path string, out OutputNode) []ValidationIssue {
	var issues []ValidationIssue
	if out.Type == "" {
		issues = append(issues, ValidationIssue{
			Path:     path + ".type",
			Severity: "error",
			Message:  "output type is required",
		})
	} else if !validOutputTypes[out.Type] {
		issues = append(issues, ValidationIssue{
			Path:     path + ".type",
			Severity: "error",
			Message:  fmt.Sprintf("invalid output type %q", out.Type),
		})
	}

	if out.Width != nil && *out.Width <= 0 {
		issues = append(issues, ValidationIssue{
			Path:     path + ".width",
			Severity: "error",
			Message:  fmt.Sprintf("width %d must be positive", *out.Width),
		})
	}
	if out.Height != nil && *out.Height <= 0 {
		issues = append(issues, ValidationIssue{
			Path:     path + ".height",
			Severity: "error",
			Message:  fmt.Sprintf("height %d must be positive", *out.Height),
		})
	}
	if out.MPixels != nil {
		if math.IsNaN(*out.MPixels) || math.IsInf(*out.MPixels, 0) || *out.MPixels <= 0 || *out.MPixels >= 256 {
			issues = append(issues, ValidationIssue{
				Path:     path + ".mpixels",
				Severity: "error",
				Message:  fmt.Sprintf("mpixels %v must be strictly between 0 and 256", *out.MPixels),
			})
		}
	}
	if out.Aspect != "" && !validAspects[out.Aspect] {
		issues = append(issues, ValidationIssue{
			Path:     path + ".aspect",
			Severity: "error",
			Message:  fmt.Sprintf("invalid aspect %q", out.Aspect),
		})
	}
	if out.Transform != "" && !validTransforms[out.Transform] {
		issues = append(issues, ValidationIssue{
			Path:     path + ".transform",
			Severity: "error",
			Message:  fmt.Sprintf("invalid transform %q", out.Transform),
		})
	}

	for i, layer := range out.Layers {
		layerPath := fmt.Sprintf("%s.layers[%d]", path, i)
		issues = append(issues, validateLayer(layerPath, layer)...)
	}
	return issues
}

func validateLayer(path string, layer LayerNode) []ValidationIssue {
	var issues []ValidationIssue

	if layer.Mode != "" && !validBlendModes[layer.Mode] {
		issues = append(issues, ValidationIssue{
			Path:     path + ".mode",
			Severity: "error",
			Message:  fmt.Sprintf("invalid blend mode %q", layer.Mode),
		})
	}
	if layer.Opacity != nil && (*layer.Opacity < 0 || *layer.Opacity > 100) {
		issues = append(issues, ValidationIssue{
			Path:     path + ".opacity",
			Severity: "error",
			Message:  fmt.Sprintf("opacity %d must be between 0 and 100", *layer.Opacity),
		})
	}
	if layer.Width != nil && *layer.Width <= 0 {
		issues = append(issues, ValidationIssue{
			Path:     path + ".width",
			Severity: "error",
			Message:  fmt.Sprintf("width %d must be positive", *layer.Width),
		})
	}
	if layer.Height != nil && *layer.Height <= 0 {
		issues = append(issues, ValidationIssue{
			Path:     path + ".height",
			Severity: "error",
			Message:  fmt.Sprintf("height %d must be positive", *layer.Height),
		})
	}
	if layer.MPixels != nil {
		if math.IsNaN(*layer.MPixels) || math.IsInf(*layer.MPixels, 0) || *layer.MPixels <= 0 || *layer.MPixels >= 256 {
			issues = append(issues, ValidationIssue{
				Path:     path + ".mpixels",
				Severity: "error",
				Message:  fmt.Sprintf("mpixels %v must be strictly between 0 and 256", *layer.MPixels),
			})
		}
	}
	if layer.Aspect != "" && !validAspects[layer.Aspect] {
		issues = append(issues, ValidationIssue{
			Path:     path + ".aspect",
			Severity: "error",
			Message:  fmt.Sprintf("invalid aspect %q", layer.Aspect),
		})
	}
	if layer.Transform != "" && !validTransforms[layer.Transform] {
		issues = append(issues, ValidationIssue{
			Path:     path + ".transform",
			Severity: "error",
			Message:  fmt.Sprintf("invalid transform %q", layer.Transform),
		})
	}
	if layer.Align != "" && !validAligns[layer.Align] {
		issues = append(issues, ValidationIssue{
			Path:     path + ".align",
			Severity: "error",
			Message:  fmt.Sprintf("invalid align %q", layer.Align),
		})
	}
	if layer.VAlign != "" && !validVAligns[layer.VAlign] {
		issues = append(issues, ValidationIssue{
			Path:     path + ".valign",
			Severity: "error",
			Message:  fmt.Sprintf("invalid valign %q", layer.VAlign),
		})
	}

	for i, child := range layer.Children {
		childPath := fmt.Sprintf("%s.children[%d]", path, i)
		switch child.Kind {
		case "layer":
			if child.Layer == nil {
				issues = append(issues, ValidationIssue{
					Path:     childPath,
					Severity: "error",
					Message:  "child kind is \"layer\" but layer is nil",
				})
				continue
			}
			issues = append(issues, validateLayer(childPath, *child.Layer)...)
		case "effect":
			if child.Effect == nil {
				issues = append(issues, ValidationIssue{
					Path:     childPath,
					Severity: "error",
					Message:  "child kind is \"effect\" but effect is nil",
				})
				continue
			}
			issues = append(issues, validateEffect(childPath, *child.Effect)...)
		default:
			issues = append(issues, ValidationIssue{
				Path:     childPath + ".kind",
				Severity: "error",
				Message:  fmt.Sprintf("invalid child kind %q", child.Kind),
			})
		}
	}
	return issues
}

func validateEffect(path string, fx Effect) []ValidationIssue {
	var issues []ValidationIssue
	specs, ok := effectSpecs[fx.Type]
	if !ok {
		issues = append(issues, ValidationIssue{
			Path:     path,
			Severity: "error",
			Message:  fmt.Sprintf("unknown effect %q", fx.Type),
		})
		return issues
	}

	known := make(map[string]bool, len(specs))
	for _, spec := range specs {
		known[spec.name] = true
		val, present := fx.Attrs[spec.name]
		if !present || val == "" {
			if spec.required {
				issues = append(issues, ValidationIssue{
					Path:     path + "." + spec.name,
					Severity: "error",
					Message:  fmt.Sprintf("effect %q requires attribute %q", fx.Type, spec.name),
				})
			} else if present && spec.kind != attrString {
				issues = append(issues, ValidationIssue{
					Path:     path + "." + spec.name,
					Severity: "error",
					Message:  fmt.Sprintf("effect %q attribute %q cannot be empty", fx.Type, spec.name),
				})
			}
			continue
		}

		if msg := validateAttrValue(spec, val); msg != "" {
			issues = append(issues, ValidationIssue{
				Path:     path + "." + spec.name,
				Severity: "error",
				Message:  msg,
			})
		}
	}

	if len(fx.Attrs) > 0 {
		keys := make([]string, 0, len(fx.Attrs))
		for k := range fx.Attrs {
			if !known[k] {
				keys = append(keys, k)
			}
		}
		sort.Strings(keys)
		for _, k := range keys {
			issues = append(issues, ValidationIssue{
				Path:     path + "." + k,
				Severity: "warning",
				Message:  fmt.Sprintf("unknown attribute %q on effect %q", k, fx.Type),
			})
		}
	}

	return issues
}

func validateAttrValue(spec attrSpec, val string) string {
	switch spec.kind {
	case attrString:
		return ""
	case attrIntAny:
		if _, err := strconv.Atoi(val); err != nil {
			return fmt.Sprintf("attribute %q must be an integer, got %q", spec.name, val)
		}
	case attrIntMin:
		v, err := strconv.Atoi(val)
		if err != nil {
			return fmt.Sprintf("attribute %q must be an integer, got %q", spec.name, val)
		}
		if v < spec.minInt {
			return fmt.Sprintf("attribute %q must be >= %d, got %d", spec.name, spec.minInt, v)
		}
	case attrIntRange:
		v, err := strconv.Atoi(val)
		if err != nil {
			return fmt.Sprintf("attribute %q must be an integer, got %q", spec.name, val)
		}
		if v < spec.minInt || v > spec.maxInt {
			return fmt.Sprintf("attribute %q must be between %d and %d, got %d", spec.name, spec.minInt, spec.maxInt, v)
		}
	case attrFloatRange:
		v, err := strconv.ParseFloat(val, 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
			return fmt.Sprintf("attribute %q must be a number, got %q", spec.name, val)
		}
		if v < spec.minFloat || v > spec.maxFloat {
			return fmt.Sprintf("attribute %q must be between %v and %v, got %v", spec.name, spec.minFloat, spec.maxFloat, v)
		}
	case attrEnum:
		if !spec.enumVals[val] {
			return fmt.Sprintf("invalid value %q for attribute %q", val, spec.name)
		}
	case attrBlendMode:
		if !validBlendModes[val] {
			return fmt.Sprintf("invalid blend mode %q for attribute %q", val, spec.name)
		}
	case attrHexColor:
		if !isValidHexColor(val) {
			return fmt.Sprintf("attribute %q must be #RRGGBB or #RGB hex color, got %q", spec.name, val)
		}
	}
	return ""
}

func isValidHexColor(s string) bool {
	if len(s) != 4 && len(s) != 7 {
		return false
	}
	if !strings.HasPrefix(s, "#") {
		return false
	}
	for i := 1; i < len(s); i++ {
		c := s[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
			return false
		}
	}
	return true
}
