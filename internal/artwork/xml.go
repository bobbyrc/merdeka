package artwork

import (
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

type parseState struct {
	outSeq   int
	layerSeq int
	fxSeq    int
}

func (s *parseState) nextOutID() string {
	s.outSeq++
	return fmt.Sprintf("out-%d", s.outSeq)
}

func (s *parseState) nextLayerID() string {
	s.layerSeq++
	return fmt.Sprintf("layer-%d", s.layerSeq)
}

func (s *parseState) nextFxID() string {
	s.fxSeq++
	return fmt.Sprintf("fx-%d", s.fxSeq)
}

// ParseXML parses a Gemba/Skyscraper artwork.xml document using a streaming XML decoder.
func ParseXML(raw string) (Document, error) {
	dec := xml.NewDecoder(strings.NewReader(raw))
	var state parseState

	var rootFound bool
	outputs := []OutputNode{}

	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return Document{}, fmt.Errorf("parse xml: %w", err)
		}

		switch t := tok.(type) {
		case xml.StartElement:
			if rootFound {
				return Document{}, fmt.Errorf("unexpected element <%s> after root element", t.Name.Local)
			}
			if t.Name.Local != "artwork" {
				return Document{}, fmt.Errorf("expected <artwork> root element, got <%s>", t.Name.Local)
			}
			rootFound = true
			outputs, err = parseArtworkBody(dec, &state)
			if err != nil {
				return Document{}, err
			}
		case xml.CharData:
			if strings.TrimSpace(string(t)) != "" {
				return Document{}, fmt.Errorf("unexpected text content %q at top level", strings.TrimSpace(string(t)))
			}
		case xml.Comment, xml.ProcInst, xml.Directive:
			// Ignore comments, XML declaration, and directives.
		}
	}

	if !rootFound {
		return Document{}, errors.New("missing <artwork> root element")
	}

	return Document{
		Outputs: outputs,
		Raw:     raw,
	}, nil
}

func parseArtworkBody(dec *xml.Decoder, state *parseState) ([]OutputNode, error) {
	outputs := []OutputNode{}
	for {
		tok, err := dec.Token()
		if err != nil {
			return nil, fmt.Errorf("parse <artwork>: %w", err)
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if t.Name.Local != "output" {
				return nil, fmt.Errorf("unexpected element <%s> inside <artwork>", t.Name.Local)
			}
			out, err := parseOutput(dec, state, t)
			if err != nil {
				return nil, err
			}
			outputs = append(outputs, out)
		case xml.EndElement:
			if t.Name.Local == "artwork" {
				return outputs, nil
			}
		case xml.CharData:
			if strings.TrimSpace(string(t)) != "" {
				return nil, fmt.Errorf("unexpected text content %q inside <artwork>", strings.TrimSpace(string(t)))
			}
		case xml.Comment, xml.ProcInst, xml.Directive:
		}
	}
}

func parseOutput(dec *xml.Decoder, state *parseState, start xml.StartElement) (OutputNode, error) {
	out := OutputNode{
		ID: state.nextOutID(),
	}

	for _, attr := range start.Attr {
		switch attr.Name.Local {
		case "type":
			out.Type = attr.Value
		case "resource":
			out.Resource = attr.Value
		case "width":
			v, err := parseIntAttr("width", attr.Value)
			if err != nil {
				return OutputNode{}, err
			}
			out.Width = v
		case "height":
			v, err := parseIntAttr("height", attr.Value)
			if err != nil {
				return OutputNode{}, err
			}
			out.Height = v
		case "mpixels":
			v, err := parseFloatAttr("mpixels", attr.Value)
			if err != nil {
				return OutputNode{}, err
			}
			out.MPixels = v
		case "aspect":
			out.Aspect = attr.Value
		case "transform":
			out.Transform = attr.Value
		}
	}

	for {
		tok, err := dec.Token()
		if err != nil {
			return OutputNode{}, fmt.Errorf("parse <output>: %w", err)
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if t.Name.Local != "layer" {
				return OutputNode{}, fmt.Errorf("unexpected element <%s> inside <output>", t.Name.Local)
			}
			layer, err := parseLayer(dec, state, t)
			if err != nil {
				return OutputNode{}, err
			}
			out.Layers = append(out.Layers, layer)
		case xml.EndElement:
			if t.Name.Local == "output" {
				return out, nil
			}
		case xml.CharData:
			if strings.TrimSpace(string(t)) != "" {
				return OutputNode{}, fmt.Errorf("unexpected text content %q inside <output>", strings.TrimSpace(string(t)))
			}
		case xml.Comment, xml.ProcInst, xml.Directive:
		}
	}
}

