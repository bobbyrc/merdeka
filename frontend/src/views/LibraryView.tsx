import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  ExternalLink,
  Film,
  FolderCog,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Layers,
  ListOrdered,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Wrench,
  X,
  ZoomIn,
} from "lucide-react";
import {
  CacheService,
  RunnerService,
  SystemService,
  cacheMediaUrl,
  errorMessage,
} from "../lib/api";
import type {
  AppContextProps,
  GameMetadata,
  MediaAsset,
  PlatformLibrary,
  PriorityOrder,
  ROMEntry,
  Resource,
} from "../lib/types";
import { Badge, Button, EmptyState, PathPicker, Toggle } from "../components/ui";

type StatusFilter = "all" | "complete" | "partial" | "missing";

interface MetadataDraft {
  title: string;
  releasedate: string;
  developer: string;
  publisher: string;
  players: string;
  ages: string;
  tags: string;
  rating: string;
  platform: string;
  description: string;
}

const METADATA_FIELDS: Array<{
  key: keyof MetadataDraft;
  label: string;
  placeholder: string;
  multiline?: boolean;
  fullWidth?: boolean;
}> = [
  { key: "title", label: "Title", placeholder: "Game title", fullWidth: true },
  {
    key: "releasedate",
    label: "Release Date",
    placeholder: "YYYYMMDD (e.g. 19911121)",
  },
  { key: "platform", label: "Platform", placeholder: "Platform display name" },
  { key: "developer", label: "Developer", placeholder: "Developer studio" },
  { key: "publisher", label: "Publisher", placeholder: "Publisher name" },
  { key: "players", label: "Players", placeholder: "e.g. 1-2" },
  { key: "ages", label: "Age Rating", placeholder: "e.g. 12+" },
  { key: "rating", label: "Rating (0.0–1.0)", placeholder: "e.g. 0.85" },
  {
    key: "tags",
    label: "Tags / Genres",
    placeholder: "Action, Platformer",
    fullWidth: true,
  },
  {
    key: "description",
    label: "Description",
    placeholder: "Synopsis or archival notes...",
    multiline: true,
    fullWidth: true,
  },
];

const ROM_LIST_ASSET_PILLS: Array<{ type: string; code: string; label: string }> = [
  { type: "cover", code: "C", label: "Cover" },
  { type: "screenshot", code: "S", label: "Screenshot" },
  { type: "wheel", code: "W", label: "Wheel" },
  { type: "marquee", code: "M", label: "Marquee" },
  { type: "video", code: "V", label: "Video" },
];

const MEDIA_DISPLAY_ORDER: Array<{ type: string; label: string }> = [
  { type: "screenshot", label: "Screenshot" },
  { type: "cover", label: "Cover" },
  { type: "wheel", label: "Wheel" },
  { type: "marquee", label: "Marquee" },
  { type: "texture", label: "Texture" },
  { type: "fanart", label: "Fanart" },
  { type: "backcover", label: "Back Cover" },
  { type: "video", label: "Video" },
  { type: "manual", label: "Manual" },
];

const PRIORITY_RESOURCE_TYPES: string[] = [
  "title",
  "description",
  "developer",
  "publisher",
  "releasedate",
  "players",
  "ages",
  "tags",
  "rating",
  "cover",
  "screenshot",
  "wheel",
  "marquee",
  "texture",
  "video",
  "fanart",
  "backcover",
  "manual",
];

const KNOWN_SCRAPER_SOURCES: string[] = [
  "screenscraper",
  "thegamesdb",
  "igdb",
  "mobygames",
  "arcadedb",
  "openretro",
  "worldofspectrum",
  "import",
  "esgamelist",
  "gamebase",
];

const STATUS_DOT_CLASSES: Record<string, string> = {
  complete: "bg-[#10b981] shadow-[0_0_6px_rgba(16,185,129,0.6)]",
  partial: "bg-[#f59e0b] shadow-[0_0_6px_rgba(245,158,11,0.55)]",
  missing: "bg-[#f43f5e] shadow-[0_0_6px_rgba(244,63,94,0.55)]",
};

