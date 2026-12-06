package services

import (
	"github.com/bobbyrc/merdeka/internal/discovery"
)

// DiscoveryService provides Wails bindings for external drive enumeration,
// ROM layout presets, and root folder scanning.
type DiscoveryService struct {
	sys *SystemService
}

// NewDiscoveryService constructs a DiscoveryService backed by sys.
func NewDiscoveryService(sys *SystemService) *DiscoveryService {
	return &DiscoveryService{sys: sys}
}

// ListDrives returns external and removable drive mount points discovered on the host.
func (d *DiscoveryService) ListDrives() []discovery.DriveInfo {
	return discovery.ListDrives()
}

// ListLayouts returns all supported ROM directory and frontend layout presets.
func (d *DiscoveryService) ListLayouts() []discovery.LayoutPreset {
	return discovery.ListLayouts()
}

// ScanRoot inspects rootPath, detects or applies the layout preset, and returns mapped platforms.
func (d *DiscoveryService) ScanRoot(rootPath string, layoutOverride string) (discovery.ScanResult, error) {
	platforms, err := d.sys.ListPlatforms()
	if err != nil {
		return discovery.ScanResult{}, err
	}
	return discovery.ScanRoot(rootPath, platforms, d.sys.Folders().Cache, layoutOverride)
}
