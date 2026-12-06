package cache

import (
	"encoding/xml"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Resource represents a single cached metadata or media entry in db.xml.
type Resource struct {
	ID        string `json:"id"`
	Type      string `json:"type"`
	Source    string `json:"source"`
	Timestamp int64  `json:"timestamp"`
	Value     string `json:"value"`
}

// QuickID maps a ROM file path and mtime to its cached SHA-1 ID in quickid.xml.
type QuickID struct {
	FilePath  string `json:"filePath"`
	Timestamp int64  `json:"timestamp"`
	ID        string `json:"id"`
}

// PriorityOrder defines the ordered source preference for a resource type in priorities.xml.
type PriorityOrder struct {
	Type    string   `json:"type"`
	Sources []string `json:"sources"`
}

var binaryTypes = map[string]bool{
	"cover":      true,
	"screenshot": true,
	"wheel":      true,
	"marquee":    true,
	"texture":    true,
	"video":      true,
	"manual":     true,
	"fanart":     true,
	"backcover":  true,
}

var textualTypes = map[string]bool{
	"title":       true,
	"platform":    true,
	"releasedate": true,
	"developer":   true,
	"publisher":   true,
	"players":     true,
	"ages":        true,
	"tags":        true,
	"rating":      true,
	"description": true,
}

type xmlResourcesDoc struct {
	XMLName   xml.Name      `xml:"resources"`
	Resources []xmlResource `xml:"resource"`
}

type xmlResource struct {
	ID        string `xml:"id,attr"`
	SHA1      string `xml:"sha1,attr,omitempty"`
	Type      string `xml:"type,attr"`
	Source    string `xml:"source,attr"`
	Timestamp string `xml:"timestamp,attr"`
	Value     string `xml:",chardata"`
}

type xmlQuickIDsDoc struct {
	XMLName  xml.Name     `xml:"quickids"`
	QuickIDs []xmlQuickID `xml:"quickid"`
}

type xmlQuickID struct {
	FilePath  string `xml:"filepath,attr"`
	Timestamp string `xml:"timestamp,attr"`
	ID        string `xml:"id,attr"`
}

type xmlPrioritiesDoc struct {
	XMLName xml.Name           `xml:"priorities"`
	Orders  []xmlPriorityOrder `xml:"order"`
}

type xmlPriorityOrder struct {
	Type    string   `xml:"type,attr"`
	Sources []string `xml:"source"`
}

// ReadDB parses <cacheDir>/db.xml, normalizing legacy attributes and skipping
// binary resources whose underlying files do not exist inside cacheDir.
func ReadDB(cacheDir string) ([]Resource, error) {
	dbPath := filepath.Join(cacheDir, "db.xml")
	data, err := os.ReadFile(dbPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}

	var doc xmlResourcesDoc
	if err := xml.Unmarshal(data, &doc); err != nil {
		return nil, fmt.Errorf("parse db.xml: %w", err)
	}

	resources := make([]Resource, 0, len(doc.Resources))
	for _, xr := range doc.Resources {
		id := xr.ID
		if id == "" {
			id = xr.SHA1
		}
		source := xr.Source
		if source == "" {
			source = "generic"
		}
		var ts int64
		if xr.Timestamp != "" {
			ts, err = strconv.ParseInt(xr.Timestamp, 10, 64)
			if err != nil {
				return nil, fmt.Errorf("parse db.xml timestamp %q: %w", xr.Timestamp, err)
			}
		}

		if binaryTypes[xr.Type] {
			fullPath, ok := resolveCacheFile(cacheDir, xr.Value)
			if !ok {
				continue
			}
			info, err := os.Stat(fullPath)
			if err != nil || info.IsDir() {
				continue
			}
		}

		resources = append(resources, Resource{
			ID:        id,
			Type:      xr.Type,
			Source:    source,
			Timestamp: ts,
			Value:     xr.Value,
		})
	}

	return resources, nil
}

// WriteDB writes resources atomically to <cacheDir>/db.xml.
func WriteDB(cacheDir string, resources []Resource) error {
	doc := xmlResourcesDoc{
		Resources: make([]xmlResource, 0, len(resources)),
	}
	for _, r := range resources {
		doc.Resources = append(doc.Resources, xmlResource{
			ID:        r.ID,
			Type:      r.Type,
			Source:    r.Source,
			Timestamp: strconv.FormatInt(r.Timestamp, 10),
			Value:     r.Value,
		})
	}
	return writeXMLAtomically(cacheDir, "db.xml", doc)
}

// ReadQuickIDs parses <cacheDir>/quickid.xml. Returns nil, nil if the file does not exist.
func ReadQuickIDs(cacheDir string) ([]QuickID, error) {
	path := filepath.Join(cacheDir, "quickid.xml")
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}

	var doc xmlQuickIDsDoc
	if err := xml.Unmarshal(data, &doc); err != nil {
		return nil, fmt.Errorf("parse quickid.xml: %w", err)
	}

	out := make([]QuickID, 0, len(doc.QuickIDs))
	for _, xq := range doc.QuickIDs {
		var ts int64
		if xq.Timestamp != "" {
			ts, err = strconv.ParseInt(xq.Timestamp, 10, 64)
			if err != nil {
				return nil, fmt.Errorf("parse quickid.xml timestamp %q: %w", xq.Timestamp, err)
			}
		}
		out = append(out, QuickID{
			FilePath:  xq.FilePath,
			Timestamp: ts,
			ID:        xq.ID,
		})
	}
	return out, nil
}

