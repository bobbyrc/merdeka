import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  FolderOpen,
  HardDrive,
  KeyRound,
  Layers,
  Library,
  Loader2,
  Play,
  RefreshCw,
  Search,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { Badge, Button, Toggle } from "../components/ui";
import {
  ConfigService,
  DiscoveryService,
  errorMessage,
  RunnerService,
  SystemService,
} from "../lib/api";
import type {
  AppContextProps,
  BatchItemStatus,
  BatchRequest,
  DetectedPlatform,
  DriveInfo,
  LayoutPreset,
  ScanResult,
  ScraperAuthStatus,
  ScreenScraperCheckResult,
} from "../lib/types";

type FeedTab = "activity" | "console";
type ActivityFilter = "all" | "found" | "not_found" | "skipped";

interface ActivityGameItem {
  id: number;
  kind: "found" | "not_found" | "skipped";
  title: string;
  matchPct?: string;
  reason?: string;
  media: string[];
}

interface ActivityMilestoneItem {
  id: number;
  kind: "milestone" | "warning";
  title: string;
  detail?: string;
}

type ActivityItem = ActivityGameItem | ActivityMilestoneItem;

const MAX_RENDERED_FEED_ITEMS = 250;

const RE_GAME_FOUND = /---- Game '(.+)' found!/;
const RE_GAME_NOT_FOUND = /---- Game '(.+)' not found/;
const RE_GAME_MATCH_TOO_LOW = /---- Game '(.+)' match \((.+)\) too low/;
const RE_GAME_SKIPPING = /---- Skipping game '(.+?)'(?:\s|[,:.!]|$)/;
const RE_SEARCH_MATCH = /^Search match:\s*(\d+)\s*%/i;
const RE_RESULT_TITLE = /^(?:Result title|Title):\s*'([^']+)'/i;
const RE_NOW_WRITING = /Now writing '(.+)'/;

const MEDIA_FLAG_CHECKS: { pattern: RegExp; label: string }[] = [
  { pattern: /^Cover:\s*YES\b/i, label: "Cover" },
  { pattern: /^Screenshot:\s*YES\b/i, label: "Snap" },
  { pattern: /^Wheel:\s*YES\b/i, label: "Logo" },
  { pattern: /^Marquee:\s*YES\b/i, label: "Marquee" },
  { pattern: /^Video:\s*YES\b/i, label: "Video" },
  { pattern: /^Manual:\s*YES\b/i, label: "Manual" },
];

function parseActivityFeed(logs: string[]): ActivityItem[] {
  const items: ActivityItem[] = [];
  let openFound: ActivityGameItem | null = null;
  let seq = 0;

  for (let i = 0; i < logs.length; i++) {
    const trimmed = logs[i].trim();
    if (!trimmed) continue;

    let m = trimmed.match(RE_GAME_FOUND);
    if (m) {
      openFound = {
        id: seq++,
        kind: "found",
        title: m[1],
        media: [],
      };
      items.push(openFound);
      continue;
    }

    m = trimmed.match(RE_GAME_NOT_FOUND);
    if (m) {
      openFound = null;
      items.push({
        id: seq++,
        kind: "not_found",
        title: m[1],
        reason: "Not found",
        media: [],
      });
      continue;
    }

    m = trimmed.match(RE_GAME_MATCH_TOO_LOW);
    if (m) {
      openFound = null;
      items.push({
        id: seq++,
        kind: "not_found",
        title: m[1],
        reason: `Match ${m[2]} too low`,
        media: [],
      });
      continue;
    }

    m = trimmed.match(RE_GAME_SKIPPING);
    if (m) {
      openFound = null;
      items.push({
        id: seq++,
        kind: "skipped",
        title: m[1],
        reason: "Already in cache",
        media: [],
      });
      continue;
    }

    if (trimmed.includes("Resource gathering run completed")) {
      openFound = null;
      items.push({
        id: seq++,
        kind: "milestone",
        title: "Resource gathering run completed",
      });
      continue;
    }

    if (trimmed.includes("Game list generation run completed")) {
      openFound = null;
      items.push({
        id: seq++,
        kind: "milestone",
        title: "Game list generation run completed",
      });
      continue;
    }

    m = trimmed.match(RE_NOW_WRITING);
    if (m) {
      openFound = null;
      const fullPath = m[1];
      const parts = fullPath.split(/[\\/]/);
      const baseName = parts[parts.length - 1] || fullPath;
      items.push({
        id: seq++,
        kind: "milestone",
        title: `Now writing '${baseName}'`,
        detail: fullPath,
      });
      continue;
    }

    if (trimmed.includes("ScreenScraper login error")) {
      openFound = null;
      items.push({
        id: seq++,
        kind: "warning",
        title: "ScreenScraper login error",
        detail: trimmed,
      });
      continue;
    }

    if (trimmed.startsWith("---- ") || /^#\d+\/\d+/.test(trimmed)) {
      openFound = null;
      continue;
    }

    if (openFound) {
      const matchMatch = trimmed.match(RE_SEARCH_MATCH);
      if (matchMatch) {
        openFound.matchPct = `${matchMatch[1]}%`;
        continue;
      }

      const titleMatch = trimmed.match(RE_RESULT_TITLE);
      if (titleMatch && titleMatch[1].trim()) {
        openFound.title = titleMatch[1].trim();
        continue;
      }

      for (const check of MEDIA_FLAG_CHECKS) {
        if (check.pattern.test(trimmed)) {
          if (!openFound.media.includes(check.label)) {
            openFound.media.push(check.label);
          }
          break;
        }
      }
    }
  }

  return items.reverse();
}

type ConsoleLineTone = "error" | "found" | "missing" | "progress" | "info";

function classifyConsoleLine(line: string): ConsoleLineTone {
  if (
    /\b(ERROR|FATAL|Cannot|Forcing thread|failed|login error)\b/i.test(line) ||
    line.startsWith("ERR:")
  ) {
    return "error";
  }
  if (/found!\s*:\)/i.test(line) || /\bcompleted\b/i.test(line)) {
    return "found";
  }
  if (
    /\bnot found\b/i.test(line) ||
    /\bSkipping\b/i.test(line) ||
    /too low/i.test(line)
  ) {
    return "missing";
  }
  if (/^#\d+\/\d+/.test(line.trim()) || /Now writing/i.test(line)) {
    return "progress";
  }
  return "info";
}

function consoleToneClass(tone: ConsoleLineTone): string {
  switch (tone) {
    case "error":
      return "text-[#fb7185]";
    case "found":
      return "text-[#34d399]";
    case "missing":
      return "text-[#fbbf24]";
    case "progress":
      return "text-[#7dd3fc]";
    default:
      return "text-[#b4bdd4]";
  }
}

function renderHighlightedLine(line: string, query: string) {
  if (line === "") return "\u00a0";
  const q = query.trim();
  if (!q) return line;
  const lowerLine = line.toLowerCase();
  const lowerQ = q.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let matchIdx = lowerLine.indexOf(lowerQ, cursor);
  let key = 0;

  while (matchIdx !== -1) {
    if (matchIdx > cursor) {
      parts.push(line.slice(cursor, matchIdx));
    }
    parts.push(
      <mark
        key={key++}
        className="rounded bg-[#f59e0b]/30 px-0.5 text-[#fef3c7]"
      >
        {line.slice(matchIdx, matchIdx + q.length)}
      </mark>
    );
    cursor = matchIdx + q.length;
    matchIdx = lowerLine.indexOf(lowerQ, cursor);
  }
  if (cursor < line.length) {
    parts.push(line.slice(cursor));
  }
  return parts;
}

function renderScreenScraperCheckBanner(result: ScreenScraperCheckResult) {
  const tone = result.valid
    ? {
        box: "border-[#10b981]/35 bg-[#10b981]/10 text-[#34d399]",
        Icon: CheckCircle2,
      }
    : result.status === "invalid"
      ? {
          box: "border-[#f43f5e]/35 bg-[#f43f5e]/10 text-[#fb7185]",
          Icon: AlertCircle,
        }
      : {
          box: "border-[#f59e0b]/35 bg-[#f59e0b]/10 text-[#fbbf24]",
          Icon: AlertTriangle,
        };

  const { Icon } = tone;
  return (
    <div
      className={`flex items-start gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] leading-snug ${tone.box}`}
    >
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{result.message}</span>
    </div>
  );
}

function formatStageLabel(stage: string): {
  label: string;
  variant: "default" | "amber" | "emerald" | "rose" | "sky";
} {
  switch (stage) {
    case "scraping":
      return { label: "Scraping", variant: "sky" };
    case "generating":
      return { label: "Generating Artwork", variant: "amber" };
    case "syncing":
      return { label: "Syncing Imgs/", variant: "sky" };
    case "done":
      return { label: "Completed", variant: "emerald" };
    case "cancelled":
      return { label: "Cancelled", variant: "rose" };
    default:
      return { label: "Starting", variant: "default" };
  }
}

function renderBatchRowPill(
  item: BatchItemStatus,
  romCurrent: number,
  romTotal: number
) {
  switch (item.state) {
    case "scraping":
      return (
        <Badge variant="sky" className="tabular-nums">
          <Loader2 className="h-3 w-3 animate-spin" />
          {romTotal > 0 ? `Scraping ${romCurrent}/${romTotal}` : "Scraping…"}
        </Badge>
      );
    case "generating":
      return (
        <Badge variant="amber">
          <Loader2 className="h-3 w-3 animate-spin" />
          Generating…
        </Badge>
      );
    case "syncing":
      return (
        <Badge variant="sky">
          <Loader2 className="h-3 w-3 animate-spin" />
          Syncing Imgs/
        </Badge>
      );
    case "done":
      return (
        <Badge variant="emerald" className="tabular-nums">
          <Check className="h-3 w-3" />
          {item.found}
        </Badge>
      );
    case "error":
      return (
        <Badge variant="rose">
          <XCircle className="h-3 w-3" />
          Error
        </Badge>
      );
    case "cancelled":
      return <Badge variant="default">Cancelled</Badge>;
    default:
      return (
        <Badge variant="default">
          <Clock className="h-3 w-3" />
          Queued
        </Badge>
      );
  }
}

