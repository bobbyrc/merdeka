export type { Settings } from "../../bindings/github.com/bobbyrc/merdeka/internal/appconfig/models.js";

export type {
  BinaryInfo,
  Folders,
  FrontendInfo,
  Platform,
  ScraperModule,
  ScreenScraperCheckResult,
} from "../../bindings/github.com/bobbyrc/merdeka/internal/skyscraper/models.js";

export { SectionKind } from "../../bindings/github.com/bobbyrc/merdeka/internal/configini/models.js";
export type {
  Document as ConfigDocument,
  EffectivePlatformPaths,
  KeySpec,
  Section,
  ValidationIssue as ConfigValidationIssue,
} from "../../bindings/github.com/bobbyrc/merdeka/internal/configini/models.js";

export type {
  CacheStats,
  GameMetadata,
  MediaAsset,
  PlatformLibrary,
  PriorityOrder,
  ROMEntry,
  Resource,
} from "../../bindings/github.com/bobbyrc/merdeka/internal/cache/models.js";

export type {
  ChildItem,
  Document as ArtworkDocument,
  Effect,
  LayerNode,
  OutputNode,
  Preset,
  ValidationIssue as ArtworkValidationIssue,
} from "../../bindings/github.com/bobbyrc/merdeka/internal/artwork/models.js";

export type {
  BatchItem,
  BatchItemStatus,
  BatchRequest,
  BatchStatus,
  JobRequest,
  JobStatus,
  MatchCandidate,
  Progress,
  Prompt,
  Summary,
} from "../../bindings/github.com/bobbyrc/merdeka/internal/runner/models.js";

export type {
  DetectedPlatform,
  DriveInfo,
  LayoutPreset,
  ScanResult,
} from "../../bindings/github.com/bobbyrc/merdeka/internal/discovery/models.js";

export type { ScraperAuthStatus } from "../../bindings/github.com/bobbyrc/merdeka/services/models.js";

import type { Settings } from "../../bindings/github.com/bobbyrc/merdeka/internal/appconfig/models.js";
import type {
  BinaryInfo,
  FrontendInfo,
  Platform,
  ScraperModule,
} from "../../bindings/github.com/bobbyrc/merdeka/internal/skyscraper/models.js";
import type {
  BatchStatus,
  JobStatus,
} from "../../bindings/github.com/bobbyrc/merdeka/internal/runner/models.js";

export type NavTab =
  | "scrape"
  | "library"
  | "artwork"
  | "runner"
  | "config"
  | "settings";
export type ToastKind = "success" | "error" | "info";

export interface ToastMessage {
  id: string;
  kind: ToastKind;
  title: string;
  detail?: string;
}

export interface AppContextProps {
  binaryInfo: BinaryInfo | null;
  settings: Settings;
  platforms: Platform[];
  scrapers: ScraperModule[];
  frontends: FrontendInfo[];
  selectedPlatform: string;
  onSelectPlatform: (platform: string) => void;
  onNavigate: (tab: NavTab) => void;
  onRefreshBinary: () => Promise<void>;
  onUpdateSettings: (next: Settings) => Promise<void>;
  notify: (kind: ToastKind, title: string, detail?: string) => void;
  jobStatus: JobStatus;
  batchStatus: BatchStatus;
  logs: string[];
  onClearLogs: () => void;
}