// ReadPriorities parses <cacheDir>/priorities.xml. Returns nil, nil if the file does not exist.
func ReadPriorities(cacheDir string) ([]PriorityOrder, error) {
	path := filepath.Join(cacheDir, "priorities.xml")
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}

	var doc xmlPrioritiesDoc
	if err := xml.Unmarshal(data, &doc); err != nil {
		return nil, fmt.Errorf("parse priorities.xml: %w", err)
	}

	orders := make([]PriorityOrder, 0, len(doc.Orders))
	for _, xo := range doc.Orders {
		sources := make([]string, 0, len(xo.Sources))
		for _, s := range xo.Sources {
			trimmed := strings.TrimSpace(s)
			if trimmed != "" {
				sources = append(sources, trimmed)
			}
		}
		orders = append(orders, PriorityOrder{
			Type:    xo.Type,
			Sources: sources,
		})
	}
	return orders, nil
}

// WritePriorities writes priority orders atomically to <cacheDir>/priorities.xml.
func WritePriorities(cacheDir string, orders []PriorityOrder) error {
	doc := xmlPrioritiesDoc{
		Orders: make([]xmlPriorityOrder, 0, len(orders)),
	}
	for _, o := range orders {
		doc.Orders = append(doc.Orders, xmlPriorityOrder{
			Type:    o.Type,
			Sources: append([]string(nil), o.Sources...),
		})
	}
	return writeXMLAtomically(cacheDir, "priorities.xml", doc)
}

// SetUserMetadata updates user-sourced textual metadata entries for cacheID in db.xml.
func SetUserMetadata(cacheDir, cacheID string, updates map[string]string) error {
	if cacheID == "" {
		return fmt.Errorf("cacheID must not be empty")
	}

	keys := make([]string, 0, len(updates))
	normalized := make(map[string]string, len(updates))
	for k, v := range updates {
		typ := strings.ToLower(strings.TrimSpace(k))
		if typ == "genres" {
			typ = "tags"
		}
		if !textualTypes[typ] {
			return fmt.Errorf("unsupported metadata type %q", k)
		}
		if _, exists := normalized[typ]; !exists {
			keys = append(keys, typ)
		}
		normalized[typ] = v
	}
	sort.Strings(keys)

	resources, err := ReadDB(cacheDir)
	if err != nil {
		return err
	}

	nowMs := time.Now().UnixMilli()
	for _, typ := range keys {
		val := normalized[typ]
		filtered := make([]Resource, 0, len(resources))
		for _, r := range resources {
			if r.ID == cacheID && r.Type == typ && r.Source == "user" {
				continue
			}
			filtered = append(filtered, r)
		}
		if strings.TrimSpace(val) != "" {
			filtered = append(filtered, Resource{
				ID:        cacheID,
				Type:      typ,
				Source:    "user",
				Timestamp: nowMs,
				Value:     val,
			})
		}
		resources = filtered
	}

	return WriteDB(cacheDir, resources)
}

// DeleteResource removes matching (ID, Type, Source) entries from db.xml and deletes
// any associated binary file inside cacheDir.
func DeleteResource(cacheDir, cacheID, resType, source string) error {
	dbPath := filepath.Join(cacheDir, "db.xml")
	if _, err := os.Stat(dbPath); os.IsNotExist(err) {
		return nil
	}

	resources, err := ReadDB(cacheDir)
	if err != nil {
		return err
	}

	kept := make([]Resource, 0, len(resources))
	for _, r := range resources {
		if r.ID == cacheID && r.Type == resType && r.Source == source {
			if binaryTypes[resType] {
				if fullPath, ok := resolveCacheFile(cacheDir, r.Value); ok {
					if err := os.Remove(fullPath); err != nil && !os.IsNotExist(err) {
						return err
					}
				}
			}
			continue
		}
		kept = append(kept, r)
	}

	return WriteDB(cacheDir, kept)
}

func writeXMLAtomically(dir, fileName string, doc any) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}

	body, err := xml.MarshalIndent(doc, "", "  ")
	if err != nil {
		return err
	}
	payload := append([]byte(xml.Header), body...)
	payload = append(payload, '\n')

	tmp, err := os.CreateTemp(dir, "."+fileName+".*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()

	if _, err := tmp.Write(payload); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}

	dest := filepath.Join(dir, fileName)
	if err := os.Rename(tmpName, dest); err != nil {
		return err
	}
	cleanup = false
	return nil
}

// resolveCacheFile validates that relPath resolves strictly inside cacheDir,
// including after resolving symlinks.
func resolveCacheFile(cacheDir, relPath string) (string, bool) {
	if relPath == "" {
		return "", false
	}
	nativeRel := filepath.FromSlash(relPath)
	if filepath.IsAbs(nativeRel) {
		return "", false
	}
	cleanCache := filepath.Clean(cacheDir)
	joined := filepath.Clean(filepath.Join(cleanCache, nativeRel))
	if !isWithinRoot(cleanCache, joined, false) {
		return "", false
	}

	evalRoot, err := filepath.EvalSymlinks(cleanCache)
	if err != nil {
		return "", false
	}

	evalTarget, err := filepath.EvalSymlinks(joined)
	if err == nil {
		if !isWithinRoot(evalRoot, evalTarget, false) {
			return "", false
		}
		return joined, true
	}
	if !os.IsNotExist(err) {
		return "", false
	}

	evalParent, err := filepath.EvalSymlinks(filepath.Dir(joined))
	if err != nil || !isWithinRoot(evalRoot, evalParent, true) {
		return "", false
	}
	return joined, true
}

func isWithinRoot(root, target string, allowSame bool) bool {
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	if rel == "." {
		return allowSame
	}
	if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return false
	}
	return true
}