func parseLayer(dec *xml.Decoder, state *parseState, start xml.StartElement) (LayerNode, error) {
	layer := LayerNode{
		ID: state.nextLayerID(),
	}

	for _, attr := range start.Attr {
		switch attr.Name.Local {
		case "resource":
			layer.Resource = attr.Value
		case "mode":
			layer.Mode = attr.Value
		case "opacity":
			v, err := parseIntAttr("opacity", attr.Value)
			if err != nil {
				return LayerNode{}, err
			}
			layer.Opacity = v
		case "x":
			v, err := parseIntAttr("x", attr.Value)
			if err != nil {
				return LayerNode{}, err
			}
			layer.X = v
		case "y":
			v, err := parseIntAttr("y", attr.Value)
			if err != nil {
				return LayerNode{}, err
			}
			layer.Y = v
		case "width":
			v, err := parseIntAttr("width", attr.Value)
			if err != nil {
				return LayerNode{}, err
			}
			layer.Width = v
		case "height":
			v, err := parseIntAttr("height", attr.Value)
			if err != nil {
				return LayerNode{}, err
			}
			layer.Height = v
		case "mpixels":
			v, err := parseFloatAttr("mpixels", attr.Value)
			if err != nil {
				return LayerNode{}, err
			}
			layer.MPixels = v
		case "aspect":
			layer.Aspect = attr.Value
		case "transform":
			layer.Transform = attr.Value
		case "align":
			layer.Align = attr.Value
		case "valign":
			layer.VAlign = attr.Value
		}
	}

	for {
		tok, err := dec.Token()
		if err != nil {
			return LayerNode{}, fmt.Errorf("parse <layer>: %w", err)
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if t.Name.Local == "layer" {
				childLayer, err := parseLayer(dec, state, t)
				if err != nil {
					return LayerNode{}, err
				}
				layer.Children = append(layer.Children, ChildItem{
					Kind:  "layer",
					Layer: &childLayer,
				})
				continue
			}
			fx, err := parseEffect(dec, state, t)
			if err != nil {
				return LayerNode{}, err
			}
			layer.Children = append(layer.Children, ChildItem{
				Kind:   "effect",
				Effect: &fx,
			})
		case xml.EndElement:
			if t.Name.Local == "layer" {
				return layer, nil
			}
		case xml.CharData:
			if strings.TrimSpace(string(t)) != "" {
				return LayerNode{}, fmt.Errorf("unexpected text content %q inside <layer>", strings.TrimSpace(string(t)))
			}
		case xml.Comment, xml.ProcInst, xml.Directive:
		}
	}
}

func parseEffect(dec *xml.Decoder, state *parseState, start xml.StartElement) (Effect, error) {
	fx := Effect{
		ID:    state.nextFxID(),
		Type:  start.Name.Local,
		Attrs: make(map[string]string, len(start.Attr)),
	}
	for _, attr := range start.Attr {
		fx.Attrs[attr.Name.Local] = attr.Value
	}

	for {
		tok, err := dec.Token()
		if err != nil {
			return Effect{}, fmt.Errorf("parse <%s>: %w", fx.Type, err)
		}
		switch t := tok.(type) {
		case xml.StartElement:
			return Effect{}, fmt.Errorf("effect <%s> cannot contain child element <%s>", fx.Type, t.Name.Local)
		case xml.EndElement:
			if t.Name.Local == fx.Type {
				return fx, nil
			}
		case xml.CharData:
			if strings.TrimSpace(string(t)) != "" {
				return Effect{}, fmt.Errorf("unexpected text content %q inside <%s>", strings.TrimSpace(string(t)), fx.Type)
			}
		case xml.Comment, xml.ProcInst, xml.Directive:
		}
	}
}