export function QuickScrapeView(props: AppContextProps) {
  const {
    binaryInfo,
    settings,
    platforms,
    scrapers,
    jobStatus,
    batchStatus,
    logs,
    notify,
    onNavigate,
    onClearLogs,
  } = props;

  // Discovery state
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [drivesLoading, setDrivesLoading] = useState(false);
  const [layouts, setLayouts] = useState<LayoutPreset[]>([]);
  const [selectedRoot, setSelectedRoot] = useState("");
  const [layoutOverride, setLayoutOverride] = useState("auto");
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);

  // Platform selection & inline mapping overrides
  const [selectedFolders, setSelectedFolders] = useState<Set<string>>(
    () => new Set()
  );
  const [platformOverrides, setPlatformOverrides] = useState<
    Record<string, string>
  >({});
  const [editingMapping, setEditingMapping] = useState<Record<string, boolean>>(
    {}
  );
  const [showEmptyFolders, setShowEmptyFolders] = useState(false);
  const [platformFilter, setPlatformFilter] = useState("");

  // Scraping options
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [scraper, setScraper] = useState("screenscraper");
  const [videos, setVideos] = useState(false);
  const [manuals, setManuals] = useState(false);
  const [interactive, setInteractive] = useState(false);
  const [refresh, setRefresh] = useState(false);
  const [gatherOnly, setGatherOnly] = useState(false);
  const [generateOnly, setGenerateOnly] = useState(false);
  const [showMoreOptions, setShowMoreOptions] = useState(false);

  // Scraper credentials popover
  const [authStatus, setAuthStatus] = useState<ScraperAuthStatus | null>(null);
  const [credsOpen, setCredsOpen] = useState(false);
  const [credPrimary, setCredPrimary] = useState("");
  const [credSecondary, setCredSecondary] = useState("");
  const [credsSaving, setCredsSaving] = useState(false);
  const [ssChecking, setSsChecking] = useState(false);
  const [ssCheckResult, setSsCheckResult] =
    useState<ScreenScraperCheckResult | null>(null);

  // Batch launch & right-pane feed tabs
  const [startingBatch, setStartingBatch] = useState(false);
  const [dismissedBatchId, setDismissedBatchId] = useState<string | null>(null);
  const [feedTab, setFeedTab] = useState<FeedTab>("activity");
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>("all");
  const [consoleSearch, setConsoleSearch] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const [copiedLogs, setCopiedLogs] = useState(false);

  const didInitFromSettingsRef = useRef(false);
  const scanRequestSeqRef = useRef(0);
  const ssCheckSeqRef = useRef(0);
  const consoleEndRef = useRef<HTMLDivElement | null>(null);

  const persistRootSettings = useCallback(
    (rootPath: string, layout: string) => {
      void SystemService.GetSettings()
        .catch(() => settings)
        .then((current) =>
          SystemService.SaveSettings({
            ...current,
            lastRomsRoot: rootPath,
            lastLayout: layout,
          })
        )
        .catch(() => {
          // Quiet persistence; avoid failing scan UX on settings write error
        });
    },
    [settings]
  );

  const performScan = useCallback(
    async (rootPath: string, layout: string, shouldPersist: boolean) => {
      const trimmed = rootPath.trim();
      if (!trimmed) return;

      const reqSeq = ++scanRequestSeqRef.current;
      setScanning(true);
      setScanError("");
      setSelectedRoot(trimmed);
      setLayoutOverride(layout || "auto");

      if (shouldPersist) {
        persistRootSettings(trimmed, layout || "auto");
      }

      try {
        const result = await DiscoveryService.ScanRoot(
          trimmed,
          layout === "auto" ? "" : layout
        );
        if (reqSeq !== scanRequestSeqRef.current) return;

        setScanResult(result);
        const discovered = result.platforms ?? [];
        const initialSelected = new Set<string>();
        for (const p of discovered) {
          if (p.mapped && p.romCount > 0) {
            initialSelected.add(p.folderPath);
          }
        }
        setSelectedFolders(initialSelected);
        setPlatformOverrides({});
        setEditingMapping({});
        setPlatformFilter("");
      } catch (err) {
        if (reqSeq !== scanRequestSeqRef.current) return;
        const msg = errorMessage(err);
        setScanError(msg);
        setScanResult(null);
      } finally {
        if (reqSeq === scanRequestSeqRef.current) {
          setScanning(false);
        }
      }
    },
    [persistRootSettings]
  );

  const refreshDrives = useCallback(async () => {
    setDrivesLoading(true);
    try {
      const list = await DiscoveryService.ListDrives();
      setDrives(Array.isArray(list) ? list : []);
    } catch {
      setDrives([]);
    } finally {
      setDrivesLoading(false);
    }
  }, []);

  // Load drives and layout presets on mount
  useEffect(() => {
    void refreshDrives();
    void DiscoveryService.ListLayouts()
      .then((list) => {
        if (Array.isArray(list)) {
          setLayouts(list);
        }
      })
      .catch(() => {
        // Ignore; fallback option still available
      });
  }, [refreshDrives]);

  // Auto-load lastRomsRoot from settings once hydrated
  useEffect(() => {
    if (didInitFromSettingsRef.current) return;
    const savedRoot = settings.lastRomsRoot?.trim();
    if (!savedRoot) return;
    didInitFromSettingsRef.current = true;
    const savedLayout = settings.lastLayout?.trim() || "auto";
    void performScan(savedRoot, savedLayout, false);
  }, [settings.lastRomsRoot, settings.lastLayout, performScan]);

  // Fetch scraper credential status whenever selected scraper changes
  const refreshAuthStatus = useCallback(async (targetScraper: string) => {
    if (!targetScraper) {
      setAuthStatus(null);
      return;
    }
    try {
      const status = await ConfigService.GetScraperAuthStatus(targetScraper);
      setAuthStatus(status);
    } catch {
      setAuthStatus(null);
    }
  }, []);

  useEffect(() => {
    setCredsOpen(false);
    setCredPrimary("");
    setCredSecondary("");
    ssCheckSeqRef.current += 1;
    setSsChecking(false);
    setSsCheckResult(null);
    void refreshAuthStatus(scraper);
  }, [scraper, refreshAuthStatus]);

  // Auto-scroll raw console when visible and enabled
  useEffect(() => {
    if (feedTab === "console" && autoScroll && consoleEndRef.current) {
      consoleEndRef.current.scrollIntoView({ behavior: "auto" });
    }
  }, [logs, feedTab, autoScroll]);

  const handleBrowseFolder = async () => {
    try {
      const picked = await SystemService.PickDirectory(
        "Select SD Card or ROMs Folder",
        selectedRoot
      );
      if (picked && picked.trim() !== "") {
        didInitFromSettingsRef.current = true;
        await performScan(picked, layoutOverride, true);
      }
    } catch {
      // User cancelled native picker
    }
  };

  const handlePickDrive = (drive: DriveInfo) => {
    didInitFromSettingsRef.current = true;
    void performScan(drive.path, layoutOverride, true);
  };

  const handleLayoutChange = (nextLayout: string) => {
    setLayoutOverride(nextLayout);
    if (selectedRoot.trim()) {
      didInitFromSettingsRef.current = true;
      void performScan(selectedRoot, nextLayout, true);
    }
  };

  const handleRescan = () => {
    if (!selectedRoot.trim()) return;
    void performScan(selectedRoot, layoutOverride, false);
  };

  const discoveredPlatforms = useMemo(
    () => scanResult?.platforms ?? [],
    [scanResult]
  );

  const visiblePlatforms = useMemo(() => {
    if (showEmptyFolders) return discoveredPlatforms;
    return discoveredPlatforms.filter((p) => p.romCount > 0);
  }, [discoveredPlatforms, showEmptyFolders]);

  const getEffectivePlatformId = useCallback(
    (p: DetectedPlatform) => {
      if (Object.prototype.hasOwnProperty.call(platformOverrides, p.folderPath)) {
        return platformOverrides[p.folderPath];
      }
      return p.platformId;
    },
    [platformOverrides]
  );

  const filteredPlatforms = useMemo(() => {
    const q = platformFilter.trim().toLowerCase();
    if (!q) return visiblePlatforms;
    return visiblePlatforms.filter((p) => {
      const eff = getEffectivePlatformId(p).toLowerCase();
      return (
        p.folderName.toLowerCase().includes(q) ||
        p.platformName.toLowerCase().includes(q) ||
        eff.includes(q)
      );
    });
  }, [visiblePlatforms, platformFilter, getEffectivePlatformId]);

  const platformsWithRomsCount = useMemo(
    () => discoveredPlatforms.filter((p) => p.romCount > 0).length,
    [discoveredPlatforms]
  );

  const selectedItems = useMemo(() => {
    return discoveredPlatforms.filter((p) => {
      if (!selectedFolders.has(p.folderPath)) return false;
      const pid = getEffectivePlatformId(p);
      return pid.trim() !== "";
    });
  }, [discoveredPlatforms, selectedFolders, getEffectivePlatformId]);

  const selectedTotalRoms = useMemo(
    () => selectedItems.reduce((sum, p) => sum + (p.romCount || 0), 0),
    [selectedItems]
  );

  const selectedCachedCount = useMemo(
    () =>
      selectedItems.reduce(
        (sum, p) => sum + Math.min(p.cachedCount || 0, p.romCount || 0),
        0
      ),
    [selectedItems]
  );

  const selectedNewCount = useMemo(
    () =>
      selectedItems.reduce(
        (sum, p) => sum + Math.max(0, (p.romCount || 0) - (p.cachedCount || 0)),
        0
      ),
    [selectedItems]
  );

  const toggleFolder = (p: DetectedPlatform) => {
    const pid = getEffectivePlatformId(p);
    if (!pid) return;
    setSelectedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(p.folderPath)) {
        next.delete(p.folderPath);
      } else {
        next.add(p.folderPath);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    const next = new Set<string>();
    for (const p of visiblePlatforms) {
      if (getEffectivePlatformId(p)) {
        next.add(p.folderPath);
      }
    }
    setSelectedFolders(next);
  };

  const handleSelectNone = () => {
    setSelectedFolders(new Set());
  };

  const handleAssignPlatform = (p: DetectedPlatform, platformId: string) => {
    setPlatformOverrides((prev) => ({
      ...prev,
      [p.folderPath]: platformId,
    }));
    setEditingMapping((prev) => ({
      ...prev,
      [p.folderPath]: false,
    }));
    setSelectedFolders((prev) => {
      const next = new Set(prev);
      if (platformId.trim() !== "") {
        next.add(p.folderPath);
      } else {
        next.delete(p.folderPath);
      }
      return next;
    });
  };

  const selectedScraperObj = useMemo(
    () => scrapers.find((s) => s.id === scraper) ?? null,
    [scrapers, scraper]
  );

  const isSingleKeyScraper =
    scraper === "mobygames" || scraper === "thegamesdb";
  const isClientPairScraper = scraper === "igdb";
  const scraperSupportsCreds =
    selectedScraperObj === null || selectedScraperObj.credsMode !== "none";

  const handleSaveCreds = async () => {
    const primary = credPrimary.trim();
    const secondary = credSecondary.trim();

    let combined = "";
    if (isSingleKeyScraper) {
      if (!primary) {
        notify("error", "API key required", "Enter your API key or click Clear.");
        return;
      }
      combined = primary;
    } else {
      if (!primary || !secondary) {
        notify(
          "error",
          isClientPairScraper
            ? "Client ID and Secret required"
            : "Username and password required"
        );
        return;
      }
      combined = `${primary}:${secondary}`;
    }

    setCredsSaving(true);
    try {
      await ConfigService.SaveScraperCreds(scraper, combined);
      await refreshAuthStatus(scraper);
      setCredsOpen(false);
      setCredPrimary("");
      setCredSecondary("");
      notify(
        "success",
        "Credentials saved",
        `Saved ${selectedScraperObj?.name ?? scraper} login to config.ini.`
      );
    } catch (err) {
      notify("error", "Failed to save credentials", errorMessage(err));
    } finally {
      setCredsSaving(false);
    }
  };

  const handleClearCreds = async () => {
    setCredsSaving(true);
    ssCheckSeqRef.current += 1;
    setSsChecking(false);
    setSsCheckResult(null);
    try {
      await ConfigService.SaveScraperCreds(scraper, "");
      await refreshAuthStatus(scraper);
      setCredsOpen(false);
      setCredPrimary("");
      setCredSecondary("");
      notify(
        "info",
        "Credentials cleared",
        `Removed ${selectedScraperObj?.name ?? scraper} login from config.ini.`
      );
    } catch (err) {
      notify("error", "Failed to clear credentials", errorMessage(err));
    } finally {
      setCredsSaving(false);
    }
  };

  const handleVerifyScreenScraper = async (useSavedOnly = false) => {
    if (scraper !== "screenscraper") return;
    const trimmedUser = credPrimary.trim();
    const hasTypedCreds =
      !useSavedOnly && trimmedUser !== "" && credSecondary.trim() !== "";
    if (!hasTypedCreds && !authStatus?.configured) {
      return;
    }

    const credsOverride = hasTypedCreds
      ? `${trimmedUser}:${credSecondary}`
      : "";
    const reqSeq = ++ssCheckSeqRef.current;
    setSsChecking(true);
    setSsCheckResult(null);

    try {
      const result = await ConfigService.VerifyScreenScraperLogin(credsOverride);
      if (reqSeq !== ssCheckSeqRef.current) return;
      setSsCheckResult(result);
      if (useSavedOnly && !result.valid) {
        notify(
          "error",
          result.status === "invalid"
            ? "ScreenScraper login invalid"
            : "ScreenScraper check failed",
          result.message
        );
      }
    } catch (err) {
      if (reqSeq !== ssCheckSeqRef.current) return;
      const message = errorMessage(err);
      setSsCheckResult({
        valid: false,
        status: "error",
        message,
      });
      if (useSavedOnly) {
        notify("error", "ScreenScraper check failed", message);
      }
    } finally {
      if (reqSeq === ssCheckSeqRef.current) {
        setSsChecking(false);
      }
    }
  };

  const isBatchRunning = batchStatus.running;
  const isSingleJobRunning = !batchStatus.running && jobStatus.running;

  const handleStartBatch = async () => {
    if (selectedItems.length === 0 || isBatchRunning || isSingleJobRunning) {
      return;
    }

    const req: BatchRequest = {
      items: selectedItems.map((p) => ({
        platform: getEffectivePlatformId(p),
        folderName: p.folderName,
        inputFolder: p.inputFolder,
        gameListFolder: p.gameListFolder,
        mediaFolder: p.mediaFolder,
        frontend: p.frontend,
        postCopyImgsDir: p.postCopyImgsDir || undefined,
        romCount: p.romCount,
      })),
      scraper,
      runScrape: !generateOnly,
      runGenerate: !gatherOnly,
      onlyMissing,
      refresh,
      videos,
      manuals,
      interactive: Boolean(
        selectedScraperObj?.supportsInteractive && interactive
      ),
    };

    setStartingBatch(true);
    setDismissedBatchId(null);
    setCredsOpen(false);
    setShowMoreOptions(false);
    setFeedTab("activity");
    try {
      await RunnerService.StartBatch(req);
    } catch (err) {
      notify("error", "Failed to start batch", errorMessage(err));
    } finally {
      setStartingBatch(false);
    }
  };

  const handleStopBatch = async () => {
    try {
      await RunnerService.CancelBatch();
    } catch (err) {
      notify("error", "Failed to stop batch", errorMessage(err));
    }
  };

  const handleCopyLogs = async () => {
    try {
      await navigator.clipboard.writeText(logs.join("\n"));
      setCopiedLogs(true);
      window.setTimeout(() => setCopiedLogs(false), 1800);
    } catch {
      notify("error", "Could not copy logs to clipboard");
    }
  };

  const batchItems = useMemo(() => batchStatus.items ?? [], [batchStatus.items]);
  const showBatchPanel =
    isBatchRunning ||
    (batchItems.length > 0 && batchStatus.batchId !== dismissedBatchId);

  const batchItemLookup = useMemo(() => {
    const byKey = new Map<string, BatchItemStatus>();
    const byFolder = new Map<string, BatchItemStatus>();
    for (const item of batchItems) {
      byKey.set(`${item.folderName}::${item.platform}`, item);
      if (!byFolder.has(item.folderName)) {
        byFolder.set(item.folderName, item);
      }
    }
    return { byKey, byFolder };
  }, [batchItems]);

  const completedCount = useMemo(
    () => batchItems.filter((i) => i.state === "done").length,
    [batchItems]
  );

  const stageBadge = formatStageLabel(batchStatus.currentStage);

  const progress = jobStatus.progress;
  const romCurrent = progress?.current ?? 0;
  const romTotal = progress?.total ?? 0;
  const romFinishedCount = (progress?.found ?? 0) + (progress?.notFound ?? 0);
  const romCompletedInStep =
    romTotal > 0
      ? Math.min(
          romTotal,
          romFinishedCount > 0 ? romFinishedCount : Math.max(0, romCurrent - 1)
        )
      : 0;
  const romPct =
    romTotal > 0
      ? Math.min(
          jobStatus.running ? 99 : 100,
          Math.round((romCompletedInStep / romTotal) * 100)
        )
      : 0;

  const activeBatchItem = useMemo(() => {
    if (batchItems.length === 0) return null;
    if (
      isBatchRunning &&
      batchStatus.currentIndex >= 0 &&
      batchStatus.currentIndex < batchItems.length
    ) {
      return batchItems[batchStatus.currentIndex];
    }
    return (
      batchItems.find(
        (i) =>
          i.state === "scraping" ||
          i.state === "generating" ||
          i.state === "syncing"
      ) ?? null
    );
  }, [batchItems, isBatchRunning, batchStatus.currentIndex]);

  const totalBatchRoms = useMemo(
    () => batchItems.reduce((sum, item) => sum + (item.romCount || 0), 0),
    [batchItems]
  );

  const completedBatchRoms = useMemo(() => {
    if (totalBatchRoms === 0) return 0;
    if (!isBatchRunning && batchStatus.currentStage === "done") {
      return totalBatchRoms;
    }
    const twoStage = !gatherOnly && !generateOnly;
    let weightedDone = 0;
    for (const item of batchItems) {
      const weight = item.romCount || 0;
      if (item.state === "done" || item.state === "error") {
        weightedDone += weight;
      }
    }
    if (
      activeBatchItem &&
      activeBatchItem.state !== "done" &&
      activeBatchItem.state !== "error"
    ) {
      const weight = activeBatchItem.romCount || 0;
      const stepFrac =
        romTotal > 0 ? Math.min(1, romCompletedInStep / romTotal) : 0;
      let itemFrac = 0;
      if (twoStage) {
        if (activeBatchItem.state === "scraping") {
          itemFrac = 0.7 * stepFrac;
        } else if (activeBatchItem.state === "generating") {
          itemFrac = 0.7 + 0.27 * stepFrac;
        } else if (activeBatchItem.state === "syncing") {
          itemFrac = 0.98;
        }
      } else {
        if (
          activeBatchItem.state === "scraping" ||
          activeBatchItem.state === "generating"
        ) {
          itemFrac = 0.96 * stepFrac;
        } else if (activeBatchItem.state === "syncing") {
          itemFrac = 0.98;
        }
      }
      weightedDone += Math.floor(weight * itemFrac);
    }
    const maxRunning = Math.max(0, totalBatchRoms - 1);
    return isBatchRunning
      ? Math.min(maxRunning, weightedDone)
      : Math.min(totalBatchRoms, weightedDone);
  }, [
    totalBatchRoms,
    isBatchRunning,
    batchStatus.currentStage,
    batchItems,
    activeBatchItem,
    romCompletedInStep,
    romTotal,
    gatherOnly,
    generateOnly,
  ]);

  const overallProgressPct = useMemo(() => {
    if (!isBatchRunning && batchStatus.currentStage === "done") return 100;
    const cap = isBatchRunning ? 99 : 100;
    if (totalBatchRoms > 0) {
      return Math.min(cap, Math.round((completedBatchRoms / totalBatchRoms) * 100));
    }
    if (batchStatus.totalItems > 0) {
      return Math.min(cap, Math.round((completedCount / batchStatus.totalItems) * 100));
    }
    return 0;
  }, [
    isBatchRunning,
    batchStatus.currentStage,
    totalBatchRoms,
    completedBatchRoms,
    batchStatus.totalItems,
    completedCount,
  ]);

  // Live KPI aggregates (avoid double counting finished vs active scraping item)
  const activeScrapingItem = useMemo(
    () => batchItems.find((i) => i.state === "scraping") ?? null,
    [batchItems]
  );

  const liveTotalFound = useMemo(() => {
    const recorded = batchItems.reduce((sum, i) => sum + (i.found || 0), 0);
    const active =
      isBatchRunning &&
      jobStatus.running &&
      activeScrapingItem &&
      activeScrapingItem.found === 0
        ? progress?.found ?? 0
        : 0;
    return recorded + active;
  }, [batchItems, isBatchRunning, jobStatus.running, activeScrapingItem, progress?.found]);

  const liveTotalNotFoundOrSkipped = useMemo(() => {
    const recorded = batchItems.reduce((sum, i) => sum + (i.skipped || 0), 0);
    const active =
      isBatchRunning &&
      jobStatus.running &&
      activeScrapingItem &&
      activeScrapingItem.skipped === 0
        ? progress?.notFound ?? 0
        : 0;
    return recorded + active;
  }, [
    batchItems,
    isBatchRunning,
    jobStatus.running,
    activeScrapingItem,
    progress?.notFound,
  ]);

  // Options badge count
  const nonDefaultOptionsCount = useMemo(() => {
    let count = 0;
    if (scraper !== "screenscraper") count++;
    if (videos) count++;
    if (manuals) count++;
    if (selectedScraperObj?.supportsInteractive && interactive) count++;
    if (refresh) count++;
    if (gatherOnly) count++;
    if (generateOnly) count++;
    return count;
  }, [
    scraper,
    videos,
    manuals,
    selectedScraperObj?.supportsInteractive,
    interactive,
    refresh,
    gatherOnly,
    generateOnly,
  ]);

  const actionButtonLabel = useMemo(() => {
    const count = selectedItems.length;
    const platNoun = count === 1 ? "platform" : "platforms";
    const romStr = selectedTotalRoms.toLocaleString();
    const romNoun = selectedTotalRoms === 1 ? "ROM" : "ROMs";
    if (generateOnly) {
      return `Generate Artwork (${count} ${platNoun} · ${romStr} ${romNoun})`;
    }
    if (gatherOnly) {
      return `Scrape Games (${count} ${platNoun} · ${romStr} ${romNoun})`;
    }
    return `Scrape & Generate Artwork (${count} ${platNoun} · ${romStr} ${romNoun})`;
  }, [selectedItems.length, selectedTotalRoms, gatherOnly, generateOnly]);

  const layoutOptions = useMemo(() => {
    if (layouts.length > 0) return layouts;
    return [
      {
        id: "auto",
        name: "Auto-detect (Recommended)",
        description:
          "Automatically detect ROM folder structure and frontend layout",
        skyscraperFrontend: "",
      },
    ];
  }, [layouts]);

  // Activity feed & console derived data
  const allActivityItems = useMemo(() => parseActivityFeed(logs), [logs]);

  const activityCounts = useMemo(() => {
    let found = 0;
    let notFound = 0;
    let skipped = 0;
    for (const item of allActivityItems) {
      if (item.kind === "found") found++;
      else if (item.kind === "not_found") notFound++;
      else if (item.kind === "skipped") skipped++;
    }
    return {
      all: allActivityItems.length,
      found,
      notFound,
      skipped,
    };
  }, [allActivityItems]);

  const visibleActivityItems = useMemo(() => {
    const filtered =
      activityFilter === "all"
        ? allActivityItems
        : allActivityItems.filter((item) => item.kind === activityFilter);
    return filtered.slice(0, MAX_RENDERED_FEED_ITEMS);
  }, [allActivityItems, activityFilter]);

  const filteredConsoleLines = useMemo(() => {
    const q = consoleSearch.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((line) => line.toLowerCase().includes(q));
  }, [logs, consoleSearch]);

  const outputTargetSummary = useMemo(() => {
    const hasImgsSync = selectedItems.some((p) => Boolean(p.postCopyImgsDir));
    const sampleMedia = selectedItems.find((p) => p.mediaFolder)?.mediaFolder;
    if (hasImgsSync) {
      return "gamelist.xml + Imgs/ folder inside each ROM directory";
    }
    if (sampleMedia && sampleMedia.toLowerCase().includes("downloaded_media")) {
      return "gamelist.xml + downloaded_media/ (ES-DE structure)";
    }
    return "gamelist.xml + media/ inside each platform folder";
  }, [selectedItems]);

  const liveThreads = progress?.threads ?? 0;
  const activePlatformLabel =
    activeBatchItem?.folderName ||
    jobStatus.platform ||
    activeBatchItem?.platform ||
    "";
  const activePlatformId = activeBatchItem?.platform || "";

  const activeHeadline =
    progress?.currentGame ||
    progress?.statusDetail ||
    (isBatchRunning
      ? "Starting Skyscraper..."
      : batchStatus.currentStage === "done"
        ? "Batch completed"
        : batchStatus.currentStage === "cancelled"
          ? "Batch cancelled"
          : "Working…");

  const activeSubtitle =
    progress?.currentGame &&
    progress?.statusDetail &&
    progress.statusDetail !== progress.currentGame
      ? progress.statusDetail
      : "";

  const lastOutcome = progress?.lastOutcome || "";

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#0e1015]">
      {/* 1. Compact Top Source Bar */}
      <header className="px-4 py-2.5 border-b border-[#282e3f] bg-[#141720] space-y-2 shrink-0">
        {/* Row 1: Drives + Folder Picker */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Mounted External Drive Chips */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {drives.length > 0 ? (
              drives.map((drive) => {
                const isActive =
                  selectedRoot === drive.path ||
                  scanResult?.selectedPath === drive.path;
                return (
                  <button
                    key={drive.path}
                    type="button"
                    onClick={() => handlePickDrive(drive)}
                    disabled={scanning || isBatchRunning}
                    title={drive.path}
                    className={`h-7 inline-flex items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      isActive
                        ? "border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fbbf24]"
                        : "border-[#282e3f] bg-[#1b1f2b] text-[#c7d0e0] hover:border-[#3b445e] hover:text-[#eef1f8]"
                    }`}
                  >
                    <HardDrive className="h-3.5 w-3.5 shrink-0" />
                    <span className="max-w-[140px] truncate">{drive.name}</span>
                  </button>
                );
              })
            ) : (
              <span className="text-[11px] text-[#6b748f] px-1">
                No external drives
              </span>
            )}
            <button
              type="button"
              onClick={() => void refreshDrives()}
              disabled={drivesLoading}
              title="Refresh connected external drives"
              aria-label="Refresh drives"
              className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-[#282e3f] bg-[#1b1f2b] text-[#98a2b8] hover:text-[#eef1f8] hover:border-[#3b445e] transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${drivesLoading ? "animate-spin" : ""}`}
              />
            </button>
          </div>

          <div className="hidden sm:block h-4 w-px bg-[#282e3f]" />

          {/* Selected Folder Pill + Choose + Rescan */}
          <div className="flex-1 min-w-[240px] flex items-center gap-1.5">
            <div
              className="h-7 flex-1 min-w-0 flex items-center gap-1.5 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5"
              title={selectedRoot || "No folder selected"}
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#8b95b0]" />
              <span
                className={`font-mono-code truncate text-[12px] ${
                  selectedRoot ? "text-[#eef1f8]" : "text-[#5c657e]"
                }`}
              >
                {selectedRoot || "No folder selected"}
              </span>
            </div>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleBrowseFolder()}
              disabled={scanning || isBatchRunning}
            >
              <FolderOpen className="h-3.5 w-3.5 text-[#f59e0b]" />
              <span>Choose Folder…</span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={handleRescan}
              disabled={!selectedRoot.trim() || scanning || isBatchRunning}
              title="Rescan selected folder"
              className="px-2"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`}
              />
            </Button>
          </div>

          {/* Missing-binary warning chip */}
          {binaryInfo && !binaryInfo.found && (
            <button
              type="button"
              onClick={() => onNavigate("settings")}
              className="h-7 inline-flex items-center gap-1.5 rounded-md border border-[#f59e0b]/45 bg-[#f59e0b]/15 px-2.5 text-[11px] font-medium text-[#fbbf24] hover:bg-[#f59e0b]/25 transition-colors cursor-pointer shrink-0"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>Skyscraper missing · Settings</span>
            </button>
          )}
        </div>

        {/* Row 2: Auto-Detected Layout Strip */}
        {(scanResult || scanning || scanError) && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="min-w-0 flex-1 flex items-center gap-2">
              {scanning ? (
                <div className="inline-flex items-center gap-1.5 text-[12px] text-[#fbbf24]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Scanning folders and cache…</span>
                </div>
              ) : scanError ? (
                <div className="inline-flex items-center gap-1.5 text-[12px] text-[#fb7185] truncate">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{scanError}</span>
                </div>
              ) : scanResult ? (
                <>
                  <Badge variant="emerald" className="shrink-0">
                    Detected: {scanResult.layoutName}
                  </Badge>
                  {scanResult.romsRoot &&
                    scanResult.romsRoot !== scanResult.selectedPath && (
                      <span
                        className="font-mono-code text-[11px] text-[#8b95b0] truncate"
                        title={scanResult.romsRoot}
                      >
                        {scanResult.romsRoot}
                      </span>
                    )}
                  {scanResult.layoutReason && (
                    <span
                      className="hidden lg:inline text-[11px] text-[#64708a] truncate"
                      title={scanResult.layoutReason}
                    >
                      {scanResult.layoutReason}
                    </span>
                  )}
                </>
              ) : null}
            </div>

            {scanResult && !scanning && (
              <label className="flex items-center gap-1.5 shrink-0">
                <span className="text-[11px] text-[#8b95b0]">Device layout</span>
                <select
                  aria-label="Device layout"
                  value={layoutOverride}
                  onChange={(e) => handleLayoutChange(e.target.value)}
                  disabled={scanning || isBatchRunning}
                  className="h-7 rounded-md border border-[#282e3f] bg-[#0e1015] px-2 text-[11px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none disabled:opacity-50"
                >
                  {layoutOptions.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
      </header>

      {/* 2. Main 2-Column Split */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Pane: Platforms & Sticky Launch Bar */}
        <aside className="w-[44%] min-w-[360px] max-w-[500px] shrink-0 border-r border-[#282e3f] bg-[#11141c] flex flex-col overflow-hidden">
          {/* Sticky Platforms Header */}
          <div className="px-3.5 py-2.5 border-b border-[#282e3f] bg-[#141720]/70 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-2 min-w-0">
                <h2 className="text-[13px] font-semibold text-[#eef1f8] shrink-0">
                  Platforms
                </h2>
                {scanResult && (
                  <span className="text-[11px] text-[#8b95b0] truncate tabular-nums">
                    {platformsWithRomsCount} with ROMs ·{" "}
                    {scanResult.totalRoms.toLocaleString()}{" "}
                    {scanResult.totalRoms === 1 ? "game" : "games"}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleSelectAll}
                  disabled={visiblePlatforms.length === 0 || isBatchRunning}
                  className="text-[11px] font-medium text-[#98a2b8] hover:text-[#eef1f8] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  All
                </button>
                <span className="text-[#282e3f]">·</span>
                <button
                  type="button"
                  onClick={handleSelectNone}
                  disabled={selectedFolders.size === 0 || isBatchRunning}
                  className="text-[11px] font-medium text-[#98a2b8] hover:text-[#eef1f8] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  None
                </button>
                <label className="ml-1 inline-flex items-center gap-1 text-[11px] text-[#98a2b8] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showEmptyFolders}
                    onChange={(e) => setShowEmptyFolders(e.target.checked)}
                    className="h-3 w-3 rounded border-[#282e3f] bg-[#0e1015] accent-[#f59e0b]"
                  />
                  <span>Empty</span>
                </label>
              </div>
            </div>

            {(visiblePlatforms.length > 8 || platformFilter.trim() !== "") && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#64708a]" />
                <input
                  type="text"
                  value={platformFilter}
                  onChange={(e) => setPlatformFilter(e.target.value)}
                  placeholder="Filter platforms…"
                  className="h-7 w-full rounded-md border border-[#282e3f] bg-[#0e1015] pl-7 pr-7 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                />
                {platformFilter && (
                  <button
                    type="button"
                    onClick={() => setPlatformFilter("")}
                    aria-label="Clear platform filter"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64708a] hover:text-[#eef1f8] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Independently Scrollable Platform List */}
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#282e3f]/70">
            {!scanResult ? (
              <div className="h-full flex items-center justify-center p-6 text-center">
                <p className="text-[12px] text-[#6b748f] max-w-[240px] leading-relaxed">
                  {scanning
                    ? "Scanning folders and cache…"
                    : "Choose an external drive or ROMs folder above to list detected platforms."}
                </p>
              </div>
            ) : filteredPlatforms.length === 0 ? (
              <div className="p-6 text-center space-y-1.5">
                <p className="text-[12px] font-medium text-[#eef1f8]">
                  {platformFilter.trim()
                    ? `No platforms match "${platformFilter.trim()}"`
                    : "No ROM folders with games found"}
                </p>
                <p className="text-[11px] text-[#7c859e]">
                  {platformFilter.trim()
                    ? "Clear the filter to see all detected folders."
                    : discoveredPlatforms.length > 0
                      ? "Enable “Empty” above to inspect empty folders."
                      : "Select a folder containing console subfolders (snes, gba, psx)."}
                </p>
              </div>
            ) : (
              filteredPlatforms.map((p) => {
                const effectiveId = getEffectivePlatformId(p);
                const isMapped = effectiveId.trim() !== "";
                const isChecked = isMapped && selectedFolders.has(p.folderPath);
                const isEditing = Boolean(editingMapping[p.folderPath]);
                const showPicker = !isMapped || isEditing;
                const displayName =
                  platformOverrides[p.folderPath] &&
                  platformOverrides[p.folderPath] !== p.platformId
                    ? platformOverrides[p.folderPath]
                    : p.platformName || effectiveId;

                const batchItem = showBatchPanel
                  ? batchItemLookup.byKey.get(
                      `${p.folderName}::${effectiveId}`
                    ) ?? batchItemLookup.byFolder.get(p.folderName)
                  : undefined;

                const isRowScrapingOrSyncing =
                  batchItem?.state === "scraping" ||
                  batchItem?.state === "syncing";
                const isRowGenerating = batchItem?.state === "generating";

                const rowHighlightClass = isRowScrapingOrSyncing
                  ? "border-l-2 border-l-[#38bdf8] bg-[#38bdf8]/8"
                  : isRowGenerating
                    ? "border-l-2 border-l-[#f59e0b] bg-[#f59e0b]/8"
                    : isChecked
                      ? "bg-[#1b1f2b]/35 hover:bg-[#1b1f2b]/55"
                      : "hover:bg-[#1b1f2b]/25";

                return (
                  <div
                    key={p.folderPath}
                    className={`px-3.5 py-2 transition-colors ${rowHighlightClass}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={!isMapped || isBatchRunning}
                          onChange={() => toggleFolder(p)}
                          aria-label={`Select ${p.folderName}`}
                          className="h-3.5 w-3.5 shrink-0 rounded border-[#282e3f] bg-[#0e1015] accent-[#f59e0b] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        />

                        <span className="font-mono-code rounded bg-[#1b1f2b] border border-[#282e3f] px-1.5 py-0.5 text-[11px] text-[#eef1f8] shrink-0">
                          {p.folderName}
                        </span>

                        {!showPicker ? (
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            <span
                              className="text-[12px] font-medium text-[#eef1f8] truncate"
                              title={`${displayName} (${effectiveId})`}
                            >
                              {displayName}
                            </span>
                            {!isBatchRunning && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingMapping((prev) => ({
                                    ...prev,
                                    [p.folderPath]: true,
                                  }))
                                }
                                className="text-[10px] text-[#6b748f] hover:text-[#fbbf24] transition-colors cursor-pointer shrink-0"
                              >
                                Change
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            <select
                              aria-label={`Assign platform for ${p.folderName}`}
                              value={effectiveId}
                              disabled={isBatchRunning}
                              onChange={(e) =>
                                handleAssignPlatform(p, e.target.value)
                              }
                              className="h-6 min-w-0 flex-1 rounded border border-[#282e3f] bg-[#0e1015] px-1.5 text-[11px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
                            >
                              <option value="">Unmapped…</option>
                              {platforms.map((plat) => (
                                <option key={plat.id} value={plat.id}>
                                  {plat.id}
                                  {plat.aliases && plat.aliases.length > 0
                                    ? ` (${plat.aliases.slice(0, 2).join(", ")})`
                                    : ""}
                                </option>
                              ))}
                            </select>
                            {isEditing && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingMapping((prev) => ({
                                    ...prev,
                                    [p.folderPath]: false,
                                  }))
                                }
                                className="text-[10px] text-[#8b95b0] hover:text-[#eef1f8] cursor-pointer shrink-0"
                              >
                                Cancel
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] text-[#8b95b0] tabular-nums">
                          {p.romCount}
                        </span>
                        {showBatchPanel && batchItem ? (
                          renderBatchRowPill(batchItem, romCompletedInStep, romTotal)
                        ) : p.cachedCount > 0 ? (
                          <Badge variant="emerald" className="tabular-nums">
                            {p.cachedCount} cached
                          </Badge>
                        ) : (
                          <Badge variant="default">New</Badge>
                        )}
                      </div>
                    </div>

                    {batchItem?.error && (
                      <p className="mt-1 pl-5 text-[11px] text-[#fb7185] break-words">
                        {batchItem.error}
                      </p>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Sticky Bottom Launch Bar */}
          <div className="relative p-3.5 border-t border-[#282e3f] bg-[#141720] space-y-2.5 shrink-0">
            {/* Inline Credentials Popover Above */}
            {credsOpen && scraperSupportsCreds && (
              <div className="absolute bottom-full left-3 right-3 mb-2 z-30 rounded-lg border border-[#282e3f] bg-[#1b1f2b] p-3.5 shadow-2xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[#eef1f8]">
                    {selectedScraperObj?.name ?? scraper} Credentials
                  </span>
                  <button
                    type="button"
                    onClick={() => setCredsOpen(false)}
                    className="rounded p-0.5 text-[#8b95b0] hover:text-[#eef1f8] cursor-pointer"
                    aria-label="Close credentials"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {selectedScraperObj?.credsHint && (
                  <p className="text-[11px] text-[#8b95b0] leading-relaxed">
                    {selectedScraperObj.credsHint}
                  </p>
                )}

                {isSingleKeyScraper ? (
                  <label className="block space-y-1">
                    <span className="text-[11px] text-[#98a2b8]">API Key</span>
                    <input
                      type="password"
                      value={credPrimary}
                      onChange={(e) => setCredPrimary(e.target.value)}
                      placeholder="Paste API key"
                      className="w-full h-8 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
                    />
                  </label>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[#98a2b8]">
                        {isClientPairScraper ? "Client ID" : "Username"}
                      </span>
                      <input
                        type="text"
                        value={credPrimary}
                        onChange={(e) => {
                          setCredPrimary(e.target.value);
                          ssCheckSeqRef.current += 1;
                          setSsChecking(false);
                          setSsCheckResult(null);
                        }}
                        placeholder={
                          authStatus?.username ||
                          (isClientPairScraper ? "Client ID" : "Username")
                        }
                        className="w-full h-8 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[#98a2b8]">
                        {isClientPairScraper ? "Client Secret" : "Password"}
                      </span>
                      <input
                        type="password"
                        value={credSecondary}
                        onChange={(e) => {
                          setCredSecondary(e.target.value);
                          ssCheckSeqRef.current += 1;
                          setSsChecking(false);
                          setSsCheckResult(null);
                        }}
                        placeholder="••••••••"
                        className="w-full h-8 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
                      />
                    </label>
                  </div>
                )}

                {scraper === "screenscraper" &&
                  ssCheckResult &&
                  renderScreenScraperCheckBanner(ssCheckResult)}

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleClearCreds()}
                    disabled={
                      credsSaving || ssChecking || !authStatus?.configured
                    }
                  >
                    Clear
                  </Button>
                  <div className="flex items-center gap-1.5">
                    {scraper === "screenscraper" && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleVerifyScreenScraper(false)}
                        disabled={
                          ssChecking ||
                          credsSaving ||
                          (!(credPrimary.trim() && credSecondary.trim()) &&
                            !authStatus?.configured)
                        }
                      >
                        {ssChecking && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        <span>{ssChecking ? "Testing…" : "Test Login"}</span>
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void handleSaveCreds()}
                      disabled={credsSaving || ssChecking}
                    >
                      {credsSaving ? "Saving…" : "Save"}
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* Inline Options Panel Above */}
            {showMoreOptions && (
              <div className="absolute bottom-full left-3 right-3 mb-2 z-30 rounded-lg border border-[#282e3f] bg-[#1b1f2b] p-3.5 shadow-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[#eef1f8]">
                    Scrape Options
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMoreOptions(false)}
                    className="rounded p-0.5 text-[#8b95b0] hover:text-[#eef1f8] cursor-pointer"
                    aria-label="Close options"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="space-y-1">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-[#b4bdd4]">
                      Scraper source
                    </span>
                    <select
                      aria-label="Scraper source"
                      value={scraper}
                      onChange={(e) => setScraper(e.target.value)}
                      disabled={isBatchRunning || generateOnly}
                      className="w-full h-8 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none disabled:opacity-50"
                    >
                      {scrapers.length === 0 ? (
                        <option value="screenscraper">ScreenScraper</option>
                      ) : (
                        scrapers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.id})
                          </option>
                        ))
                      )}
                    </select>
                  </label>
                  {selectedScraperObj?.rateNote && (
                    <p className="text-[11px] text-[#8b95b0]">
                      {selectedScraperObj.rateNote}
                    </p>
                  )}
                </div>

                <div className="space-y-2.5 pt-1 border-t border-[#282e3f]">
                  <div className="grid grid-cols-2 gap-2.5">
                    <Toggle
                      checked={videos}
                      onChange={setVideos}
                      label="Download videos"
                      disabled={isBatchRunning}
                    />
                    <Toggle
                      checked={manuals}
                      onChange={setManuals}
                      label="Download manuals"
                      disabled={isBatchRunning}
                    />
                  </div>

                  <Toggle
                    checked={Boolean(
                      selectedScraperObj?.supportsInteractive && interactive
                    )}
                    onChange={setInteractive}
                    label="Interactive match picker"
                    description={
                      selectedScraperObj &&
                      !selectedScraperObj.supportsInteractive
                        ? `${selectedScraperObj.name} does not support interactive prompts`
                        : undefined
                    }
                    disabled={
                      isBatchRunning ||
                      generateOnly ||
                      (selectedScraperObj !== null &&
                        !selectedScraperObj.supportsInteractive)
                    }
                  />

                  <Toggle
                    checked={refresh}
                    onChange={setRefresh}
                    label="Force re-scrape (--refresh)"
                    disabled={isBatchRunning || generateOnly}
                  />

                  <Toggle
                    checked={gatherOnly}
                    onChange={(next) => {
                      setGatherOnly(next);
                      if (next) setGenerateOnly(false);
                    }}
                    label="Gather only (skip gamelist)"
                    disabled={isBatchRunning}
                  />

                  <Toggle
                    checked={generateOnly}
                    onChange={(next) => {
                      setGenerateOnly(next);
                      if (next) setGatherOnly(false);
                    }}
                    label="Generate gamelist only (from cache)"
                    disabled={isBatchRunning}
                  />
                </div>
              </div>
            )}

            {isSingleJobRunning && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-[#38bdf8]/35 bg-[#38bdf8]/10 px-2.5 py-1.5 text-[11px] text-[#7dd3fc]">
                <span>Single-platform Skyscraper job running</span>
                <button
                  type="button"
                  onClick={() => onNavigate("runner")}
                  className="underline hover:text-[#eef1f8] cursor-pointer"
                >
                  View job
                </button>
              </div>
            )}

            {/* Launch Bar Row 1 */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Toggle
                checked={onlyMissing}
                onChange={setOnlyMissing}
                label="Skip scraped"
                disabled={isBatchRunning || generateOnly}
              />

              <div className="flex items-center gap-1.5">
                {scraperSupportsCreds &&
                  (authStatus?.configured ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreOptions(false);
                          setCredsOpen((v) => !v);
                        }}
                        disabled={isBatchRunning}
                        className="h-7 inline-flex items-center gap-1 rounded-full border border-[#10b981]/35 bg-[#10b981]/15 px-2.5 text-[11px] font-medium text-[#34d399] hover:bg-[#10b981]/25 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3 w-3 shrink-0" />
                        <span className="max-w-[90px] truncate">
                          {authStatus.username || "Connected"}
                        </span>
                        {scraper === "screenscraper" &&
                          ssCheckResult?.valid && (
                            <span className="rounded-full bg-[#10b981]/25 px-1.5 py-0.2 text-[10px] font-semibold">
                              ✓{" "}
                              {ssCheckResult.allowedThreads &&
                              ssCheckResult.allowedThreads > 0
                                ? `${ssCheckResult.allowedThreads}t`
                                : "OK"}
                            </span>
                          )}
                      </button>
                      {scraper === "screenscraper" && (
                        <button
                          type="button"
                          onClick={() => void handleVerifyScreenScraper(true)}
                          disabled={ssChecking || isBatchRunning}
                          title="Test saved ScreenScraper login"
                          className="h-7 inline-flex items-center gap-1 rounded-full border border-[#282e3f] bg-[#1b1f2b] px-2 text-[11px] font-medium text-[#b4bdd4] hover:border-[#f59e0b]/50 hover:text-[#eef1f8] transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none"
                        >
                          {ssChecking ? (
                            <Loader2 className="h-3 w-3 animate-spin text-[#f59e0b]" />
                          ) : (
                            <RefreshCw className="h-3 w-3 text-[#34d399]" />
                          )}
                          <span>Test</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreOptions(false);
                        setCredsOpen((v) => !v);
                      }}
                      disabled={isBatchRunning}
                      className="h-7 inline-flex items-center gap-1 rounded-full border border-[#282e3f] bg-[#1b1f2b] px-2.5 text-[11px] text-[#b4bdd4] hover:border-[#f59e0b]/50 hover:text-[#eef1f8] transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <KeyRound className="h-3 w-3 text-[#f59e0b]" />
                      <span>Add login</span>
                    </button>
                  ))}

                <button
                  type="button"
                  onClick={() => {
                    setCredsOpen(false);
                    setShowMoreOptions((v) => !v);
                  }}
                  className={`h-7 inline-flex items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer ${
                    showMoreOptions || nonDefaultOptionsCount > 0
                      ? "border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fbbf24]"
                      : "border-[#282e3f] bg-[#1b1f2b] text-[#98a2b8] hover:text-[#eef1f8]"
                  }`}
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  <span>Options</span>
                  {nonDefaultOptionsCount > 0 && (
                    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#f59e0b] px-1 text-[10px] font-bold text-[#0e1015] tabular-nums">
                      {nonDefaultOptionsCount}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Launch Bar Row 2 */}
            <div>
              {!isBatchRunning ? (
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => void handleStartBatch()}
                  disabled={
                    selectedItems.length === 0 ||
                    !binaryInfo?.found ||
                    isSingleJobRunning ||
                    startingBatch
                  }
                  className="w-full h-10 text-[13px]"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span className="truncate">{actionButtonLabel}</span>
                </Button>
              ) : (
                <Button
                  variant="danger"
                  size="md"
                  onClick={() => void handleStopBatch()}
                  className="w-full h-10 text-[13px]"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Stop Batch</span>
                </Button>
              )}
            </div>
          </div>
        </aside>

        {/* Right Pane: Live Scraping Dashboard & Activity Feed */}
        <main className="flex-1 min-w-0 flex flex-col bg-[#0e1015] overflow-hidden">
          {!showBatchPanel ? (
            /* Idle State */
            !scanResult ? (
              <div className="flex-1 flex items-center justify-center p-6">
                <div className="max-w-md w-full rounded-xl border border-dashed border-[#282e3f] bg-[#141720]/70 px-6 py-9 text-center space-y-3">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-[#282e3f] bg-[#1b1f2b] text-[#f59e0b]">
                    {scanning ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <HardDrive className="h-5 w-5" />
                    )}
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-[15px] font-semibold text-[#eef1f8]">
                      {scanning
                        ? "Scanning your ROMs folder…"
                        : "Select an SD card or ROMs folder"}
                    </h2>
                    <p className="text-[12px] text-[#8b95b0] leading-relaxed">
                      {scanning
                        ? "Detecting frontend layout, matching console folders, and checking your local metadata cache."
                        : "Click a mounted SD card chip or “Choose Folder…” in the source bar above to get started."}
                    </p>
                  </div>
                  {!scanning && (
                    <div className="pt-1 flex items-center justify-center gap-2">
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void handleBrowseFolder()}
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        <span>Choose Folder…</span>
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {/* 3-Tile Run Overview */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-xl border border-[#282e3f] bg-[#141720] px-4 py-3">
                    <div className="text-[11px] font-medium text-[#8b95b0]">
                      Selected Platforms
                    </div>
                    <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
                      <span className="text-[20px] font-semibold text-[#eef1f8]">
                        {selectedItems.length}
                      </span>
                      <span className="text-[12px] text-[#6b748f]">
                        / {platformsWithRomsCount || discoveredPlatforms.length}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#282e3f] bg-[#141720] px-4 py-3">
                    <div className="text-[11px] font-medium text-[#8b95b0]">
                      Total Games
                    </div>
                    <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
                      <span className="text-[20px] font-semibold text-[#eef1f8]">
                        {selectedTotalRoms.toLocaleString()}
                      </span>
                      <span className="text-[12px] text-[#6b748f]">ROMs</span>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#282e3f] bg-[#141720] px-4 py-3">
                    <div className="text-[11px] font-medium text-[#8b95b0]">
                      Cached vs New
                    </div>
                    <div className="mt-1 flex items-baseline gap-1.5 text-[13px] font-semibold tabular-nums flex-wrap">
                      <span className="text-[#34d399]">
                        {selectedCachedCount.toLocaleString()} cached
                      </span>
                      <span className="text-[#6b748f]">·</span>
                      <span className="text-[#fbbf24]">
                        {selectedNewCount.toLocaleString()} new
                      </span>
                    </div>
                  </div>
                </div>

                {/* Ready to Run Summary Card */}
                <div className="rounded-xl border border-[#282e3f] bg-[#141720] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[13px] font-semibold text-[#eef1f8]">
                      Ready to Run
                    </h3>
                    <Badge variant="default">
                      {generateOnly
                        ? "Generate Only"
                        : gatherOnly
                          ? "Scrape Only"
                          : "Scrape + Generate"}
                    </Badge>
                  </div>

                  <div className="divide-y divide-[#282e3f]/70 text-[12px]">
                    {/* Row 1: Device & Output */}
                    <div className="py-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-[#8b95b0]">
                        <HardDrive className="h-3.5 w-3.5 text-[#38bdf8]" />
                        <span>Device &amp; Output</span>
                      </div>
                      <div className="text-right min-w-0">
                        <span className="font-medium text-[#eef1f8]">
                          {scanResult.layoutName}
                        </span>
                        <span className="text-[#6b748f]"> · </span>
                        <span className="font-mono-code text-[11px] text-[#98a2b8]">
                          {outputTargetSummary}
                        </span>
                      </div>
                    </div>

                    {/* Row 2: Artwork Style */}
                    <div className="py-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-[#8b95b0]">
                        <Layers className="h-3.5 w-3.5 text-[#f59e0b]" />
                        <span>Artwork Style</span>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span className="text-[#b4bdd4]">
                          Uses your saved{" "}
                          <span className="font-mono-code text-[11px] text-[#eef1f8]">
                            artwork.xml
                          </span>{" "}
                          compositor layout
                        </span>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => onNavigate("artwork")}
                        >
                          <span>Customize Style</span>
                          <ArrowRight className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>

                    {/* Row 3: Scraper & Speed */}
                    <div className="pt-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-[#8b95b0]">
                        <Cpu className="h-3.5 w-3.5 text-[#10b981]" />
                        <span>Scraper &amp; Speed</span>
                      </div>
                      <div className="text-right flex items-center gap-2 flex-wrap justify-end">
                        <span className="font-medium text-[#eef1f8]">
                          {selectedScraperObj?.name ?? scraper}
                        </span>
                        <span className="text-[#6b748f]">·</span>
                        {authStatus?.configured ? (
                          ssCheckResult?.valid ? (
                            <span className="text-[#34d399] font-medium">
                              Verified
                              {ssCheckResult.allowedThreads &&
                              ssCheckResult.allowedThreads > 0
                                ? ` · ${ssCheckResult.allowedThreads} ${
                                    ssCheckResult.allowedThreads === 1
                                      ? "thread"
                                      : "threads"
                                  }`
                                : ""}
                            </span>
                          ) : (
                            <span className="text-[#34d399]">
                              Saved login (
                              {authStatus.username || "configured"})
                            </span>
                          )
                        ) : scraper === "screenscraper" ? (
                          <span className="text-[#fbbf24]">
                            Anonymous · 1 thread — add a free account for faster
                            scraping
                          </span>
                        ) : (
                          <span className="text-[#98a2b8]">
                            {selectedScraperObj?.rateNote || "Ready"}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* How It Works Strip */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-lg border border-[#282e3f] bg-[#141720]/70 p-3 space-y-1">
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#eef1f8]">
                      <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#38bdf8]/15 text-[10px] text-[#7dd3fc]">
                        1
                      </span>
                      <span>Hash &amp; Check Cache</span>
                    </div>
                    <p className="text-[11px] text-[#8b95b0] leading-snug">
                      Matches ROMs against Skyscraper&apos;s local cache first
                      so already scraped games are skipped.
                    </p>
                  </div>

                  <div className="rounded-lg border border-[#282e3f] bg-[#141720]/70 p-3 space-y-1">
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#eef1f8]">
                      <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#f59e0b]/15 text-[10px] text-[#fbbf24]">
                        2
                      </span>
                      <span>Fetch Metadata &amp; Art</span>
                    </div>
                    <p className="text-[11px] text-[#8b95b0] leading-snug">
                      Downloads game info, covers, screenshots, logos, and
                      optional videos/manuals.
                    </p>
                  </div>

                  <div className="rounded-lg border border-[#282e3f] bg-[#141720]/70 p-3 space-y-1">
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#eef1f8]">
                      <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#10b981]/15 text-[10px] text-[#34d399]">
                        3
                      </span>
                      <span>Composite &amp; Write Gamelist</span>
                    </div>
                    <p className="text-[11px] text-[#8b95b0] leading-snug">
                      Renders artwork layers and writes your frontend&apos;s
                      gamelist and media folders.
                    </p>
                  </div>
                </div>
              </div>
            )
          ) : (
            /* Active / Completed Batch State */
            <>
              {/* Pinned Live Progress Header */}
              <section className="p-4 border-b border-[#282e3f] bg-[#141720]/70 space-y-3 shrink-0">
                {/* Top Line */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                        isBatchRunning
                          ? "bg-[#38bdf8] animate-pulse"
                          : batchStatus.currentStage === "done"
                            ? "bg-[#10b981]"
                            : "bg-[#f43f5e]"
                      }`}
                    />
                    <h2 className="text-[14px] font-semibold text-[#eef1f8] whitespace-nowrap">
                      {isBatchRunning
                        ? `Platform ${Math.min(
                            batchStatus.currentIndex + 1,
                            Math.max(1, batchStatus.totalItems)
                          )} of ${batchStatus.totalItems}`
                        : `Batch Summary (${completedCount}/${batchStatus.totalItems})`}
                    </h2>
                    {isBatchRunning && activePlatformLabel && (
                      <span className="font-mono-code rounded border border-[#282e3f] bg-[#0e1015] px-1.5 py-0.5 text-[11px] text-[#eef1f8] truncate max-w-[160px]">
                        {activePlatformLabel}
                        {activePlatformId &&
                        activePlatformId !== activePlatformLabel
                          ? ` (${activePlatformId})`
                          : ""}
                      </span>
                    )}
                    <Badge variant={stageBadge.variant}>
                      {stageBadge.label}
                    </Badge>
                  </div>

                  <div className="flex items-center gap-2 text-[11px] text-[#98a2b8] shrink-0 tabular-nums">
                    {isBatchRunning ? (
                      <>
                        {progress?.elapsed && (
                          <span className="font-mono-code">
                            Elapsed {progress.elapsed}
                          </span>
                        )}
                        {progress?.eta && (
                          <span className="font-mono-code text-[#b4bdd4]">
                            ETA {progress.eta}
                          </span>
                        )}
                        {liveThreads > 0 && (
                          <Badge variant="default" className="tabular-nums">
                            {liveThreads}{" "}
                            {liveThreads === 1 ? "thread" : "threads"}
                          </Badge>
                        )}
                      </>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setDismissedBatchId(batchStatus.batchId || "done")
                        }
                        title="Return to run overview"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Dismiss</span>
                      </Button>
                    )}
                  </div>
                </div>

                {/* Continuous Weighted Overall Batch Progress Bar */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="text-[#98a2b8]">
                      {totalBatchRoms > 0
                        ? `${completedBatchRoms.toLocaleString()} / ${totalBatchRoms.toLocaleString()} ROMs`
                        : `${completedCount} / ${batchStatus.totalItems} platforms`}
                    </span>
                    <span className="font-mono-code font-semibold text-[#eef1f8]">
                      {overallProgressPct}%
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#0e1015] border border-[#282e3f]/70">
                    <div
                      className={`h-full transition-all duration-300 ${
                        batchStatus.currentStage === "done"
                          ? "bg-[#10b981]"
                          : batchStatus.currentStage === "cancelled"
                            ? "bg-[#f43f5e]"
                            : "bg-[#f59e0b]"
                      }`}
                      style={{ width: `${overallProgressPct}%` }}
                    />
                  </div>
                </div>

                {/* Active Game & Status Strip (live only — hidden once finished) */}
                {isBatchRunning && (
                  <div className="rounded-lg border border-[#282e3f] bg-[#0e1015] px-3 py-2 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      {lastOutcome === "found" ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34d399]" />
                      ) : lastOutcome === "not_found" ? (
                        <AlertCircle className="h-4 w-4 shrink-0 text-[#fbbf24]" />
                      ) : lastOutcome === "skipped" ? (
                        <SkipForward className="h-4 w-4 shrink-0 text-[#7dd3fc]" />
                      ) : (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#38bdf8]" />
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="text-[12px] font-medium text-[#eef1f8] truncate">
                          {activeHeadline}
                        </div>
                        {activeSubtitle && (
                          <div className="text-[11px] text-[#8b95b0] truncate">
                            {activeSubtitle}
                          </div>
                        )}
                      </div>
                    </div>

                    {romTotal > 0 && (
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="font-mono-code text-[11px] text-[#98a2b8] tabular-nums">
                          {romCompletedInStep.toLocaleString()} /{" "}
                          {romTotal.toLocaleString()}
                        </span>
                        <div className="w-24 h-1.5 overflow-hidden rounded-full bg-[#1b1f2b]">
                          <div
                            className="h-full bg-[#38bdf8] transition-all duration-200"
                            style={{ width: `${romPct}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 4 Compact Live KPI Tiles */}
                <div className="grid grid-cols-4 gap-2">
                  <div className="rounded-lg border border-[#282e3f] bg-[#0e1015]/80 px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b95b0]">
                      Found
                    </div>
                    <div className="font-mono-code mt-0.5 text-[15px] font-semibold text-[#34d399] tabular-nums">
                      {liveTotalFound.toLocaleString()}
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#282e3f] bg-[#0e1015]/80 px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b95b0]">
                      Not Found / Skipped
                    </div>
                    <div className="font-mono-code mt-0.5 text-[15px] font-semibold text-[#fbbf24] tabular-nums">
                      {liveTotalNotFoundOrSkipped.toLocaleString()}
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#282e3f] bg-[#0e1015]/80 px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b95b0]">
                      Platforms
                    </div>
                    <div className="font-mono-code mt-0.5 text-[15px] font-semibold text-[#7dd3fc] tabular-nums">
                      {completedCount} / {batchStatus.totalItems}
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#282e3f] bg-[#0e1015]/80 px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b95b0]">
                      Daily Quota
                    </div>
                    <div className="font-mono-code mt-0.5 text-[14px] font-semibold text-[#eef1f8] truncate tabular-nums">
                      {progress?.requestsRemaining != null
                        ? `${progress.requestsRemaining.toLocaleString()} left`
                        : liveThreads > 0
                          ? `${liveThreads} ${
                              liveThreads === 1 ? "thread" : "threads"
                            }`
                          : "—"}
                    </div>
                  </div>
                </div>

                {/* Batch-Level Error */}
                {batchStatus.error && (
                  <div className="flex items-start gap-2 rounded-lg border border-[#f43f5e]/40 bg-[#f43f5e]/10 px-3 py-2 text-[12px] text-[#fb7185]">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{batchStatus.error}</span>
                  </div>
                )}

                {/* Completion Banner */}
                {!isBatchRunning && batchStatus.currentStage === "done" && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#10b981]/35 bg-[#10b981]/10 px-3.5 py-2.5">
                    <div className="flex items-center gap-2 text-[12px] font-medium text-[#34d399]">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>
                        Finished! Your games and artwork are ready on your
                        drive.
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={handleRescan}
                        disabled={!selectedRoot.trim() || scanning}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Rescan Folder</span>
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => onNavigate("library")}
                      >
                        <Library className="h-3.5 w-3.5" />
                        <span>Browse Library</span>
                      </Button>
                    </div>
                  </div>
                )}
              </section>

              {/* Live Activity Feed & Raw Console */}
              <section className="flex-1 min-h-0 flex flex-col overflow-hidden">
                {/* Feed Toolbar */}
                <div className="px-4 py-2 border-b border-[#282e3f] bg-[#141720]/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
                  {/* Left Segmented Tabs */}
                  <div className="inline-flex items-center rounded-lg border border-[#282e3f] bg-[#0e1015] p-0.5">
                    <button
                      type="button"
                      onClick={() => setFeedTab("activity")}
                      className={`h-6 inline-flex items-center gap-1.5 rounded-md px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                        feedTab === "activity"
                          ? "bg-[#1b1f2b] text-[#eef1f8] shadow-sm"
                          : "text-[#8b95b0] hover:text-[#eef1f8]"
                      }`}
                    >
                      <Sparkles className="h-3 w-3 text-[#f59e0b]" />
                      <span>Activity Feed</span>
                      <span className="font-mono-code text-[10px] text-[#8b95b0] tabular-nums">
                        {allActivityItems.length}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFeedTab("console")}
                      className={`h-6 inline-flex items-center gap-1.5 rounded-md px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                        feedTab === "console"
                          ? "bg-[#1b1f2b] text-[#eef1f8] shadow-sm"
                          : "text-[#8b95b0] hover:text-[#eef1f8]"
                      }`}
                    >
                      <Terminal className="h-3 w-3 text-[#38bdf8]" />
                      <span>Raw Console</span>
                      <span className="font-mono-code text-[10px] text-[#8b95b0] tabular-nums">
                        {logs.length}
                      </span>
                    </button>
                  </div>

                  {/* Right Controls */}
                  {feedTab === "activity" ? (
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: "all", label: "All", count: activityCounts.all },
                          {
                            id: "found",
                            label: "Found",
                            count: activityCounts.found,
                          },
                          {
                            id: "not_found",
                            label: "Missing",
                            count: activityCounts.notFound,
                          },
                          {
                            id: "skipped",
                            label: "Skipped",
                            count: activityCounts.skipped,
                          },
                        ] as const
                      ).map((pill) => {
                        const active = activityFilter === pill.id;
                        const activeTone =
                          pill.id === "found"
                            ? "border-[#10b981]/50 bg-[#10b981]/15 text-[#34d399]"
                            : pill.id === "not_found"
                              ? "border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fbbf24]"
                              : pill.id === "skipped"
                                ? "border-[#38bdf8]/50 bg-[#38bdf8]/15 text-[#7dd3fc]"
                                : "border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fbbf24]";

                        return (
                          <button
                            key={pill.id}
                            type="button"
                            onClick={() => setActivityFilter(pill.id)}
                            className={`h-6 inline-flex items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors cursor-pointer ${
                              active
                                ? activeTone
                                : "border-[#282e3f] bg-[#1b1f2b]/70 text-[#98a2b8] hover:text-[#eef1f8]"
                            }`}
                          >
                            <span>{pill.label}</span>
                            {pill.count > 0 && (
                              <span className="font-mono-code text-[10px] opacity-80 tabular-nums">
                                {pill.count}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-[#64708a]" />
                        <input
                          type="text"
                          value={consoleSearch}
                          onChange={(e) => setConsoleSearch(e.target.value)}
                          placeholder="Search logs…"
                          className="h-6 w-36 rounded-md border border-[#282e3f] bg-[#0e1015] pl-6 pr-6 text-[11px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                        />
                        {consoleSearch && (
                          <button
                            type="button"
                            onClick={() => setConsoleSearch("")}
                            aria-label="Clear log search"
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#64708a] hover:text-[#eef1f8] cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setAutoScroll((v) => !v)}
                        className={`h-6 inline-flex items-center rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer ${
                          autoScroll
                            ? "border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fbbf24]"
                            : "border-[#282e3f] bg-[#1b1f2b] text-[#98a2b8] hover:text-[#eef1f8]"
                        }`}
                      >
                        Auto-scroll
                      </button>

                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleCopyLogs()}
                        disabled={logs.length === 0}
                        className="h-6 px-2 text-[11px]"
                      >
                        <Copy className="h-3 w-3" />
                        <span>{copiedLogs ? "Copied" : "Copy"}</span>
                      </Button>

                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={onClearLogs}
                        disabled={logs.length === 0}
                        className="h-6 px-2 text-[11px]"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Clear</span>
                      </Button>
                    </div>
                  )}
                </div>

                {/* Feed Body */}
                {feedTab === "activity" ? (
                  <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-1.5">
                    {visibleActivityItems.length === 0 ? (
                      <div className="h-full flex items-center justify-center p-6">
                        {isBatchRunning && allActivityItems.length === 0 ? (
                          <div className="flex flex-col items-center gap-2.5 text-center">
                            <Loader2 className="h-6 w-6 animate-spin text-[#f59e0b]" />
                            <p className="text-[13px] font-medium text-[#eef1f8]">
                              {progress?.statusDetail ||
                                "Starting Skyscraper and loading cache…"}
                            </p>
                            <p className="text-[11px] text-[#7c859e]">
                              Live game matches and media downloads will appear
                              here as they arrive.
                            </p>
                          </div>
                        ) : (
                          <p className="text-[12px] text-[#6b748f]">
                            {allActivityItems.length === 0
                              ? "No activity events recorded yet."
                              : "No events match the selected filter."}
                          </p>
                        )}
                      </div>
                    ) : (
                      visibleActivityItems.map((item) => {
                        switch (item.kind) {
                          case "milestone":
                            return (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-2 rounded-lg border border-[#10b981]/25 bg-[#10b981]/8 px-3 py-1.5 text-[11px]"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#34d399]" />
                                  <span className="font-medium text-[#d1fae5] truncate">
                                    {item.title}
                                  </span>
                                </div>
                                {item.detail && (
                                  <span className="font-mono-code text-[10px] text-[#6ee7b7]/80 truncate max-w-[240px]">
                                    {item.detail}
                                  </span>
                                )}
                              </div>
                            );
                          case "warning":
                            return (
                              <div
                                key={item.id}
                                className="flex items-center gap-2 rounded-lg border border-[#f43f5e]/35 bg-[#f43f5e]/10 px-3 py-1.5 text-[11px] text-[#fb7185]"
                              >
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                <span className="font-medium">
                                  {item.title}
                                </span>
                                {item.detail && item.detail !== item.title && (
                                  <span className="truncate opacity-80">
                                    {item.detail}
                                  </span>
                                )}
                              </div>
                            );
                          case "found":
                            return (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-3 rounded-lg border border-[#282e3f]/80 bg-[#141720] px-3 py-2"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#34d399]" />
                                  <span className="text-[12px] font-medium text-[#eef1f8] truncate">
                                    {item.title}
                                  </span>
                                  {item.matchPct && (
                                    <span className="rounded bg-[#10b981]/15 border border-[#10b981]/30 px-1.5 py-0.5 text-[10px] font-semibold text-[#34d399] tabular-nums shrink-0">
                                      {item.matchPct}
                                    </span>
                                  )}
                                </div>

                                {item.media.length > 0 && (
                                  <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                                    {item.media.map((tag) => (
                                      <span
                                        key={tag}
                                        className="rounded border border-[#282e3f] bg-[#1b1f2b] px-1.5 py-0.5 text-[10px] text-[#98a2b8]"
                                      >
                                        {tag}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          case "not_found":
                            return (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-3 rounded-lg border border-[#f59e0b]/25 bg-[#f59e0b]/5 px-3 py-1.5"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#fbbf24]" />
                                  <span className="text-[12px] text-[#eef1f8] truncate">
                                    {item.title}
                                  </span>
                                </div>
                                <span className="text-[11px] text-[#fbbf24] shrink-0">
                                  {item.reason || "Not found"}
                                </span>
                              </div>
                            );
                          case "skipped":
                            return (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-3 rounded-lg border border-[#282e3f]/60 bg-[#141720]/50 px-3 py-1.5"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <SkipForward className="h-3.5 w-3.5 shrink-0 text-[#7dd3fc]" />
                                  <span className="text-[12px] text-[#b4bdd4] truncate">
                                    {item.title}
                                  </span>
                                </div>
                                <span className="text-[11px] text-[#7c859e] shrink-0">
                                  {item.reason || "Already in cache"}
                                </span>
                              </div>
                            );
                        }
                      })
                    )}
                  </div>
                ) : (
                  /* Raw Console Body */
                  <div className="flex-1 min-h-0 overflow-y-auto bg-[#0b0d12] p-3.5 font-mono-code text-[11px] leading-relaxed select-text">
                    {logs.length === 0 ? (
                      <span className="text-[#5c657e]">No log lines yet.</span>
                    ) : filteredConsoleLines.length === 0 ? (
                      <div className="py-8 text-center font-sans text-[12px] text-[#7c859e]">
                        No log lines match &ldquo;{consoleSearch.trim()}&rdquo;.
                      </div>
                    ) : (
                      filteredConsoleLines.map((line, idx) => {
                        const tone = classifyConsoleLine(line);
                        return (
                          <div
                            key={idx}
                            className={`whitespace-pre-wrap break-all ${consoleToneClass(
                              tone
                            )}`}
                          >
                            {renderHighlightedLine(line, consoleSearch)}
                          </div>
                        );
                      })
                    )}
                    <div ref={consoleEndRef} />
                  </div>
                )}
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