function metadataToDraft(meta: GameMetadata): MetadataDraft {
  return {
    title: meta.title ?? "",
    releasedate: meta.releaseDate ?? "",
    developer: meta.developer ?? "",
    publisher: meta.publisher ?? "",
    players: meta.players ?? "",
    ages: meta.ages ?? "",
    tags: meta.tags ?? "",
    rating: meta.rating ?? "",
    platform: meta.platform ?? "",
    description: meta.description ?? "",
  };
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return idx === 0 ? `${val} B` : `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
}

function formatTimestamp(ts: number): string {
  if (!ts) return "—";
  const ms = ts < 1e12 ? ts * 1000 : ts;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function truncateHash(hash: string): string {
  if (!hash) return "—";
  if (hash.length <= 14) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

function isImagePath(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  return (
    !lower.endsWith(".pdf") &&
    !lower.endsWith(".txt") &&
    !lower.endsWith(".mp4") &&
    !lower.endsWith(".mkv") &&
    !lower.endsWith(".avi") &&
    !lower.endsWith(".webm")
  );
}

/**
 * LibraryView provides ROM vs. cache inspection, inline media previewing,
 * `source="user"` metadata editing, resource deletion, `priorities.xml` ordering,
 * and Skyscraper `--cache` maintenance triggers.
 */
export function LibraryView(props: AppContextProps) {
  const {
    binaryInfo,
    settings,
    platforms,
    selectedPlatform,
    onSelectPlatform,
    onNavigate,
    notify,
    jobStatus,
  } = props;

  const [inputOverride, setInputOverride] = useState("");
  const [cacheOverride, setCacheOverride] = useState("");
  const [showOverrides, setShowOverrides] = useState(false);

  const [library, setLibrary] = useState<PlatformLibrary | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [mediaVersion, setMediaVersion] = useState(1);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);

  const [showCacheTools, setShowCacheTools] = useState(false);
  const [cacheCmdUnattend, setCacheCmdUnattend] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [runningAction, setRunningAction] = useState(false);

  const [draft, setDraft] = useState<MetadataDraft>(() =>
    metadataToDraft({
      title: "",
      platform: "",
      releaseDate: "",
      developer: "",
      publisher: "",
      players: "",
      ages: "",
      tags: "",
      rating: "",
      description: "",
    })
  );
  const [initialDraft, setInitialDraft] = useState<MetadataDraft>(draft);
  const [savingMetadata, setSavingMetadata] = useState(false);

  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [showRawResources, setShowRawResources] = useState(false);

  const [copiedId, setCopiedId] = useState(false);
  const [lightboxAsset, setLightboxAsset] = useState<{
    asset: MediaAsset;
    label: string;
  } | null>(null);

  const [showPrioritiesModal, setShowPrioritiesModal] = useState(false);

  const scanSeqRef = useRef(0);
  const cacheMenuRef = useRef<HTMLDivElement | null>(null);

  const activePlatform = selectedPlatform || platforms[0]?.id || "";

  const runScan = useCallback(
    async (
      targetPlatform: string,
      inOverride: string,
      caOverride: string,
      bustMedia = false
    ) => {
      const seq = ++scanSeqRef.current;
      if (!targetPlatform) {
        setLibrary(null);
        setScanError(null);
        setScanning(false);
        return;
      }
      setScanning(true);
      setScanError(null);
      try {
        const result = await CacheService.ScanPlatform(
          targetPlatform,
          inOverride.trim(),
          caOverride.trim()
        );
        if (seq !== scanSeqRef.current) return;
        setLibrary(result);
        if (bustMedia) {
          setMediaVersion((v) => v + 1);
        }
      } catch (err) {
        if (seq !== scanSeqRef.current) return;
        const msg = errorMessage(err);
        setScanError(msg);
        notify("error", "Failed to scan platform library", msg);
      } finally {
        if (seq === scanSeqRef.current) {
          setScanning(false);
        }
      }
    },
    [notify]
  );

  useEffect(() => {
    setInputOverride("");
    setCacheOverride("");
    setShowOverrides(false);
    void runScan(activePlatform, "", "");
  }, [activePlatform, runScan]);

  // Close Cache Tools dropdown on outside click or Escape
  useEffect(() => {
    if (!showCacheTools) return;
    const handlePointer = (e: MouseEvent) => {
      if (cacheMenuRef.current && !cacheMenuRef.current.contains(e.target as Node)) {
        setShowCacheTools(false);
        setConfirmPurge(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowCacheTools(false);
        setConfirmPurge(false);
      }
    };
    window.addEventListener("mousedown", handlePointer);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handlePointer);
      window.removeEventListener("keydown", handleKey);
    };
  }, [showCacheTools]);

  // Close lightbox on Escape
  useEffect(() => {
    if (!lightboxAsset) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxAsset(null);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [lightboxAsset]);

  const entries = useMemo(() => library?.entries ?? [], [library]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (statusFilter !== "all" && entry.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        entry.fileName,
        entry.metadata.title,
        entry.metadata.developer,
        entry.metadata.publisher,
        entry.metadata.tags,
        entry.cacheId,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [entries, statusFilter, searchQuery]);

  // Keep selected ROM synced with scanned list
  useEffect(() => {
    if (filteredEntries.length === 0) {
      if (selectedFilePath !== null) {
        setSelectedFilePath(null);
      }
      return;
    }
    const stillPresent =
      selectedFilePath !== null &&
      filteredEntries.some((e) => e.filePath === selectedFilePath);
    if (!stillPresent) {
      setSelectedFilePath(filteredEntries[0].filePath);
    }
  }, [filteredEntries, selectedFilePath]);

  const selectedEntry: ROMEntry | null = useMemo(() => {
    if (!selectedFilePath) return null;
    return entries.find((e) => e.filePath === selectedFilePath) ?? null;
  }, [entries, selectedFilePath]);

  // Reset inline metadata form whenever selected ROM or its resolved metadata updates
  useEffect(() => {
    if (!selectedEntry) return;
    const next = metadataToDraft(selectedEntry.metadata);
    setDraft(next);
    setInitialDraft(next);
    setConfirmDeleteKey(null);
  }, [
    selectedEntry?.filePath,
    selectedEntry?.cacheId,
    selectedEntry?.metadata.title,
    selectedEntry?.metadata.releaseDate,
    selectedEntry?.metadata.developer,
    selectedEntry?.metadata.publisher,
    selectedEntry?.metadata.players,
    selectedEntry?.metadata.ages,
    selectedEntry?.metadata.tags,
    selectedEntry?.metadata.rating,
    selectedEntry?.metadata.platform,
    selectedEntry?.metadata.description,
  ]);

  const dirtyFields = useMemo(() => {
    const updates: Record<string, string> = {};
    for (const field of METADATA_FIELDS) {
      if (draft[field.key] !== initialDraft[field.key]) {
        updates[field.key] = draft[field.key];
      }
    }
    return updates;
  }, [draft, initialDraft]);

  const isMetadataDirty = Object.keys(dirtyFields).length > 0;

  const userOverriddenTypes = useMemo(() => {
    const set = new Set<string>();
    for (const r of selectedEntry?.resources ?? []) {
      if (r.source === "user") {
        set.add(r.type);
      }
    }
    return set;
  }, [selectedEntry]);

  const sortedSources = useMemo(() => {
    const bySource = library?.stats.bySource ?? {};
    return Object.entries(bySource)
      .filter((entry): entry is [string, number] => typeof entry[1] === "number")
      .sort((a, b) => b[1] - a[1]);
  }, [library]);

  const coveragePct = useMemo(() => {
    const total = library?.stats.totalRoms ?? 0;
    if (total === 0) return 0;
    const covered =
      (library?.stats.completeCount ?? 0) + (library?.stats.partialCount ?? 0);
    return Math.round((covered / total) * 100);
  }, [library]);

  const handleRevealPath = async (path: string) => {
    if (!path.trim()) return;
    try {
      await SystemService.RevealInFileManager(path);
    } catch (err) {
      notify("error", "Could not reveal path", errorMessage(err));
    }
  };

  const handleCopyCacheId = async (cacheId: string) => {
    try {
      await navigator.clipboard.writeText(cacheId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1500);
    } catch {
      notify("error", "Clipboard copy failed");
    }
  };

  const handleSaveMetadata = async () => {
    if (!selectedEntry || !activePlatform || !isMetadataDirty) return;
    setSavingMetadata(true);
    try {
      await CacheService.SetUserMetadata(
        activePlatform,
        cacheOverride.trim(),
        selectedEntry.cacheId,
        dirtyFields
      );
      notify(
        "success",
        "Metadata saved",
        `Updated ${Object.keys(dirtyFields).length} field(s) with source="user"`
      );
      await runScan(activePlatform, inputOverride, cacheOverride);
    } catch (err) {
      notify("error", "Failed to save metadata", errorMessage(err));
    } finally {
      setSavingMetadata(false);
    }
  };

  const handleDeleteResource = async (
    cacheId: string,
    resType: string,
    source: string
  ) => {
    if (!activePlatform) return;
    const key = `${resType}:${source}`;
    setDeletingKey(key);
    try {
      await CacheService.DeleteResource(
        activePlatform,
        cacheOverride.trim(),
        cacheId,
        resType,
        source
      );
      setConfirmDeleteKey(null);
      notify("success", "Resource deleted", `${resType} (${source})`);
      await runScan(activePlatform, inputOverride, cacheOverride, true);
    } catch (err) {
      notify("error", "Failed to delete resource", errorMessage(err));
    } finally {
      setDeletingKey(null);
    }
  };

  const handleRunCacheCommand = async (cacheCommand: string) => {
    if (!activePlatform) return;
    if (!binaryInfo?.found) {
      notify(
        "error",
        "Skyscraper binary not found",
        "Configure the Skyscraper executable in Settings first."
      );
      return;
    }
    if (jobStatus.running) {
      notify(
        "info",
        "Job already running",
        "Wait for the active Runner job to finish or cancel it first."
      );
      onNavigate("runner");
      return;
    }
    setRunningAction(true);
    try {
      await CacheService.RunCacheCommand(
        activePlatform,
        cacheCommand,
        cacheCmdUnattend
      );
      setShowCacheTools(false);
      setConfirmPurge(false);
      onNavigate("runner");
    } catch (err) {
      notify("error", "Failed to start cache command", errorMessage(err));
    } finally {
      setRunningAction(false);
    }
  };

  const handleRescrapeRom = async (entry: ROMEntry) => {
    if (!activePlatform) return;
    if (!binaryInfo?.found) {
      notify(
        "error",
        "Skyscraper binary not found",
        "Configure the Skyscraper executable in Settings before rescraping."
      );
      return;
    }
    if (jobStatus.running) {
      notify(
        "info",
        "Job already running",
        "Wait for the active Runner job to finish before starting a ROM rescrape."
      );
      onNavigate("runner");
      return;
    }
    setRunningAction(true);
    try {
      await RunnerService.Start({
        mode: "scrape",
        platform: activePlatform,
        scraper: settings.lastScraper || "screenscraper",
        romFiles: [entry.filePath],
        refresh: true,
        inputFolder: inputOverride.trim() || undefined,
        cacheFolder: cacheOverride.trim() || undefined,
      });
      onNavigate("runner");
    } catch (err) {
      notify("error", "Failed to start ROM rescrape", errorMessage(err));
    } finally {
      setRunningAction(false);
    }
  };

  const presentMediaItems = useMemo(() => {
    if (!selectedEntry?.media) return [];
    const mediaMap = selectedEntry.media;
    const seen = new Set<string>();
    const ordered: Array<{ type: string; label: string; asset: MediaAsset }> = [];

    for (const def of MEDIA_DISPLAY_ORDER) {
      const asset = mediaMap[def.type];
      if (asset && asset.exists && asset.relPath) {
        seen.add(def.type);
        ordered.push({ type: def.type, label: def.label, asset });
      }
    }
    for (const [type, asset] of Object.entries(mediaMap)) {
      if (!seen.has(type) && asset && asset.exists && asset.relPath) {
        ordered.push({
          type,
          label: type.charAt(0).toUpperCase() + type.slice(1),
          asset,
        });
      }
    }
    return ordered;
  }, [selectedEntry]);

  const hasOverrides = inputOverride.trim() !== "" || cacheOverride.trim() !== "";
  const inputDirDisplay = library?.stats.inputDir || "";
  const cacheDirDisplay = library?.stats.cacheDir || "";

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#0e1015] text-[#eef1f8]">
      {/* Top Toolbar */}
      <div className="px-4 py-3 border-b border-[#282e3f] bg-[#141720] flex flex-wrap items-center justify-between gap-3">
        {/* Left: Platform selector, path pills, rescan & override toggle */}
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-1.5">
            <label
              htmlFor="library-platform-select"
              className="text-[11px] font-semibold uppercase tracking-wider text-[#8b95b0]"
            >
              Platform
            </label>
            <select
              id="library-platform-select"
              value={activePlatform}
              onChange={(e) => onSelectPlatform(e.target.value)}
              className="h-8 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[13px] font-medium text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
            >
              {platforms.length === 0 && (
                <option value="">No platforms loaded</option>
              )}
              {activePlatform &&
                !platforms.some((p) => p.id === activePlatform) && (
                  <option value={activePlatform}>{activePlatform}</option>
                )}
              {platforms.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id}
                </option>
              ))}
            </select>
          </div>

          {/* Compact Path Summary Pills */}
          <div className="hidden xl:flex items-center gap-1.5">
            <PathPill
              label="Input"
              path={inputDirDisplay}
              overridden={inputOverride.trim() !== ""}
              onReveal={handleRevealPath}
            />
            <PathPill
              label="Cache"
              path={cacheDirDisplay}
              overridden={cacheOverride.trim() !== ""}
              onReveal={handleRevealPath}
            />
          </div>

          <Button
            variant="secondary"
            size="md"
            disabled={scanning || !activePlatform}
            onClick={() =>
              void runScan(activePlatform, inputOverride, cacheOverride, true)
            }
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-[#f59e0b] ${
                scanning ? "animate-spin" : ""
              }`}
            />
            <span>{scanning ? "Scanning..." : "Rescan"}</span>
          </Button>

          <Button
            variant={showOverrides || hasOverrides ? "primary" : "secondary"}
            size="md"
            onClick={() => setShowOverrides((v) => !v)}
            title="Use ad-hoc ROM input or cache directories for this view"
          >
            <FolderCog className="h-3.5 w-3.5" />
            <span>Override Folders</span>
            {hasOverrides && (
              <span className="ml-0.5 rounded bg-[#0e1015]/25 px-1 text-[10px] font-bold">
                ON
              </span>
            )}
          </Button>
        </div>

        {/* Right: Priorities & Cache Maintenance */}
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="md"
            disabled={!activePlatform}
            onClick={() => setShowPrioritiesModal(true)}
          >
            <ListOrdered className="h-3.5 w-3.5 text-[#38bdf8]" />
            <span>Priorities</span>
          </Button>

          <div className="relative" ref={cacheMenuRef}>
            <Button
              variant="secondary"
              size="md"
              disabled={!activePlatform || runningAction}
              onClick={() => {
                setShowCacheTools((v) => !v);
                setConfirmPurge(false);
              }}
            >
              <Wrench className="h-3.5 w-3.5 text-[#f59e0b]" />
              <span>Cache Tools</span>
              <ChevronDown className="h-3.5 w-3.5 text-[#8b95b0]" />
            </Button>

            {showCacheTools && (
              <div className="absolute right-0 top-full mt-1.5 z-30 w-80 rounded-lg border border-[#282e3f] bg-[#141720] shadow-2xl p-2 space-y-1.5">
                <div className="px-2 py-1.5 border-b border-[#282e3f] flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8b95b0]">
                    Skyscraper --cache ({activePlatform})
                  </span>
                  <Toggle
                    checked={cacheCmdUnattend}
                    onChange={setCacheCmdUnattend}
                    label="Unattend"
                  />
                </div>

                <CacheToolItem
                  title="Validate & clean orphans"
                  subtitle="cache: validate"
                  onClick={() => void handleRunCacheCommand("validate")}
                />
                <CacheToolItem
                  title="Vacuum unused ROM entries"
                  subtitle="cache: vacuum"
                  onClick={() => void handleRunCacheCommand("vacuum")}
                />
                <CacheToolItem
                  title="Generate missing report"
                  subtitle="cache: report:missing=all"
                  onClick={() => void handleRunCacheCommand("report:missing=all")}
                />

                <div className="pt-1 border-t border-[#282e3f]">
                  {!confirmPurge ? (
                    <button
                      type="button"
                      onClick={() => setConfirmPurge(true)}
                      className="w-full text-left rounded-md px-2.5 py-2 transition-colors hover:bg-[#f43f5e]/15 text-[#fb7185] flex items-center justify-between cursor-pointer"
                    >
                      <div>
                        <div className="text-[12px] font-semibold">
                          Purge platform cache
                        </div>
                        <div className="font-mono-code text-[11px] text-[#fb7185]/75">
                          cache: purge:all
                        </div>
                      </div>
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                    </button>
                  ) : (
                    <div className="rounded-md border border-[#f43f5e]/40 bg-[#f43f5e]/10 p-2.5 space-y-2">
                      <p className="text-[11px] text-[#fda4af] leading-snug">
                        Purge all cached resources for{" "}
                        <span className="font-semibold text-[#eef1f8]">
                          {activePlatform}
                        </span>
                        ? This launches in Runner.
                      </p>
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmPurge(false)}
                        >
                          Cancel
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={runningAction}
                          onClick={() => void handleRunCacheCommand("purge:all")}
                        >
                          Confirm Purge
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Override Folders Row */}
      {showOverrides && (
        <div className="px-4 py-3 border-b border-[#282e3f] bg-[#11141c] flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[260px] space-y-1">
            <label className="block text-[11px] font-medium text-[#8b95b0]">
              Override Input (ROMs) Folder
            </label>
            <PathPicker
              mode="dir"
              value={inputOverride}
              onChange={setInputOverride}
              title="Select Ad-hoc ROM Input Directory"
              placeholder="Leave blank to use effective config.ini inputFolder"
            />
          </div>
          <div className="flex-1 min-w-[260px] space-y-1">
            <label className="block text-[11px] font-medium text-[#8b95b0]">
              Override Cache Folder
            </label>
            <PathPicker
              mode="dir"
              value={cacheOverride}
              onChange={setCacheOverride}
              title="Select Ad-hoc Cache Directory"
              placeholder="Leave blank to use effective config.ini cacheFolder"
            />
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              size="md"
              disabled={scanning || !activePlatform}
              onClick={() =>
                void runScan(activePlatform, inputOverride, cacheOverride, true)
              }
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Apply & Scan</span>
            </Button>
            {hasOverrides && (
              <Button
                variant="ghost"
                size="md"
                onClick={() => {
                  setInputOverride("");
                  setCacheOverride("");
                  void runScan(activePlatform, "", "", true);
                }}
              >
                <X className="h-3.5 w-3.5" />
                <span>Reset</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Coverage Summary Strip */}
      <div className="px-4 py-2 border-b border-[#282e3f] bg-[#141720]/50 flex flex-wrap items-center gap-4">
        {/* Filterable status pills */}
        <div className="flex items-center gap-1.5">
          <StatusFilterPill
            label="All"
            count={library?.stats.totalRoms ?? 0}
            active={statusFilter === "all"}
            tone="default"
            onClick={() => setStatusFilter("all")}
          />
          <StatusFilterPill
            label="Complete"
            count={library?.stats.completeCount ?? 0}
            active={statusFilter === "complete"}
            tone="emerald"
            onClick={() => setStatusFilter("complete")}
          />
          <StatusFilterPill
            label="Partial"
            count={library?.stats.partialCount ?? 0}
            active={statusFilter === "partial"}
            tone="amber"
            onClick={() => setStatusFilter("partial")}
          />
          <StatusFilterPill
            label="Missing"
            count={library?.stats.missingCount ?? 0}
            active={statusFilter === "missing"}
            tone="rose"
            onClick={() => setStatusFilter("missing")}
          />
        </div>

        {/* Coverage progress bar + resource totals */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-24 h-1.5 rounded-full bg-[#1b1f2b] border border-[#282e3f] overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#f59e0b] to-[#10b981] transition-all duration-300"
                style={{ width: `${coveragePct}%` }}
              />
            </div>
            <span className="font-mono-code text-[11px] text-[#b4bdd4]">
              {coveragePct}% covered
            </span>
          </div>

          <span className="text-[#282e3f]">|</span>

          <div className="flex items-center gap-1.5 text-[11px] text-[#8b95b0]">
            <Database className="h-3.5 w-3.5 text-[#38bdf8]" />
            <span className="font-mono-code text-[#eef1f8]">
              {library?.stats.totalResources ?? 0}
            </span>
            <span>cached resources</span>
          </div>

          {sortedSources.length > 0 && (
            <div className="hidden lg:flex items-center gap-1">
              {sortedSources.slice(0, 5).map(([source, count]) => (
                <Badge
                  key={source}
                  variant={source === "user" ? "amber" : "default"}
                >
                  <span>{source}</span>
                  <span className="font-mono-code opacity-80">{count}</span>
                </Badge>
              ))}
              {sortedSources.length > 5 && (
                <Badge variant="default">+{sortedSources.length - 5}</Badge>
              )}
            </div>
          )}
        </div>

        {/* Search input on the right */}
        <div className="ml-auto relative w-64 max-w-full">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#5c657e]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search filename, title, developer, tags..."
            spellCheck={false}
            className="h-7 w-full rounded-md border border-[#282e3f] bg-[#0e1015] pl-8 pr-7 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              title="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8b95b0] hover:text-[#eef1f8] cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Split Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left ROM List */}
        <div className="w-[420px] shrink-0 border-r border-[#282e3f] flex flex-col overflow-hidden bg-[#11141c]">
          <div className="px-3.5 py-2 border-b border-[#282e3f] flex items-center justify-between text-[11px] text-[#8b95b0]">
            <span>
              Showing{" "}
              <span className="font-mono-code text-[#eef1f8]">
                {filteredEntries.length}
              </span>{" "}
              of{" "}
              <span className="font-mono-code text-[#eef1f8]">
                {entries.length}
              </span>{" "}
              ROMs
            </span>
            {inputDirDisplay && (
              <button
                type="button"
                onClick={() => void handleRevealPath(inputDirDisplay)}
                title={`Reveal ${inputDirDisplay}`}
                className="inline-flex items-center gap-1 text-[#8b95b0] hover:text-[#f59e0b] cursor-pointer xl:hidden"
              >
                <FolderOpen className="h-3 w-3" />
                <span>Folder</span>
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#282e3f]/50">
            {scanError ? (
              <div className="p-4">
                <EmptyState
                  icon={<AlertTriangle className="h-5 w-5 text-[#fb7185]" />}
                  title="Scan failed"
                  description={scanError}
                  action={
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        void runScan(activePlatform, inputOverride, cacheOverride)
                      }
                    >
                      Retry Scan
                    </Button>
                  }
                />
              </div>
            ) : entries.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  icon={<HardDrive className="h-5 w-5" />}
                  title="No ROMs found"
                  description={
                    inputDirDisplay
                      ? `No matching ROM files were found in "${inputDirDisplay}". Check that the directory exists and contains supported ROM formats, or point to a different folder.`
                      : "No input directory is configured for this platform yet."
                  }
                  action={
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => onNavigate("config")}
                      >
                        Configure Paths
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setShowOverrides(true)}
                      >
                        Override Folder
                      </Button>
                    </div>
                  }
                />
              </div>
            ) : filteredEntries.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  icon={<Search className="h-5 w-5" />}
                  title="No matching ROMs"
                  description="No ROMs match the active status filter and search query."
                  action={
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setStatusFilter("all");
                        setSearchQuery("");
                      }}
                    >
                      Reset Filters
                    </Button>
                  }
                />
              </div>
            ) : (
              filteredEntries.map((entry) => {
                const isSelected = entry.filePath === selectedEntry?.filePath;
                const dotClass =
                  STATUS_DOT_CLASSES[entry.status] ?? STATUS_DOT_CLASSES.missing;
                return (
                  <button
                    key={entry.filePath}
                    type="button"
                    onClick={() => {
                      if (
                        entry.filePath !== selectedEntry?.filePath &&
                        isMetadataDirty &&
                        !window.confirm("You have unsaved metadata edits. Discard changes?")
                      ) {
                        return;
                      }
                      setSelectedFilePath(entry.filePath);
                    }}
                    className={`w-full text-left px-3.5 py-2.5 transition-colors border-l-[3px] flex items-start gap-2.5 cursor-pointer ${
                      isSelected
                        ? "bg-[#1b1f2b] border-l-[#f59e0b]"
                        : "bg-transparent border-l-transparent hover:bg-[#141720]"
                    }`}
                  >
                    <span
                      className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${dotClass}`}
                      title={`Status: ${entry.status}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium text-[#eef1f8]">
                          {entry.metadata.title || entry.fileName}
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          {ROM_LIST_ASSET_PILLS.map((pill) => {
                            const present = Boolean(
                              entry.media?.[pill.type]?.exists
                            );
                            return (
                              <span
                                key={pill.type}
                                title={`${pill.label}: ${
                                  present ? "cached" : "missing"
                                }`}
                                className={`inline-flex h-4 w-4 items-center justify-center rounded text-[9px] font-bold border ${
                                  present
                                    ? "bg-[#10b981]/15 text-[#34d399] border-[#10b981]/35"
                                    : "bg-[#0e1015]/60 text-[#5c657e] border-[#282e3f]/70"
                                }`}
                              >
                                {pill.code}
                              </span>
                            );
                          })}
                        </div>
                      </div>

                      <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-[#8b95b0]">
                        <span className="font-mono-code truncate">
                          {entry.fileName}
                        </span>
                        <span className="font-mono-code shrink-0 text-[#6e7791]">
                          {formatBytes(entry.sizeBytes)}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Game Inspector */}
        <div className="flex-1 min-w-0 overflow-y-auto p-5 bg-[#0e1015]">
          {!selectedEntry ? (
            <div className="h-full flex items-center justify-center">
              <EmptyState
                icon={<Layers className="h-5 w-5" />}
                title="Select a ROM to inspect"
                description="Choose a ROM from the list to preview cached artwork and videos, edit metadata overrides, or manage individual cached resources."
              />
            </div>
          ) : (
            <div className="max-w-5xl mx-auto space-y-6">
              {/* Header */}
              <div className="rounded-lg border border-[#282e3f] bg-[#141720] p-4 flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[17px] font-semibold tracking-tight text-[#eef1f8]">
                      {selectedEntry.metadata.title || selectedEntry.fileName}
                    </h2>
                    <Badge
                      variant={
                        selectedEntry.status === "complete"
                          ? "emerald"
                          : selectedEntry.status === "partial"
                          ? "amber"
                          : "rose"
                      }
                    >
                      {selectedEntry.status}
                    </Badge>
                    {selectedEntry.metadata.releaseDate && (
                      <Badge variant="default">
                        {selectedEntry.metadata.releaseDate}
                      </Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#8b95b0]">
                    <span className="font-mono-code text-[#b4bdd4]">
                      {selectedEntry.fileName}
                    </span>
                    <span className="text-[#282e3f]">•</span>
                    <span className="font-mono-code">
                      {formatBytes(selectedEntry.sizeBytes)}
                    </span>
                    <span className="text-[#282e3f]">•</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyCacheId(selectedEntry.cacheId)}
                      title={`Copy full SHA-1 cacheId: ${selectedEntry.cacheId}`}
                      className="inline-flex items-center gap-1.5 font-mono-code text-[11px] rounded bg-[#1b1f2b] border border-[#282e3f] px-2 py-0.5 text-[#b4bdd4] hover:text-[#eef1f8] hover:border-[#f59e0b]/50 cursor-pointer"
                    >
                      <span>ID: {truncateHash(selectedEntry.cacheId)}</span>
                      {copiedId ? (
                        <Check className="h-3 w-3 text-[#10b981]" />
                      ) : (
                        <Copy className="h-3 w-3 text-[#8b95b0]" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={() => void handleRevealPath(selectedEntry.filePath)}
                    title={selectedEntry.filePath}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Reveal ROM</span>
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    disabled={runningAction || !binaryInfo?.found}
                    title={
                      binaryInfo?.found
                        ? `Rescrape using ${
                            settings.lastScraper || "screenscraper"
                          }`
                        : "Configure Skyscraper binary in Settings first"
                    }
                    onClick={() => void handleRescrapeRom(selectedEntry)}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Rescrape ROM</span>
                  </Button>
                </div>
              </div>

              {/* Media Gallery */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ImageIcon className="h-4 w-4 text-[#f59e0b]" />
                    <h3 className="text-[13px] font-semibold uppercase tracking-wider text-[#b4bdd4]">
                      Cached Media
                    </h3>
                    <Badge variant="default">{presentMediaItems.length}</Badge>
                  </div>
                  {cacheOverride.trim() !== "" && (
                    <span className="text-[11px] text-[#f59e0b]">
                      Note: Media previews stream from platform&apos;s configured cache route.
                    </span>
                  )}
                </div>

                {presentMediaItems.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#282e3f] bg-[#141720]/60 px-4 py-6 text-center text-[12px] text-[#8b95b0]">
                    No cached images, videos, or manuals found for this ROM yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {presentMediaItems.map(({ type, label, asset }) => {
                      const url = cacheMediaUrl(
                        activePlatform,
                        asset.relPath,
                        mediaVersion
                      );
                      const delKey = `${asset.type}:${asset.source}`;
                      const isConfirming = confirmDeleteKey === delKey;
                      const isDeleting = deletingKey === delKey;
                      const isVideo = type === "video";
                      const isImage = !isVideo && isImagePath(asset.relPath);

                      return (
                        <div
                          key={`${type}-${asset.source}-${asset.relPath}`}
                          className="rounded-lg border border-[#282e3f] bg-[#141720] overflow-hidden flex flex-col"
                        >
                          <div
                            className="relative h-44 flex items-center justify-center overflow-hidden border-b border-[#282e3f]"
                            style={{
                              backgroundImage:
                                "linear-gradient(45deg, #161a24 25%, transparent 25%), linear-gradient(-45deg, #161a24 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #161a24 75%), linear-gradient(-45deg, transparent 75%, #161a24 75%)",
                              backgroundSize: "16px 16px",
                              backgroundPosition:
                                "0 0, 0 8px, 8px -8px, -8px 0",
                              backgroundColor: "#0e1015",
                            }}
                          >
                            {isVideo ? (
                              <video
                                controls
                                preload="metadata"
                                src={url}
                                className="h-full w-full object-contain bg-black"
                              />
                            ) : isImage ? (
                              <button
                                type="button"
                                onClick={() => setLightboxAsset({ asset, label })}
                                className="group relative h-full w-full flex items-center justify-center p-2 cursor-zoom-in"
                                title="Click to enlarge"
                              >
                                <img
                                  src={url}
                                  alt={`${label} (${asset.source})`}
                                  className="max-h-full max-w-full object-contain drop-shadow"
                                />
                                <span className="absolute bottom-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity rounded bg-[#0e1015]/85 border border-[#282e3f] p-1 text-[#eef1f8]">
                                  <ZoomIn className="h-3.5 w-3.5" />
                                </span>
                              </button>
                            ) : (
                              <div className="flex flex-col items-center gap-2 text-[#8b95b0] px-4 text-center">
                                <Film className="h-7 w-7 text-[#38bdf8]" />
                                <span className="font-mono-code text-[11px] break-all">
                                  {asset.relPath}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="px-3 py-2 flex items-center justify-between gap-2 bg-[#141720]">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[12px] font-semibold text-[#eef1f8]">
                                  {label}
                                </span>
                                <Badge
                                  variant={
                                    asset.source === "user" ? "amber" : "sky"
                                  }
                                >
                                  {asset.source}
                                </Badge>
                              </div>
                              <div className="font-mono-code text-[11px] text-[#8b95b0]">
                                {formatBytes(asset.sizeBytes)}
                              </div>
                            </div>

                            {isConfirming ? (
                              <div className="flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={isDeleting}
                                  onClick={() => setConfirmDeleteKey(null)}
                                >
                                  No
                                </Button>
                                <Button
                                  variant="danger"
                                  size="sm"
                                  disabled={isDeleting}
                                  onClick={() =>
                                    void handleDeleteResource(
                                      selectedEntry.cacheId,
                                      asset.type,
                                      asset.source
                                    )
                                  }
                                >
                                  Delete
                                </Button>
                              </div>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                title={`Delete ${label} (${asset.source})`}
                                onClick={() => setConfirmDeleteKey(delKey)}
                                className="text-[#8b95b0] hover:text-[#fb7185]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Inline Metadata Editor (source="user") */}
              <section className="rounded-lg border border-[#282e3f] bg-[#141720] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#282e3f]">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-[14px] font-semibold text-[#eef1f8]">
                        Metadata Inspector
                      </h3>
                      <Badge variant="amber">source=&quot;user&quot; override</Badge>
                    </div>
                    <p className="mt-0.5 text-[12px] text-[#8b95b0]">
                      Edited fields are written to db.xml with{" "}
                      <span className="font-mono-code text-[#eef1f8]">
                        source=&quot;user&quot;
                      </span>{" "}
                      (always highest priority). Clear a user-overridden field to fall back to scraped sources.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="md"
                      disabled={!isMetadataDirty || savingMetadata}
                      onClick={() => setDraft(initialDraft)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Reset Unsaved</span>
                    </Button>
                    <Button
                      variant="primary"
                      size="md"
                      disabled={!isMetadataDirty || savingMetadata}
                      onClick={() => void handleSaveMetadata()}
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>
                        {savingMetadata
                          ? "Saving..."
                          : "Save Metadata (user override)"}
                      </span>
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {METADATA_FIELDS.map((field) => {
                    const isDirty = draft[field.key] !== initialDraft[field.key];
                    const hasUserOverride = userOverriddenTypes.has(field.key);
                    return (
                      <div
                        key={field.key}
                        className={field.fullWidth ? "md:col-span-2" : ""}
                      >
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <label className="text-[12px] font-medium text-[#b4bdd4]">
                            {field.label}
                          </label>
                          <div className="flex items-center gap-1.5">
                            {hasUserOverride && (
                              <span className="rounded bg-[#f59e0b]/15 border border-[#f59e0b]/35 px-1.5 py-0.2 text-[10px] font-medium text-[#fbbf24]">
                                user
                              </span>
                            )}
                            {isDirty && (
                              <span className="rounded bg-[#38bdf8]/15 border border-[#38bdf8]/35 px-1.5 py-0.2 text-[10px] font-medium text-[#7dd3fc]">
                                modified
                              </span>
                            )}
                          </div>
                        </div>

                        {field.multiline ? (
                          <textarea
                            rows={4}
                            value={draft[field.key]}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                [field.key]: e.target.value,
                              }))
                            }
                            placeholder={field.placeholder}
                            className={`w-full rounded-md border bg-[#0e1015] px-2.5 py-2 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:outline-none ${
                              isDirty
                                ? "border-[#f59e0b]/70"
                                : "border-[#282e3f] focus:border-[#f59e0b]/70"
                            }`}
                          />
                        ) : (
                          <input
                            type="text"
                            value={draft[field.key]}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                [field.key]: e.target.value,
                              }))
                            }
                            placeholder={field.placeholder}
                            className={`h-8 w-full rounded-md border bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:outline-none ${
                              isDirty
                                ? "border-[#f59e0b]/70"
                                : "border-[#282e3f] focus:border-[#f59e0b]/70"
                            }`}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Raw Cached Resources Table (collapsible) */}
              <section className="rounded-lg border border-[#282e3f] bg-[#141720] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowRawResources((v) => !v)}
                  className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#1b1f2b]/50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    {showRawResources ? (
                      <ChevronDown className="h-4 w-4 text-[#8b95b0]" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-[#8b95b0]" />
                    )}
                    <span className="text-[13px] font-semibold text-[#eef1f8]">
                      Raw Cached Resources (db.xml)
                    </span>
                    <Badge variant="default">
                      {selectedEntry.resources?.length ?? 0}
                    </Badge>
                  </div>
                  <span className="text-[11px] text-[#8b95b0]">
                    Inspect or delete per-source entries
                  </span>
                </button>

                {showRawResources && (
                  <div className="border-t border-[#282e3f] overflow-x-auto">
                    {(selectedEntry.resources?.length ?? 0) === 0 ? (
                      <div className="px-4 py-6 text-center text-[12px] text-[#8b95b0]">
                        No cached resources recorded in db.xml for this ROM.
                      </div>
                    ) : (
                      <table className="w-full text-left border-collapse text-[12px]">
                        <thead>
                          <tr className="border-b border-[#282e3f] bg-[#11141c] text-[11px] uppercase tracking-wider text-[#8b95b0]">
                            <th className="py-2 px-3 font-semibold">Type</th>
                            <th className="py-2 px-3 font-semibold">Source</th>
                            <th className="py-2 px-3 font-semibold">Updated</th>
                            <th className="py-2 px-3 font-semibold">Value</th>
                            <th className="py-2 px-3 text-right font-semibold">
                              Action
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#282e3f]/60">
                          {(selectedEntry.resources ?? []).map(
                            (res: Resource, idx: number) => {
                              const rowKey = `raw:${res.type}:${res.source}`;
                              const delKey = `${res.type}:${res.source}`;
                              const isConfirming = confirmDeleteKey === rowKey;
                              const isDeleting = deletingKey === delKey;

                              return (
                                <tr
                                  key={`${res.type}-${res.source}-${idx}`}
                                  className="hover:bg-[#1b1f2b]/40"
                                >
                                  <td className="py-2 px-3 font-mono-code text-[#eef1f8] whitespace-nowrap">
                                    {res.type}
                                  </td>
                                  <td className="py-2 px-3 whitespace-nowrap">
                                    <Badge
                                      variant={
                                        res.source === "user"
                                          ? "amber"
                                          : "default"
                                      }
                                    >
                                      {res.source}
                                    </Badge>
                                  </td>
                                  <td className="py-2 px-3 text-[#8b95b0] whitespace-nowrap">
                                    {formatTimestamp(res.timestamp)}
                                  </td>
                                  <td className="py-2 px-3 text-[#b4bdd4] max-w-md truncate">
                                    {res.value}
                                  </td>
                                  <td className="py-2 px-3 text-right whitespace-nowrap">
                                    {isConfirming ? (
                                      <div className="inline-flex items-center gap-1">
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          disabled={isDeleting}
                                          onClick={() =>
                                            setConfirmDeleteKey(null)
                                          }
                                        >
                                          Cancel
                                        </Button>
                                        <Button
                                          variant="danger"
                                          size="sm"
                                          disabled={isDeleting}
                                          onClick={() =>
                                            void handleDeleteResource(
                                              selectedEntry.cacheId,
                                              res.type,
                                              res.source
                                            )
                                          }
                                        >
                                          Delete
                                        </Button>
                                      </div>
                                    ) : (
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() =>
                                          setConfirmDeleteKey(rowKey)
                                        }
                                        className="text-[#8b95b0] hover:text-[#fb7185]"
                                        title={`Delete ${res.type} from ${res.source}`}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </Button>
                                    )}
                                  </td>
                                </tr>
                              );
                            }
                          )}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>

      {/* Lightbox Preview Modal */}
      {lightboxAsset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-6"
          onClick={() => setLightboxAsset(null)}
        >
          <div
            className="relative max-w-4xl w-full max-h-[90vh] rounded-lg border border-[#282e3f] bg-[#141720] overflow-hidden flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#282e3f] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[14px] font-semibold text-[#eef1f8]">
                  {lightboxAsset.label}
                </span>
                <Badge
                  variant={
                    lightboxAsset.asset.source === "user" ? "amber" : "sky"
                  }
                >
                  {lightboxAsset.asset.source}
                </Badge>
                <span className="font-mono-code text-[11px] text-[#8b95b0] truncate">
                  {lightboxAsset.asset.relPath} (
                  {formatBytes(lightboxAsset.asset.sizeBytes)})
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setLightboxAsset(null)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex-1 min-h-0 flex items-center justify-center p-6 bg-[#0e1015] overflow-auto">
              <img
                src={cacheMediaUrl(
                  activePlatform,
                  lightboxAsset.asset.relPath,
                  mediaVersion
                )}
                alt={lightboxAsset.label}
                className="max-h-[72vh] max-w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* Priorities Editor Modal (priorities.xml) */}
      {showPrioritiesModal && (
        <PrioritiesModal
          platform={activePlatform}
          cacheOverride={cacheOverride}
          initialPriorities={library?.priorities ?? []}
          onClose={() => setShowPrioritiesModal(false)}
          onSaved={async () => {
            setShowPrioritiesModal(false);
            notify(
              "success",
              "priorities.xml saved",
              `Updated source priorities for ${activePlatform}`
            );
            await runScan(activePlatform, inputOverride, cacheOverride);
          }}
          onError={(err) =>
            notify("error", "Failed to save priorities.xml", errorMessage(err))
          }
        />
      )}
    </div>
  );
}

interface PathPillProps {
  label: string;
  path: string;
  overridden: boolean;
  onReveal: (path: string) => void;
}

function PathPill({ label, path, overridden, onReveal }: PathPillProps) {
  return (
    <div
      title={path || `${label} folder unresolved`}
      className={`inline-flex items-center gap-1.5 h-8 rounded-md border px-2 text-[11px] max-w-[220px] ${
        overridden
          ? "border-[#f59e0b]/45 bg-[#f59e0b]/10 text-[#fbbf24]"
          : "border-[#282e3f] bg-[#0e1015] text-[#8b95b0]"
      }`}
    >
      <span className="font-semibold uppercase tracking-wider text-[10px] shrink-0">
        {label}:
      </span>
      <span className="font-mono-code truncate text-[#eef1f8]">
        {path || "—"}
      </span>
      {path && (
        <button
          type="button"
          onClick={() => onReveal(path)}
          title={`Reveal ${label} in File Manager`}
          className="shrink-0 text-[#8b95b0] hover:text-[#f59e0b] cursor-pointer"
        >
          <ExternalLink className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

interface StatusFilterPillProps {
  label: string;
  count: number;
  active: boolean;
  tone: "default" | "emerald" | "amber" | "rose";
  onClick: () => void;
}

function StatusFilterPill({
  label,
  count,
  active,
  tone,
  onClick,
}: StatusFilterPillProps) {
  const activeStyles: Record<StatusFilterPillProps["tone"], string> = {
    default: "bg-[#232838] text-[#eef1f8] border-[#3b435c]",
    emerald: "bg-[#10b981]/20 text-[#34d399] border-[#10b981]/50",
    amber: "bg-[#f59e0b]/20 text-[#fbbf24] border-[#f59e0b]/50",
    rose: "bg-[#f43f5e]/20 text-[#fb7185] border-[#f43f5e]/50",
  };
  const dotColors: Record<StatusFilterPillProps["tone"], string> = {
    default: "bg-[#8b95b0]",
    emerald: "bg-[#10b981]",
    amber: "bg-[#f59e0b]",
    rose: "bg-[#f43f5e]",
  };

  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer ${
        active
          ? activeStyles[tone]
          : "bg-[#0e1015]/70 text-[#8b95b0] border-[#282e3f] hover:text-[#eef1f8] hover:bg-[#1b1f2b]"
      }`}
    >
      {tone !== "default" && (
        <span className={`h-1.5 w-1.5 rounded-full ${dotColors[tone]}`} />
      )}
      <span>{label}</span>
      <span className="font-mono-code text-[11px] opacity-85">{count}</span>
    </button>
  );
}

interface CacheToolItemProps {
  title: string;
  subtitle: string;
  onClick: () => void;
}

function CacheToolItem({ title, subtitle, onClick }: CacheToolItemProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full text-left rounded-md px-2.5 py-2 transition-colors hover:bg-[#1b1f2b] flex items-center justify-between gap-2 cursor-pointer"
    >
      <div>
        <div className="text-[12px] font-medium text-[#eef1f8]">{title}</div>
        <div className="font-mono-code text-[11px] text-[#8b95b0]">
          {subtitle}
        </div>
      </div>
      <Play className="h-3.5 w-3.5 text-[#f59e0b] shrink-0" />
    </button>
  );
}

interface PrioritiesModalProps {
  platform: string;
  cacheOverride: string;
  initialPriorities: PriorityOrder[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onError: (err: unknown) => void;
}

function PrioritiesModal({
  platform,
  cacheOverride,
  initialPriorities,
  onClose,
  onSaved,
  onError,
}: PrioritiesModalProps) {
  const [ordersMap, setOrdersMap] = useState<Record<string, string[]>>(() => {
    const map: Record<string, string[]> = {};
    for (const t of PRIORITY_RESOURCE_TYPES) {
      map[t] = [];
    }
    for (const p of initialPriorities) {
      map[p.type] = [...(p.sources ?? [])].filter((s) => s !== "user");
    }
    return map;
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  const resourceTypes = useMemo(() => {
    const extras = Object.keys(ordersMap).filter(
      (k) => !PRIORITY_RESOURCE_TYPES.includes(k)
    );
    return [...PRIORITY_RESOURCE_TYPES, ...extras];
  }, [ordersMap]);

  const moveSource = (type: string, index: number, delta: -1 | 1) => {
    setOrdersMap((prev) => {
      const list = [...(prev[type] ?? [])];
      const nextIdx = index + delta;
      if (nextIdx < 0 || nextIdx >= list.length) return prev;
      const [item] = list.splice(index, 1);
      list.splice(nextIdx, 0, item);
      return { ...prev, [type]: list };
    });
  };

  const removeSource = (type: string, index: number) => {
    setOrdersMap((prev) => {
      const list = [...(prev[type] ?? [])];
      list.splice(index, 1);
      return { ...prev, [type]: list };
    });
  };

  const addSource = (type: string, source: string) => {
    if (!source) return;
    setOrdersMap((prev) => {
      const list = prev[type] ?? [];
      if (list.includes(source)) return prev;
      return { ...prev, [type]: [...list, source] };
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload: PriorityOrder[] = resourceTypes
        .map((type) => ({
          type,
          sources: ordersMap[type] ?? [],
        }))
        .filter((o) => (o.sources?.length ?? 0) > 0);
      await CacheService.SavePriorities(
        platform,
        cacheOverride.trim(),
        payload
      );
      await onSaved();
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] rounded-lg border border-[#282e3f] bg-[#141720] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[#282e3f] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-[#eef1f8]">
              Source Priorities ({platform})
            </h2>
            <p className="text-[12px] text-[#8b95b0]">
              Configure source fallback order per resource type in{" "}
              <span className="font-mono-code text-[#b4bdd4]">
                priorities.xml
              </span>
              .
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#0e1015]">
          {resourceTypes.map((type) => {
            const sources = ordersMap[type] ?? [];
            const availableToAdd = KNOWN_SCRAPER_SOURCES.filter(
              (s) => !sources.includes(s)
            );

            return (
              <div
                key={type}
                className="rounded-md border border-[#282e3f] bg-[#141720] px-3.5 py-2.5 flex flex-wrap items-center gap-2.5"
              >
                <div className="w-28 shrink-0 font-mono-code text-[12px] font-semibold text-[#eef1f8]">
                  {type}
                </div>

                {/* Pinned user badge */}
                <Badge variant="amber" className="shrink-0">
                  user (always highest)
                </Badge>

                {/* Ordered sources */}
                <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[200px]">
                  {sources.map((src, idx) => (
                    <div
                      key={src}
                      className="inline-flex items-center gap-1 rounded border border-[#282e3f] bg-[#1b1f2b] px-2 py-1 text-[11px] text-[#eef1f8]"
                    >
                      <span className="font-mono-code text-[#8b95b0] mr-0.5">
                        {idx + 1}.
                      </span>
                      <span className="font-medium">{src}</span>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveSource(type, idx, -1)}
                        title="Move higher"
                        className="p-0.5 text-[#8b95b0] hover:text-[#eef1f8] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === sources.length - 1}
                        onClick={() => moveSource(type, idx, 1)}
                        title="Move lower"
                        className="p-0.5 text-[#8b95b0] hover:text-[#eef1f8] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeSource(type, idx)}
                        title={`Remove ${src}`}
                        className="p-0.5 text-[#8b95b0] hover:text-[#fb7185] cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  {sources.length === 0 && (
                    <span className="text-[11px] italic text-[#5c657e]">
                      Default Skyscraper order
                    </span>
                  )}
                </div>

                {/* Add source dropdown */}
                <div className="shrink-0 flex items-center gap-1">
                  <Plus className="h-3.5 w-3.5 text-[#8b95b0]" />
                  <select
                    value=""
                    disabled={availableToAdd.length === 0}
                    onChange={(e) => addSource(type, e.target.value)}
                    className="h-7 rounded border border-[#282e3f] bg-[#0e1015] px-2 text-[11px] text-[#b4bdd4] focus:border-[#f59e0b]/70 focus:outline-none disabled:opacity-40"
                  >
                    <option value="">Add source...</option>
                    {availableToAdd.map((src) => (
                      <option key={src} value={src}>
                        {src}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
        </div>

        <div className="px-5 py-3 border-t border-[#282e3f] bg-[#141720] flex items-center justify-end gap-2">
          <Button variant="ghost" size="md" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="md"
            disabled={saving}
            onClick={() => void handleSave()}
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "Saving..." : "Save priorities.xml"}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