func parseIntAttr(name, val string) (*int, error) {
	n, err := strconv.Atoi(val)
	if err != nil {
		return nil, fmt.Errorf("invalid integer for attribute %q: %q", name, val)
	}
	return &n, nil
}

func parseFloatAttr(name, val string) (*float64, error) {
	f, err := strconv.ParseFloat(val, 64)
	if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
		return nil, fmt.Errorf("invalid float for attribute %q: %q", name, val)
	}
	return &f, nil
}

// SerializeXML serializes a Document into deterministic, 2-space indented XML.
func SerializeXML(doc Document) (string, error) {
	var b strings.Builder
	b.WriteString("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
	b.WriteString("<artwork>\n")

	for _, out := range doc.Outputs {
		if err := serializeOutput(&b, out); err != nil {
			return "", err
		}
	}

	b.WriteString("</artwork>\n")
	return b.String(), nil
}

func serializeOutput(b *strings.Builder, out OutputNode) error {
	b.WriteString("  <output")
	if out.Type != "" {
		writeAttr(b, "type", out.Type)
	}
	if out.Resource != "" {
		writeAttr(b, "resource", out.Resource)
	}
	if out.Width != nil {
		writeAttr(b, "width", strconv.Itoa(*out.Width))
	}
	if out.Height != nil {
		writeAttr(b, "height", strconv.Itoa(*out.Height))
	}
	if out.MPixels != nil {
		writeAttr(b, "mpixels", strconv.FormatFloat(*out.MPixels, 'f', -1, 64))
	}
	if out.Aspect != "" {
		writeAttr(b, "aspect", out.Aspect)
	}
	if out.Transform != "" {
		writeAttr(b, "transform", out.Transform)
	}

	if len(out.Layers) == 0 {
		b.WriteString("/>\n")
		return nil
	}

	b.WriteString(">\n")
	for _, layer := range out.Layers {
		if err := serializeLayer(b, layer, 2); err != nil {
			return err
		}
	}
	b.WriteString("  </output>\n")
	return nil
}

func serializeLayer(b *strings.Builder, layer LayerNode, depth int) error {
	indent := strings.Repeat("  ", depth)
	b.WriteString(indent)
	b.WriteString("<layer")

	if layer.Resource != "" {
		writeAttr(b, "resource", layer.Resource)
	}
	if layer.Mode != "" {
		writeAttr(b, "mode", layer.Mode)
	}
	if layer.Opacity != nil {
		writeAttr(b, "opacity", strconv.Itoa(*layer.Opacity))
	}
	if layer.X != nil {
		writeAttr(b, "x", strconv.Itoa(*layer.X))
	}
	if layer.Y != nil {
		writeAttr(b, "y", strconv.Itoa(*layer.Y))
	}
	if layer.Width != nil {
		writeAttr(b, "width", strconv.Itoa(*layer.Width))
	}
	if layer.Height != nil {
		writeAttr(b, "height", strconv.Itoa(*layer.Height))
	}
	if layer.MPixels != nil {
		writeAttr(b, "mpixels", strconv.FormatFloat(*layer.MPixels, 'f', -1, 64))
	}
	if layer.Aspect != "" {
		writeAttr(b, "aspect", layer.Aspect)
	}
	if layer.Transform != "" {
		writeAttr(b, "transform", layer.Transform)
	}
	if layer.Align != "" {
		writeAttr(b, "align", layer.Align)
	}
	if layer.VAlign != "" {
		writeAttr(b, "valign", layer.VAlign)
	}

	if len(layer.Children) == 0 {
		b.WriteString("/>\n")
		return nil
	}

	b.WriteString(">\n")
	for _, child := range layer.Children {
		switch child.Kind {
		case "layer":
			if child.Layer == nil {
				return errors.New("child kind is \"layer\" but layer is nil")
			}
			if err := serializeLayer(b, *child.Layer, depth+1); err != nil {
				return err
			}
		case "effect":
			if child.Effect == nil {
				return errors.New("child kind is \"effect\" but effect is nil")
			}
			if err := serializeEffect(b, *child.Effect, depth+1); err != nil {
				return err
			}
		default:
			return fmt.Errorf("invalid child kind %q", child.Kind)
		}
	}
	b.WriteString(indent)
	b.WriteString("</layer>\n")
	return nil
}

func serializeEffect(b *strings.Builder, fx Effect, depth int) error {
	if !isValidXMLName(fx.Type) {
		return fmt.Errorf("invalid effect element name %q", fx.Type)
	}

	indent := strings.Repeat("  ", depth)
	b.WriteString(indent)
	b.WriteByte('<')
	b.WriteString(fx.Type)

	if len(fx.Attrs) > 0 {
		written := make(map[string]bool, len(fx.Attrs))
		if specs, ok := effectSpecs[fx.Type]; ok {
			for _, spec := range specs {
				if val, exists := fx.Attrs[spec.name]; exists {
					writeAttr(b, spec.name, val)
					written[spec.name] = true
				}
			}
		}

		extraKeys := make([]string, 0, len(fx.Attrs))
		for k := range fx.Attrs {
			if !written[k] {
				extraKeys = append(extraKeys, k)
			}
		}
		sort.Strings(extraKeys)
		for _, k := range extraKeys {
			if !isValidXMLName(k) {
				return fmt.Errorf("invalid attribute name %q on effect %q", k, fx.Type)
			}
			writeAttr(b, k, fx.Attrs[k])
		}
	}

	b.WriteString("/>\n")
	return nil
}

func writeAttr(b *strings.Builder, name, val string) {
	b.WriteByte(' ')
	b.WriteString(name)
	b.WriteString("=\"")
	b.WriteString(escapeAttrValue(val))
	b.WriteByte('"')
}

func escapeAttrValue(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '&':
			b.WriteString("&amp;")
		case '<':
			b.WriteString("&lt;")
		case '>':
			b.WriteString("&gt;")
		case '"':
			b.WriteString("&quot;")
		default:
			b.WriteByte(s[i])
		}
	}
	return b.String()
}

func isValidXMLName(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		isLetter := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_'
		isDigit := c >= '0' && c <= '9'
		isExtra := c == '-' || c == '.' || c == ':'
		if i == 0 {
			if !isLetter {
				return false
			}
		} else if !isLetter && !isDigit && !isExtra {
			return false
		}
	}
	return true
}

// Load reads and parses an artwork.xml file from path.
// If path does not exist, it parses the embedded default artwork.xml and sets doc.Path = path.
func Load(path string) (Document, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			doc, parseErr := ParseXML(defaultArtworkXML())
			if parseErr != nil {
				return Document{}, parseErr
			}
			doc.Path = path
			return doc, nil
		}
		return Document{}, err
	}

	raw := string(data)
	doc, err := ParseXML(raw)
	if err != nil {
		return Document{}, err
	}
	doc.Path = path
	doc.Raw = raw
	return doc, nil
}

// Save serializes doc and writes it atomically to path.
func Save(path string, doc Document) error {
	raw, err := SerializeXML(doc)
	if err != nil {
		return err
	}
	return writeFileAtomic(path, []byte(raw))
}

// SaveRaw validates that raw parses cleanly as artwork.xml and writes it atomically to path.
func SaveRaw(path string, raw string) error {
	if _, err := ParseXML(raw); err != nil {
		return err
	}
	return writeFileAtomic(path, []byte(raw))
}

func writeFileAtomic(path string, data []byte) error {
	if path == "" {
		return errors.New("path cannot be empty")
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}

	tmp, err := os.CreateTemp(dir, ".artwork-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = tmp.Close()
			_ = os.Remove(tmpName)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		return err
	}
	if err := tmp.Chmod(0o644); err != nil {
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}
