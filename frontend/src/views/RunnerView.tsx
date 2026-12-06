import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOutput,
  KeyRound,
  Layers,
  Play,
  RotateCcw,
  Search,
  Settings as SettingsIcon,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wrench,
} from "lucide-react";
import { Badge, Button, PathPicker, Toggle } from "../components/ui";
import {
  ConfigService,
  errorMessage,
  RunnerService,
  SystemService,
} from "../lib/api";
import type {
  AppContextProps,
  FrontendInfo,
  JobRequest,
  ScraperAuthStatus,
  ScraperModule,
} from "../lib/types";

type RunnerMode = "scrape" | "generate";
type LogFilterKind = "all" | "found" | "missing" | "errors";

interface FlagDef {
  id: string;
  label: string;
  token: string;
  description: string;
}

const SCRAPE_COMMON_FLAGS: FlagDef[] = [
  {
    id: "onlymissing",
    label: "Skip already scraped",
    token: "onlymissing",
    description: "Only scrape ROMs that have no existing entries in cache.",
  },
  {
    id: "interactive",
    label: "Interactive match picker",
    token: "interactive",
    description:
      "Prompt to choose between multiple game matches when results are ambiguous.",
  },
  {
    id: "videos",
    label: "Download videos",
    token: "videos",
    description: "Download and cache gameplay videos when available.",
  },
  {
    id: "manuals",
    label: "Download manuals",
    token: "manuals",
    description: "Download and cache game manuals when available.",
  },
  {
    id: "__refresh__",
    label: "Force re-download",
    token: "--refresh",
    description:
      "Force re-scraping and overwrite existing cache entries for this module.",
  },
  {
    id: "unattend",
    label: "Run unattended",
    token: "unattend",
    description: "Skip interactive prompts and proceed unattended.",
  },
];

const SCRAPE_MORE_FLAGS: FlagDef[] = [
  {
    id: "fanarts",
    label: "Download fanart",
    token: "fanarts",
    description: "Download and cache fanart images when available.",
  },
  {
    id: "backcovers",
    label: "Download back covers",
    token: "backcovers",
    description: "Download and cache box back covers when available.",
  },
  {
    id: "unattendskip",
    label: "Skip ambiguous matches",
    token: "unattendskip",
    description: "Skip ambiguous games instead of prompting.",
  },
  {
    id: "unpack",
    label: "Unpack archives first",
    token: "unpack",
    description: "Unpack compressed archives before hashing ROMs.",
  },
  {
    id: "nosubdirs",
    label: "Ignore subdirectories",
    token: "nosubdirs",
    description: "Do not scan ROM subdirectories.",
  },
  {
    id: "noresize",
    label: "Keep original image size",
    token: "noresize",
    description:
      "Keep original downloaded image resolution without resizing.",
  },
  {
    id: "nohints",
    label: "Suppress CLI hints",
    token: "nohints",
    description: "Suppress Skyscraper CLI hints in output.",
  },
];

const GENERATE_COMMON_FLAGS: FlagDef[] = [
  {
    id: "nobrackets",
    label: "Clean title brackets",
    token: "nobrackets",
    description: "Strip (...) and [...] tags from generated game titles.",
  },
  {
    id: "videos",
    label: "Include videos",
    token: "videos",
    description: "Include videos in generated gamelist and media output.",
  },
  {
    id: "manuals",
    label: "Include manuals",
    token: "manuals",
    description: "Include manuals in generated gamelist and media output.",
  },
  {
    id: "pretend",
    label: "Dry run (no files written)",
    token: "pretend",
    description: "Dry run without modifying gamelist or media files.",
  },
  {
    id: "unattend",
    label: "Overwrite without asking",
    token: "unattend",
    description: "Overwrite existing gamelist without confirmation.",
  },
  {
    id: "miximages",
    label: "ES-DE miximages",
    token: "miximages",
    description: "Export composited miximages (EmulationStation DE).",
  },
];

const GENERATE_MORE_FLAGS: FlagDef[] = [
  {
    id: "fanarts",
    label: "Include fanart",
    token: "fanarts",
    description: "Include fanart images in generated media output.",
  },
  {
    id: "backcovers",
    label: "Include back covers",
    token: "backcovers",
    description: "Include back cover images in generated media output.",
  },
  {
    id: "theinfront",
    label: "Move ', The' to front",
    token: "theinfront",
    description: "Move trailing ', The' to the front of game titles.",
  },
  {
    id: "forcefilename",
    label: "Use ROM filename",
    token: "forcefilename",
    description: "Use ROM filename instead of scraped title in gamelist.",
  },
  {
    id: "relative",
    label: "Use relative paths",
    token: "relative",
    description: "Write relative ROM and media paths in gamelist.",
  },
  {
    id: "symlink",
    label: "Symlink media files",
    token: "symlink",
    description: "Create symlinks instead of copying media files.",
  },
  {
    id: "skipped",
    label: "Include unscraped ROMs",
    token: "skipped",
    description: "Include unscraped ROMs in the generated gamelist.",
  },
  {
    id: "nocropblack",
    label: "Keep black borders",
    token: "nocropblack",
    description:
      "Disable automatic black-border cropping during compositing.",
  },
  {
    id: "unattendskip",
    label: "Skip interactive entries",
    token: "unattendskip",
    description: "Skip entries requiring interaction.",
  },
  {
    id: "nohints",
    label: "Suppress CLI hints",
    token: "nohints",
    description: "Suppress Skyscraper CLI hints in output.",
  },
];

type LineCategory = "errors" | "found" | "missing" | "progress" | "info";

function getLogLineCategory(line: string): LineCategory {
  if (
    /\b(ERROR|FATAL|Cannot|Forcing thread|failed)\b/i.test(line) ||
    line.startsWith("ERR:")
  ) {
    return "errors";
  }
  if (/found!\s*:\)/i.test(line) || /\bSuccessfully\b/i.test(line)) {
    return "found";
  }
  if (/\bnot found\b/i.test(line) || /\bSkipping\b/i.test(line)) {
    return "missing";
  }
  if (/^#\d+\/\d+/.test(line.trim())) {
    return "progress";
  }
  return "info";
}

function classifyLogLineColor(category: LineCategory): string {
  switch (category) {
    case "errors":
      return "text-[#fb7185]";
    case "found":
      return "text-[#34d399]";
    case "missing":
      return "text-[#fbbf24]";
    case "progress":
      return "text-[#7dd3fc]";
    default:
      return "text-[#c7d0e0]";
  }
}

function setsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  if (setA.size !== b.length) return false;
  return b.every((item) => setA.has(item));
}

export function RunnerView(props: AppContextProps) {
  const {
    binaryInfo,
    platforms,
    scrapers,
    frontends,
    selectedPlatform,
    onSelectPlatform,
    onNavigate,
    notify,
    jobStatus,
    logs,
    onClearLogs,
  } = props;

  // Mode & primary targets
  const [mode, setMode] = useState<RunnerMode>("scrape");
  const [platformFilter, setPlatformFilter] = useState("");
  const [scraperId, setScraperId] = useState("");
  const [userCreds, setUserCreds] = useState("");
  const [showCreds, setShowCreds] = useState(false);
  const [authStatus, setAuthStatus] = useState<ScraperAuthStatus | null>(null);
  const [overrideCredsOpen, setOverrideCredsOpen] = useState(false);

  const [frontendId, setFrontendId] = useState("");
  const [frontendExtra, setFrontendExtra] = useState("");

  // Flags & sections
  const [scrapeFlags, setScrapeFlags] = useState<string[]>([]);
  const [generateFlags, setGenerateFlags] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(false);
  const [showMoreFlags, setShowMoreFlags] = useState(false);

  // Filters, limits & overrides
  const [showOverrides, setShowOverrides] = useState(false);
  const [threads, setThreads] = useState<string>("");
  const [minMatch, setMinMatch] = useState<string>("");
  const [verbosity, setVerbosity] = useState<string>("");
  const [region, setRegion] = useState("");
  const [lang, setLang] = useState("");
  const [includePattern, setIncludePattern] = useState("");
  const [excludePattern, setExcludePattern] = useState("");
  const [startAt, setStartAt] = useState("");
  const [endAt, setEndAt] = useState("");
  const [query, setQuery] = useState("");
  const [singleRomFile, setSingleRomFile] = useState("");

  const [inputFolder, setInputFolder] = useState("");
  const [gameListFolder, setGameListFolder] = useState("");
  const [mediaFolder, setMediaFolder] = useState("");
  const [cacheFolder, setCacheFolder] = useState("");
  const [artworkPath, setArtworkPath] = useState("");

  // Command preview & execution state
  const [showPreview, setShowPreview] = useState(true);
  const [previewCmd, setPreviewCmd] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  // Console state
  const [logFilter, setLogFilter] = useState<LogFilterKind>("all");
  const [logSearch, setLogSearch] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  // Initialize default scraper and frontend once catalogs load
  useEffect(() => {
    if (!scraperId && scrapers.length > 0) {
      const preferred =
        scrapers.find((s) => s.id === "screenscraper") ?? scrapers[0];
      setScraperId(preferred.id);
    }
  }, [scrapers, scraperId]);

  useEffect(() => {
    if (!frontendId && frontends.length > 0) {
      const preferred =
        frontends.find((f) => f.id === "emulationstation") ?? frontends[0];
      setFrontendId(preferred.id);
    }
  }, [frontends, frontendId]);

  // Fetch saved credential status whenever scraper changes
  useEffect(() => {
    setOverrideCredsOpen(false);
    setUserCreds("");
    setShowCreds(false);

    if (!scraperId) {
      setAuthStatus(null);
      return;
    }

    let cancelled = false;
    void ConfigService.GetScraperAuthStatus(scraperId)
      .then((status) => {
        if (!cancelled) {
          setAuthStatus(status);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAuthStatus(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [scraperId]);

  const selectedScraper: ScraperModule | undefined = useMemo(
    () => scrapers.find((s) => s.id === scraperId),
    [scrapers, scraperId]
  );

  const selectedFrontend: FrontendInfo | undefined = useMemo(
    () => frontends.find((f) => f.id === frontendId),
    [frontends, frontendId]
  );

  const filteredPlatforms = useMemo(() => {
    const q = platformFilter.trim().toLowerCase();
    if (!q) return platforms;
    return platforms.filter((p) => {
      if (p.id.toLowerCase().includes(q)) return true;
      return (p.aliases ?? []).some((a) => a.toLowerCase().includes(q));
    });
  }, [platforms, platformFilter]);

  const activeFlags = mode === "scrape" ? scrapeFlags : generateFlags;

  const toggleFlag = (flagId: string) => {
    if (flagId === "__refresh__") {
      setRefresh((v) => !v);
      return;
    }
    const setter = mode === "scrape" ? setScrapeFlags : setGenerateFlags;
    setter((prev) =>
      prev.includes(flagId)
        ? prev.filter((f) => f !== flagId)
        : [...prev, flagId]
    );
  };

  // Preset handlers
  const applyScrapePreset = (
    preset: "missing" | "interactive" | "full-media"
  ) => {
    if (preset === "missing") {
      setScrapeFlags(["onlymissing", "unattend", "nohints"]);
      setRefresh(false);
      return;
    }
    if (preset === "interactive") {
      if (!selectedScraper?.supportsInteractive) {
        const target =
          scrapers.find((s) => s.id === "thegamesdb") ??
          scrapers.find((s) => s.supportsInteractive);
        if (target) {
          setScraperId(target.id);
        }
      }
      setScrapeFlags((prev) => {
        const next = prev.filter((f) => f !== "unattend");
        return next.includes("interactive") ? next : [...next, "interactive"];
      });
      return;
    }
    if (preset === "full-media") {
      setScrapeFlags((prev) => {
        const merged = new Set(prev.filter((f) => f !== "interactive"));
        for (const id of [
          "onlymissing",
          "videos",
          "manuals",
          "fanarts",
          "backcovers",
          "unattend",
          "nohints",
        ]) {
          merged.add(id);
        }
        return Array.from(merged);
      });
    }
  };

  const applyGeneratePreset = (
    preset: "standard" | "dry-run" | "full-media"
  ) => {
    if (preset === "standard") {
      setGenerateFlags(["nobrackets", "unattend", "nohints"]);
      return;
    }
    if (preset === "dry-run") {
      setGenerateFlags(["pretend", "unattend", "nohints"]);
      return;
    }
    setGenerateFlags([
      "videos",
      "manuals",
      "fanarts",
      "backcovers",
      "miximages",
      "unattend",
      "nohints",
    ]);
  };

  // Active preset detection for visual highlight
  const activeScrapePreset = useMemo(() => {
    if (mode !== "scrape") return null;
    if (
      !refresh &&
      setsEqual(scrapeFlags, ["onlymissing", "unattend", "nohints"])
    ) {
      return "missing";
    }
    if (
      selectedScraper?.supportsInteractive &&
      scrapeFlags.includes("interactive") &&
      !scrapeFlags.includes("unattend")
    ) {
      return "interactive";
    }
    if (
      [
        "onlymissing",
        "videos",
        "manuals",
        "fanarts",
        "backcovers",
        "unattend",
        "nohints",
      ].every((id) => scrapeFlags.includes(id))
    ) {
      return "full-media";
    }
    return null;
  }, [mode, scrapeFlags, refresh, selectedScraper]);

  const activeGeneratePreset = useMemo(() => {
    if (mode !== "generate") return null;
    if (setsEqual(generateFlags, ["nobrackets", "unattend", "nohints"])) {
      return "standard";
    }
    if (setsEqual(generateFlags, ["pretend", "unattend", "nohints"])) {
      return "dry-run";
    }
    if (
      setsEqual(generateFlags, [
        "videos",
        "manuals",
        "fanarts",
        "backcovers",
        "miximages",
        "unattend",
        "nohints",
      ])
    ) {
      return "full-media";
    }
    return null;
  }, [mode, generateFlags]);

  // Clamp threads hint if scraper enforces maxThreads > 0
  const maxAllowedThreads =
    mode === "scrape" && selectedScraper && selectedScraper.maxThreads > 0
      ? selectedScraper.maxThreads
      : 8;

  // Build JobRequest from current form state
  const jobRequest: JobRequest = useMemo(() => {
    const parsedThreads = Number.parseInt(threads, 10);
    const parsedMinMatch = Number.parseInt(minMatch, 10);
    const parsedVerbosity = Number.parseInt(verbosity, 10);

    const effectiveFlags =
      mode === "scrape"
        ? scrapeFlags.filter(
            (f) =>
              f !== "interactive" || Boolean(selectedScraper?.supportsInteractive)
          )
        : generateFlags;

    const req: JobRequest = {
      mode,
      platform: selectedPlatform.trim(),
      flags: effectiveFlags.length > 0 ? effectiveFlags : undefined,
    };

    if (mode === "scrape") {
      if (scraperId) req.scraper = scraperId;
      if (
        selectedScraper &&
        (selectedScraper.credsMode === "required" ||
          selectedScraper.credsMode === "optional") &&
        userCreds.trim() !== ""
      ) {
        req.userCreds = userCreds.trim();
      }
      if (refresh) req.refresh = true;
    } else {
      if (frontendId) req.frontend = frontendId;
      if (selectedFrontend?.extraLabel && frontendExtra.trim() !== "") {
        req.frontendExtra = frontendExtra.trim();
      }
    }

    if (!Number.isNaN(parsedThreads) && parsedThreads > 0) {
      req.threads = Math.min(parsedThreads, maxAllowedThreads);
    }
    if (!Number.isNaN(parsedMinMatch) && parsedMinMatch > 0) {
      req.minMatch = Math.min(100, Math.max(1, parsedMinMatch));
    }
    if (!Number.isNaN(parsedVerbosity) && parsedVerbosity > 0) {
      req.verbosity = Math.min(3, Math.max(1, parsedVerbosity));
    }

    if (region.trim()) req.region = region.trim();
    if (lang.trim()) req.lang = lang.trim();
    if (includePattern.trim()) req.includePattern = includePattern.trim();
    if (excludePattern.trim()) req.excludePattern = excludePattern.trim();
    if (startAt.trim()) req.startAt = startAt.trim();
    if (endAt.trim()) req.endAt = endAt.trim();
    if (query.trim()) req.query = query.trim();
    if (singleRomFile.trim()) req.romFiles = [singleRomFile.trim()];

    if (inputFolder.trim()) req.inputFolder = inputFolder.trim();
    if (gameListFolder.trim()) req.gameListFolder = gameListFolder.trim();
    if (mediaFolder.trim()) req.mediaFolder = mediaFolder.trim();
    if (cacheFolder.trim()) req.cacheFolder = cacheFolder.trim();
    if (artworkPath.trim()) req.artworkPath = artworkPath.trim();

    return req;
  }, [
    mode,
    selectedPlatform,
    scraperId,
    selectedScraper,
    userCreds,
    refresh,
    scrapeFlags,
    generateFlags,
    frontendId,
    selectedFrontend,
    frontendExtra,
    threads,
    maxAllowedThreads,
    minMatch,
    verbosity,
    region,
    lang,
    includePattern,
    excludePattern,
    startAt,
    endAt,
    query,
    singleRomFile,
    inputFolder,
    gameListFolder,
    mediaFolder,
    cacheFolder,
    artworkPath,
  ]);

  // Debounced live CLI preview
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const cmd = await RunnerService.PreviewCommand(jobRequest);
        if (active) {
          setPreviewCmd(cmd);
          setPreviewError("");
        }
      } catch (err) {
        if (active) {
          setPreviewCmd("");
          setPreviewError(errorMessage(err));
        }
      }
    }, 120);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [jobRequest]);

  // Auto-scroll log viewer
  useEffect(() => {
    if (!autoScroll) return;
    const el = logContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [logs.length, autoScroll]);

  const categorizedLogs = useMemo(
    () =>
      logs.map((line) => ({
        line,
        category: getLogLineCategory(line),
      })),
    [logs]
  );

  const logCategoryCounts = useMemo(() => {
    let found = 0;
    let missing = 0;
    let errors = 0;
    for (const item of categorizedLogs) {
      if (item.category === "found") found++;
      else if (item.category === "missing") missing++;
      else if (item.category === "errors") errors++;
    }
    return {
      all: categorizedLogs.length,
      found,
      missing,
      errors,
    };
  }, [categorizedLogs]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return categorizedLogs.filter((item) => {
      if (logFilter !== "all" && item.category !== logFilter) {
        return false;
      }
      if (q && !item.line.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [categorizedLogs, logFilter, logSearch]);

  const handleCopyPreview = async () => {
    if (!previewCmd) return;
    try {
      await navigator.clipboard.writeText(previewCmd);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1500);
    } catch (err) {
      notify("error", "Copy failed", errorMessage(err));
    }
  };

  const handleCopyLogs = async () => {
    if (filteredLogs.length === 0) return;
    try {
      await navigator.clipboard.writeText(
        filteredLogs.map((item) => item.line).join("\n")
      );
      setCopiedLogs(true);
      window.setTimeout(() => setCopiedLogs(false), 1500);
    } catch (err) {
      notify("error", "Copy failed", errorMessage(err));
    }
  };

  const handleStart = async () => {
    if (!binaryInfo?.found) {
      notify(
        "error",
        "Skyscraper binary missing",
        "Configure the Skyscraper executable in Settings first."
      );
      return;
    }
    if (!selectedPlatform.trim()) {
      notify("error", "Platform required", "Select a target platform to run.");
      return;
    }
    if (mode === "scrape" && !scraperId) {
      notify("error", "Scraper required", "Select a scraping module.");
      return;
    }

    setSubmitting(true);
    try {
      await RunnerService.Start(jobRequest);
      notify(
        "info",
        mode === "scrape" ? "Scrape started" : "Gamelist generation started",
        `${selectedPlatform}${mode === "scrape" ? ` (${scraperId})` : ""}`
      );
    } catch (err) {
      notify("error", "Failed to start job", errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await RunnerService.Cancel();
      notify("info", "Interrupt sent", "Sent SIGINT to Skyscraper process.");
    } catch (err) {
      notify("error", "Failed to stop job", errorMessage(err));
    } finally {
      setCancelling(false);
    }
  };

  const handleRevealSkipped = async (filePath: string) => {
    if (!filePath) return;
    try {
      await SystemService.RevealInFileManager(filePath);
    } catch (err) {
      notify("error", "Could not reveal file", errorMessage(err));
    }
  };

  const handleResetOverrides = () => {
    setThreads("");
    setMinMatch("");
    setVerbosity("");
    setRegion("");
    setLang("");
    setIncludePattern("");
    setExcludePattern("");
    setStartAt("");
    setEndAt("");
    setQuery("");
    setSingleRomFile("");
    setInputFolder("");
    setGameListFolder("");
    setMediaFolder("");
    setCacheFolder("");
    setArtworkPath("");
  };

  // Phase badge calculation
  const phaseBadge = useMemo(() => {
    if (jobStatus.running) {
      if (jobStatus.activePrompt) {
        return { label: "Waiting for Input", variant: "amber" as const };
      }
      return { label: "Running", variant: "sky" as const };
    }
    if (
      (jobStatus.error && jobStatus.error.trim() !== "") ||
      (jobStatus.exitCode != null && jobStatus.exitCode !== 0)
    ) {
      return { label: "Failed", variant: "rose" as const };
    }
    if (jobStatus.jobId) {
      return { label: "Completed", variant: "emerald" as const };
    }
    return { label: "Idle", variant: "default" as const };
  }, [jobStatus]);

  const { progress, summary } = jobStatus;
  const hasProgressTotal = progress.total > 0;
  const pct = hasProgressTotal
    ? Math.min(100, Math.round((progress.current / progress.total) * 100))
    : 0;
  const isIndeterminate = jobStatus.running && !hasProgressTotal;

  const canStart =
    Boolean(binaryInfo?.found) &&
    selectedPlatform.trim() !== "" &&
    (mode === "generate" || scraperId !== "") &&
    !submitting;

  const overrideCount = [
    threads,
    minMatch,
    verbosity,
    region,
    lang,
    includePattern,
    excludePattern,
    startAt,
    endAt,
    query,
    singleRomFile,
    inputFolder,
    gameListFolder,
    mediaFolder,
    cacheFolder,
    artworkPath,
  ].filter((v) => v.trim() !== "").length;

  const commonFlagsList =
    mode === "scrape" ? SCRAPE_COMMON_FLAGS : GENERATE_COMMON_FLAGS;
  const moreFlagsList =
    mode === "scrape" ? SCRAPE_MORE_FLAGS : GENERATE_MORE_FLAGS;
  const activeMoreFlagCount = moreFlagsList.filter((f) =>
    activeFlags.includes(f.id)
  ).length;
  const activeCommonFlagCount = commonFlagsList.filter((f) =>
    f.id === "__refresh__"
      ? refresh
      : (f.id !== "interactive" || Boolean(selectedScraper?.supportsInteractive)) &&
        activeFlags.includes(f.id)
  ).length;

  const credsSupported =
    selectedScraper != null &&
    (selectedScraper.credsMode === "required" ||
      selectedScraper.credsMode === "optional");

  return (
    <div className="h-full flex overflow-hidden bg-[#0e1015] text-[#eef1f8]">
      {/* Left Control Panel */}
      <aside className="w-[430px] shrink-0 border-r border-[#282e3f] bg-[#141720] flex flex-col overflow-hidden">
        {/* Header & Mode Switch */}
        <div className="px-4 pt-3.5 pb-3 border-b border-[#282e3f] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold tracking-tight text-[#eef1f8]">
              Single-Platform Runner
            </h2>
            <button
              type="button"
              onClick={() => onNavigate("scrape")}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#9aa4bd] hover:bg-[#1b1f2b] hover:text-[#fbbf24] transition-colors cursor-pointer"
            >
              <span>Multi-Platform Batch</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#282e3f] bg-[#0e1015] p-1">
            <button
              type="button"
              onClick={() => setMode("scrape")}
              className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
                mode === "scrape"
                  ? "bg-[#f59e0b] text-[#0e1015] font-semibold shadow-sm"
                  : "text-[#9aa4bd] hover:text-[#eef1f8]"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>1. Gather to Cache</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("generate")}
              className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
                mode === "generate"
                  ? "bg-[#f59e0b] text-[#0e1015] font-semibold shadow-sm"
                  : "text-[#9aa4bd] hover:text-[#eef1f8]"
              }`}
            >
              <FolderOutput className="h-3.5 w-3.5" />
              <span>2. Generate Gamelist</span>
            </button>
          </div>

          <p className="text-[11px] text-[#8b95b0] leading-snug">
            {mode === "scrape"
              ? "Downloads game metadata and media from a scraper into Skyscraper's local cache."
              : "Composites artwork from cache and writes the frontend gamelist and media folders."}
          </p>
        </div>

        {/* Scrollable configuration form */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {/* Quick Preset Chips */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8b95b0]">
                <Sparkles className="h-3 w-3 text-[#f59e0b]" />
                <span>Quick Presets</span>
              </span>
              {(activeFlags.length > 0 || (mode === "scrape" && refresh)) && (
                <button
                  type="button"
                  onClick={() => {
                    if (mode === "scrape") {
                      setScrapeFlags([]);
                      setRefresh(false);
                    } else {
                      setGenerateFlags([]);
                    }
                  }}
                  className="text-[11px] text-[#8b95b0] hover:text-[#eef1f8] cursor-pointer"
                >
                  Reset flags
                </button>
              )}
            </div>

            {mode === "scrape" ? (
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => applyScrapePreset("missing")}
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    activeScrapePreset === "missing"
                      ? "border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fbbf24]"
                      : "border-[#282e3f] bg-[#1b1f2b] text-[#b4bdd4] hover:border-[#3b445e] hover:text-[#eef1f8]"
                  }`}
                >
                  Missing Only
                </button>
                <button
                  type="button"
                  onClick={() => applyScrapePreset("interactive")}
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    activeScrapePreset === "interactive"
                      ? "border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fbbf24]"
                      : "border-[#282e3f] bg-[#1b1f2b] text-[#b4bdd4] hover:border-[#3b445e] hover:text-[#eef1f8]"
                  }`}
                >
                  Interactive Match
                </button>
                <button
                  type="button"
                  onClick={() => applyScrapePreset("full-media")}
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    activeScrapePreset === "full-media"
                      ? "border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fbbf24]"
                      : "border-[#282e3f] bg-[#1b1f2b] text-[#b4bdd4] hover:border-[#3b445e] hover:text-[#eef1f8]"
                  }`}
                >
                  Full Media
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => applyGeneratePreset("standard")}
                  className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    activeGeneratePreset === "standard"
                      ? "border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fbbf24]"
                      : "border-[#282e3f] bg-[#1b1f2b] text-[#b4bdd4] hover:border-[#3b445e] hover:text-[#eef1f8]"
                  }`}
                >
                  Standard Clean
                </button>
                <button
                  type="button"
                  onClick={() => applyGeneratePreset("dry-run")}
                  className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    activeGeneratePreset === "dry-run"
                      ? "border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fbbf24]"
                      : "border-[#282e3f] bg-[#1b1f2b] text-[#b4bdd4] hover:border-[#3b445e] hover:text-[#eef1f8]"
                  }`}
                >
                  Dry Run (Pretend)
                </button>
                <button
                  type="button"
                  onClick={() => applyGeneratePreset("full-media")}
                  className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer truncate ${
                    activeGeneratePreset === "full-media"
                      ? "border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fbbf24]"
                      : "border-[#282e3f] bg-[#1b1f2b] text-[#b4bdd4] hover:border-[#3b445e] hover:text-[#eef1f8]"
                  }`}
                  title="Full Media + Miximages"
                >
                  Full + Miximages
                </button>
              </div>
            )}
          </div>

          {/* Target & Source Card */}
          <section className="rounded-xl border border-[#282e3f] bg-[#0e1015]/50 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-[#9aa4bd]">
                Target &amp; Source
              </h3>
              {selectedPlatform ? (
                <Badge variant="amber" className="font-mono-code">
                  {selectedPlatform}
                </Badge>
              ) : (
                <Badge variant="rose">No platform</Badge>
              )}
            </div>

            {/* Searchable Platform selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[12px] font-medium text-[#eef1f8]">
                  Platform{" "}
                  <span className="font-mono-code text-[#8b95b0]">(-p)</span>
                </label>
                <span className="text-[11px] text-[#8b95b0] tabular-nums">
                  {filteredPlatforms.length}/{platforms.length}
                </span>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#6b748f]" />
                <input
                  type="text"
                  value={platformFilter}
                  onChange={(e) => setPlatformFilter(e.target.value)}
                  placeholder="Filter platforms (e.g. snes, psx, arcade)..."
                  className="h-7 w-full rounded-md border border-[#282e3f] bg-[#0e1015] pl-8 pr-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                />
              </div>
              <select
                value={selectedPlatform}
                onChange={(e) => onSelectPlatform(e.target.value)}
                className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
              >
                <option value="">Select a platform...</option>
                {selectedPlatform &&
                  !filteredPlatforms.some((p) => p.id === selectedPlatform) && (
                    <option value={selectedPlatform}>{selectedPlatform}</option>
                  )}
                {filteredPlatforms.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id}
                    {p.aliases && p.aliases.length > 0
                      ? ` (${p.aliases.slice(0, 2).join(", ")})`
                      : ""}
                  </option>
                ))}
              </select>
            </div>

            {/* Mode-specific Source or Frontend */}
            {mode === "scrape" ? (
              <div className="space-y-2.5 pt-2.5 border-t border-[#282e3f]/70">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[12px] font-medium text-[#eef1f8]">
                      Scraper{" "}
                      <span className="font-mono-code text-[#8b95b0]">(-s)</span>
                    </label>
                    {selectedScraper && (
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant={
                            selectedScraper.type === "online" ? "sky" : "emerald"
                          }
                        >
                          {selectedScraper.type}
                        </Badge>
                        {!authStatus?.configured && (
                          <Badge
                            variant={
                              selectedScraper.credsMode === "required"
                                ? "rose"
                                : selectedScraper.credsMode === "optional"
                                  ? "amber"
                                  : "default"
                            }
                          >
                            {selectedScraper.credsMode === "required"
                              ? "creds required"
                              : selectedScraper.credsMode === "optional"
                                ? "creds optional"
                                : "no creds"}
                          </Badge>
                        )}
                      </div>
                    )}
                  </div>

                  <select
                    value={scraperId}
                    onChange={(e) => setScraperId(e.target.value)}
                    className="h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
                  >
                    {scrapers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.id})
                      </option>
                    ))}
                  </select>

                  {selectedScraper?.rateNote && (
                    <p className="text-[11px] text-[#8b95b0] leading-snug">
                      {selectedScraper.rateNote}
                    </p>
                  )}
                </div>

                {/* Credentials status / input */}
                {credsSupported && (
                  <div className="space-y-2 pt-1">
                    {authStatus?.configured ? (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#10b981]/35 bg-[#10b981]/15 px-2.5 py-1 text-[11px] font-medium text-[#34d399]">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              Saved login active (
                              {authStatus.username || "configured"})
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setOverrideCredsOpen((prev) => {
                                const next = !prev;
                                if (!next) setUserCreds("");
                                return next;
                              });
                            }}
                            className="inline-flex items-center gap-1 text-[11px] text-[#9aa4bd] hover:text-[#eef1f8] cursor-pointer"
                          >
                            {overrideCredsOpen ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                            <span>Override credentials for this run</span>
                          </button>
                        </div>

                        {overrideCredsOpen && (
                          <div className="space-y-1.5 rounded-lg border border-[#282e3f] bg-[#141720] p-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <label className="text-[11px] font-medium text-[#b4bdd4]">
                                One-off override{" "}
                                <span className="font-mono-code text-[#8b95b0]">
                                  (-u)
                                </span>
                              </label>
                              {selectedScraper?.credsHint && (
                                <span className="font-mono-code text-[10px] text-[#8b95b0]">
                                  {selectedScraper.credsHint}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <input
                                type={showCreds ? "text" : "password"}
                                value={userCreds}
                                onChange={(e) => setUserCreds(e.target.value)}
                                placeholder={
                                  selectedScraper?.credsHint || "user:password"
                                }
                                autoComplete="off"
                                spellCheck={false}
                                className="font-mono-code h-8 flex-1 min-w-0 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                              />
                              <Button
                                variant="secondary"
                                size="md"
                                onClick={() => setShowCreds((v) => !v)}
                                title={
                                  showCreds
                                    ? "Hide credentials"
                                    : "Show credentials"
                                }
                                className="px-2.5"
                              >
                                {showCreds ? (
                                  <EyeOff className="h-3.5 w-3.5 text-[#9aa4bd]" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5 text-[#9aa4bd]" />
                                )}
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#eef1f8]">
                            <KeyRound className="h-3.5 w-3.5 text-[#f59e0b]" />
                            <span>
                              Credentials{" "}
                              <span className="font-mono-code text-[#8b95b0]">
                                (-u)
                              </span>
                            </span>
                          </label>
                          {selectedScraper?.credsHint && (
                            <span className="font-mono-code text-[11px] text-[#8b95b0]">
                              {selectedScraper.credsHint}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type={showCreds ? "text" : "password"}
                            value={userCreds}
                            onChange={(e) => setUserCreds(e.target.value)}
                            placeholder={
                              selectedScraper?.credsMode === "required"
                                ? "Required for this scraper"
                                : "Optional if set in config.ini"
                            }
                            autoComplete="off"
                            spellCheck={false}
                            className="font-mono-code h-8 flex-1 min-w-0 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                          />
                          <Button
                            variant="secondary"
                            size="md"
                            onClick={() => setShowCreds((v) => !v)}
                            title={
                              showCreds
                                ? "Hide credentials"
                                : "Show credentials"
                            }
                            className="px-2.5"
                          >
                            {showCreds ? (
                              <EyeOff className="h-3.5 w-3.5 text-[#9aa4bd]" />
                            ) : (
                              <Eye className="h-3.5 w-3.5 text-[#9aa4bd]" />
                            )}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5 pt-2.5 border-t border-[#282e3f]/70">
                <div className="space-y-1.5">
                  <label className="text-[12px] font-medium text-[#eef1f8]">
                    Target Frontend{" "}
                    <span className="font-mono-code text-[#8b95b0]">(-f)</span>
                  </label>
                  <select
                    value={frontendId}
                    onChange={(e) => setFrontendId(e.target.value)}
                    className="h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
                  >
                    {frontends.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({f.id})
                      </option>
                    ))}
                  </select>
                  {selectedFrontend && (
                    <p className="text-[11px] text-[#8b95b0]">
                      Writes{" "}
                      <span className="font-mono-code text-[#b4bdd4]">
                        {selectedFrontend.defaultGameListFilename}
                      </span>
                    </p>
                  )}
                </div>

                {selectedFrontend?.extraLabel && (
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-[#eef1f8]">
                      {selectedFrontend.extraLabel}{" "}
                      <span className="font-mono-code text-[#8b95b0]">(-e)</span>
                    </label>
                    <input
                      type="text"
                      value={frontendExtra}
                      onChange={(e) => setFrontendExtra(e.target.value)}
                      placeholder={`Optional ${selectedFrontend.extraLabel.toLowerCase()}...`}
                      spellCheck={false}
                      className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                    />
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Common Options Card */}
          <section className="rounded-xl border border-[#282e3f] bg-[#0e1015]/50 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-[#9aa4bd]">
                Common Options
              </h3>
              {activeCommonFlagCount > 0 && (
                <Badge variant="amber">{activeCommonFlagCount} active</Badge>
              )}
            </div>

            <div className="divide-y divide-[#282e3f]/60">
              {commonFlagsList.map((opt) => {
                const isInteractiveDisabled =
                  mode === "scrape" &&
                  opt.id === "interactive" &&
                  !selectedScraper?.supportsInteractive;
                const checked =
                  opt.id === "__refresh__"
                    ? refresh
                    : !isInteractiveDisabled && activeFlags.includes(opt.id);
                const subtitle = isInteractiveDisabled
                  ? `Not supported by ${selectedScraper?.name ?? "this scraper"}`
                  : undefined;

                return (
                  <div
                    key={opt.id}
                    title={opt.description}
                    className="flex items-start justify-between gap-2 py-2 first:pt-0.5 last:pb-0.5"
                  >
                    <div className="min-w-0 flex-1">
                      <Toggle
                        checked={checked}
                        onChange={() => toggleFlag(opt.id)}
                        label={opt.label}
                        description={subtitle}
                        disabled={isInteractiveDisabled}
                      />
                    </div>
                    <span
                      className={`font-mono-code mt-0.5 shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${
                        checked
                          ? "border-[#f59e0b]/40 bg-[#f59e0b]/15 text-[#fbbf24]"
                          : "border-[#282e3f] bg-[#141720] text-[#8b95b0]"
                      }`}
                    >
                      {opt.token}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Collapsible More CLI Flags */}
          <section className="rounded-xl border border-[#282e3f] bg-[#0e1015]/50 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowMoreFlags((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left hover:bg-[#1b1f2b]/60 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-[#9aa4bd]">
                <Wrench className="h-3.5 w-3.5 text-[#f59e0b]" />
                <span>More CLI Flags</span>
              </span>
              <span className="flex items-center gap-2">
                {activeMoreFlagCount > 0 && (
                  <Badge variant="amber">{activeMoreFlagCount} active</Badge>
                )}
                {showMoreFlags ? (
                  <ChevronDown className="h-4 w-4 text-[#8b95b0]" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[#8b95b0]" />
                )}
              </span>
            </button>

            {showMoreFlags && (
              <div className="border-t border-[#282e3f] px-3.5 py-2.5 divide-y divide-[#282e3f]/60">
                {moreFlagsList.map((flag) => {
                  const checked = activeFlags.includes(flag.id);
                  return (
                    <div
                      key={flag.id}
                      title={flag.description}
                      className="flex items-start justify-between gap-2 py-2 first:pt-0.5 last:pb-0.5"
                    >
                      <div className="min-w-0 flex-1">
                        <Toggle
                          checked={checked}
                          onChange={() => toggleFlag(flag.id)}
                          label={flag.label}
                        />
                      </div>
                      <span
                        className={`font-mono-code mt-0.5 shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${
                          checked
                            ? "border-[#f59e0b]/40 bg-[#f59e0b]/15 text-[#fbbf24]"
                            : "border-[#282e3f] bg-[#141720] text-[#8b95b0]"
                        }`}
                      >
                        {flag.token}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Collapsible Filters, Limits & Path Overrides */}
          <section className="rounded-xl border border-[#282e3f] bg-[#0e1015]/50 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowOverrides((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left hover:bg-[#1b1f2b]/60 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-[#9aa4bd]">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#f59e0b]" />
                <span>Filters, Limits &amp; Path Overrides</span>
              </span>
              <span className="flex items-center gap-2">
                {overrideCount > 0 && (
                  <Badge variant="amber">{overrideCount} active</Badge>
                )}
                {showOverrides ? (
                  <ChevronDown className="h-4 w-4 text-[#8b95b0]" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[#8b95b0]" />
                )}
              </span>
            </button>

            {showOverrides && (
              <div className="border-t border-[#282e3f] p-3.5 space-y-3">
                {overrideCount > 0 && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleResetOverrides}
                      className="text-[11px] text-[#8b95b0] hover:text-[#eef1f8] cursor-pointer"
                    >
                      Clear all overrides
                    </button>
                  </div>
                )}

                {/* Numeric limits */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Threads (-t)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={maxAllowedThreads}
                      value={threads}
                      onChange={(e) => setThreads(e.target.value)}
                      placeholder="auto"
                      className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                    />
                    {mode === "scrape" &&
                      selectedScraper &&
                      selectedScraper.maxThreads > 0 && (
                        <p className="text-[10px] text-[#fbbf24]">
                          Max {selectedScraper.maxThreads}
                        </p>
                      )}
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Min Match (-m)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={minMatch}
                      onChange={(e) => setMinMatch(e.target.value)}
                      placeholder="65%"
                      className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Verbosity
                    </label>
                    <select
                      value={verbosity}
                      onChange={(e) => setVerbosity(e.target.value)}
                      className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2 text-[12px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
                    >
                      <option value="">0 (default)</option>
                      <option value="1">1</option>
                      <option value="2">2</option>
                      <option value="3">3</option>
                    </select>
                  </div>
                </div>

                {/* Locale */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Region (--region)
                    </label>
                    <input
                      type="text"
                      value={region}
                      onChange={(e) => setRegion(e.target.value)}
                      placeholder="e.g. us, eu, jp"
                      spellCheck={false}
                      className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Language (--lang)
                    </label>
                    <input
                      type="text"
                      value={lang}
                      onChange={(e) => setLang(e.target.value)}
                      placeholder="e.g. en, de, jp"
                      spellCheck={false}
                      className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Patterns */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Include Pattern
                    </label>
                    <input
                      type="text"
                      value={includePattern}
                      onChange={(e) => setIncludePattern(e.target.value)}
                      placeholder="*Mario*"
                      spellCheck={false}
                      className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Exclude Pattern
                    </label>
                    <input
                      type="text"
                      value={excludePattern}
                      onChange={(e) => setExcludePattern(e.target.value)}
                      placeholder="*Demo*"
                      spellCheck={false}
                      className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Start / End */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Start At (--startat)
                    </label>
                    <input
                      type="text"
                      value={startAt}
                      onChange={(e) => setStartAt(e.target.value)}
                      placeholder="Filename..."
                      spellCheck={false}
                      className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      End At (--endat)
                    </label>
                    <input
                      type="text"
                      value={endAt}
                      onChange={(e) => setEndAt(e.target.value)}
                      placeholder="Filename..."
                      spellCheck={false}
                      className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Custom query + Single ROM */}
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#b4bdd4]">
                    Custom Query (--query)
                  </label>
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="e.g. md5=... or search title"
                    spellCheck={false}
                    className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#b4bdd4]">
                    Single ROM File (positional arg)
                  </label>
                  <PathPicker
                    mode="file"
                    title="Select Single ROM File"
                    value={singleRomFile}
                    onChange={setSingleRomFile}
                    placeholder="Optional single ROM path..."
                  />
                </div>

                {/* Folder & artwork overrides */}
                <div className="pt-2 border-t border-[#282e3f]/70 space-y-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Input ROM Folder (-i)
                    </label>
                    <PathPicker
                      mode="dir"
                      title="Select Input ROM Folder"
                      value={inputFolder}
                      onChange={setInputFolder}
                      placeholder="Override config.ini inputFolder..."
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Gamelist Folder (-g)
                    </label>
                    <PathPicker
                      mode="dir"
                      title="Select Gamelist Output Folder"
                      value={gameListFolder}
                      onChange={setGameListFolder}
                      placeholder="Override config.ini gameListFolder..."
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Media Folder (-o)
                    </label>
                    <PathPicker
                      mode="dir"
                      title="Select Media Output Folder"
                      value={mediaFolder}
                      onChange={setMediaFolder}
                      placeholder="Override config.ini mediaFolder..."
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Cache Folder (-d)
                    </label>
                    <PathPicker
                      mode="dir"
                      title="Select Cache Folder"
                      value={cacheFolder}
                      onChange={setCacheFolder}
                      placeholder="Override config.ini cacheFolder..."
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#b4bdd4]">
                      Artwork XML (-a)
                    </label>
                    <PathPicker
                      mode="file"
                      title="Select Artwork XML File"
                      value={artworkPath}
                      onChange={setArtworkPath}
                      placeholder="Override artwork.xml path..."
                    />
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Sticky Footer */}
        <div className="p-3.5 border-t border-[#282e3f] bg-[#141720] space-y-2.5">
          <div className="rounded-lg border border-[#282e3f] bg-[#0b0d12] overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
              <button
                type="button"
                onClick={() => setShowPreview((v) => !v)}
                className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#8b95b0] hover:text-[#eef1f8] cursor-pointer"
              >
                {showPreview ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
                <span>CLI Preview</span>
              </button>
              <button
                type="button"
                disabled={!previewCmd}
                onClick={handleCopyPreview}
                title="Copy command"
                className="inline-flex items-center gap-1 text-[11px] text-[#9aa4bd] hover:text-[#eef1f8] disabled:opacity-40 cursor-pointer"
              >
                {copiedCmd ? (
                  <>
                    <Check className="h-3 w-3 text-[#10b981]" />
                    <span className="text-[#10b981]">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            {showPreview && (
              <div className="border-t border-[#282e3f]/60 px-2.5 py-2 font-mono-code max-h-16 overflow-y-auto break-all text-[11px] leading-relaxed text-[#b4bdd4] select-text">
                {previewCmd ? (
                  previewCmd
                ) : (
                  <span className="text-[#6b748f]">
                    {previewError || "Select a platform to preview command..."}
                  </span>
                )}
              </div>
            )}
          </div>

          {!binaryInfo?.found && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-2.5 py-1.5 text-[11px] text-[#fbbf24]">
              <span className="flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>Skyscraper binary not found.</span>
              </span>
              <button
                type="button"
                onClick={() => onNavigate("settings")}
                className="inline-flex items-center gap-1 font-semibold underline hover:text-[#fde68a] cursor-pointer"
              >
                <SettingsIcon className="h-3 w-3" />
                <span>Settings</span>
              </button>
            </div>
          )}

          {jobStatus.running ? (
            <Button
              variant="danger"
              size="md"
              disabled={cancelling}
              onClick={handleCancel}
              className="w-full h-9"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>{cancelling ? "Stopping..." : "Stop Job (SIGINT)"}</span>
            </Button>
          ) : (
            <Button
              variant="primary"
              size="md"
              disabled={!canStart}
              onClick={handleStart}
              className="w-full h-9"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>
                {submitting
                  ? "Starting..."
                  : mode === "scrape"
                    ? "Start Scrape"
                    : "Generate Gamelist"}
              </span>
            </Button>
          )}
        </div>
      </aside>

      {/* Right Live Execution & Console Panel */}
      <main className="flex-1 min-w-0 flex flex-col bg-[#0e1015] overflow-hidden">
        {/* Status & Progress Header */}
        <header className="p-4 border-b border-[#282e3f] bg-[#141720]/70 space-y-3">
          {/* Top status row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={phaseBadge.variant}>{phaseBadge.label}</Badge>
              {jobStatus.platform ? (
                <span className="text-[12px] text-[#eef1f8] font-medium">
                  <span className="font-mono-code text-[#f59e0b]">
                    {jobStatus.platform}
                  </span>
                  {jobStatus.mode && (
                    <span className="text-[#8b95b0]">
                      {" "}
                      ·{" "}
                      {jobStatus.mode === "scrape"
                        ? "Gather to Cache"
                        : jobStatus.mode === "generate"
                          ? "Generate Gamelist"
                          : jobStatus.mode}
                      {jobStatus.scraper ? ` (${jobStatus.scraper})` : ""}
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-[12px] text-[#8b95b0]">
                  {selectedPlatform ? (
                    <>
                      Target:{" "}
                      <span className="font-mono-code text-[#eef1f8]">
                        {selectedPlatform}
                      </span>{" "}
                      ·{" "}
                      {mode === "scrape"
                        ? "Gather to Cache"
                        : "Generate Gamelist"}
                    </>
                  ) : (
                    "Ready to run Skyscraper"
                  )}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {progress.elapsed && (
                <Badge variant="default">
                  Elapsed:{" "}
                  <span className="font-mono-code">{progress.elapsed}</span>
                </Badge>
              )}
              {progress.eta && (
                <Badge variant="default">
                  ETA: <span className="font-mono-code">{progress.eta}</span>
                </Badge>
              )}
              {progress.requestsRemaining != null && (
                <Badge variant="sky">
                  Quota:{" "}
                  <span className="font-mono-code">
                    {progress.requestsRemaining}
                  </span>
                </Badge>
              )}
            </div>
          </div>

          {/* Active game + progress bar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#eef1f8]">
                {progress.currentGame ? (
                  <span className="font-mono-code" title={progress.currentGame}>
                    {progress.currentGame}
                  </span>
                ) : jobStatus.running ? (
                  <span className="text-[#9aa4bd]">
                    Initializing Skyscraper...
                  </span>
                ) : (
                  <span className="text-[#8b95b0] font-normal text-[12px]">
                    No active game
                  </span>
                )}
              </div>
              <span className="font-mono-code shrink-0 text-[11px] text-[#9aa4bd] tabular-nums">
                {hasProgressTotal
                  ? `${progress.current} / ${progress.total} (${pct}%)`
                  : jobStatus.running
                    ? "Starting..."
                    : "0 / 0"}
              </span>
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full border border-[#282e3f] bg-[#0b0d12]">
              {isIndeterminate ? (
                <div className="h-full w-1/3 animate-pulse rounded-full bg-[#f59e0b]" />
              ) : (
                <div
                  className={`h-full transition-all duration-300 ${
                    phaseBadge.variant === "rose"
                      ? "bg-[#f43f5e]"
                      : phaseBadge.variant === "emerald"
                        ? "bg-[#10b981]"
                        : "bg-[#f59e0b]"
                  }`}
                  style={{ width: `${pct}%` }}
                />
              )}
            </div>
          </div>

          {/* 4 compact stat cards */}
          <div className="grid grid-cols-4 gap-2.5">
            <div className="rounded-lg border border-[#282e3f] bg-[#141720] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b95b0]">
                Total
              </div>
              <div className="font-mono-code mt-0.5 text-[15px] font-semibold text-[#eef1f8] tabular-nums">
                {summary ? summary.totalGames : progress.total}
              </div>
            </div>

            <div className="rounded-lg border border-[#282e3f] bg-[#141720] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b95b0]">
                Found
              </div>
              <div className="font-mono-code mt-0.5 text-[15px] font-semibold text-[#10b981] tabular-nums">
                {summary ? summary.processed : progress.found}
              </div>
            </div>

            <div className="rounded-lg border border-[#282e3f] bg-[#141720] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b95b0]">
                Not Found
              </div>
              <div className="font-mono-code mt-0.5 text-[15px] font-semibold text-[#f59e0b] tabular-nums">
                {summary ? summary.skipped : progress.notFound}
              </div>
            </div>

            <div className="rounded-lg border border-[#282e3f] bg-[#141720] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b95b0]">
                {summary?.avgMatch || summary?.avgCompleteness
                  ? "Avg Match / Exit"
                  : "Exit Code"}
              </div>
              <div className="font-mono-code mt-0.5 text-[15px] font-semibold text-[#eef1f8] truncate tabular-nums">
                {summary?.avgMatch || summary?.avgCompleteness
                  ? [summary.avgMatch, summary.avgCompleteness]
                      .filter(Boolean)
                      .join(" / ")
                  : jobStatus.exitCode != null
                    ? String(jobStatus.exitCode)
                    : "—"}
              </div>
            </div>
          </div>

          {/* Completion summary strip */}
          {summary && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#10b981]/30 bg-[#10b981]/10 px-3 py-2 text-[12px] text-[#d1fae5]">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {summary.completionTime && (
                  <span>
                    Completed in{" "}
                    <span className="font-mono-code font-semibold">
                      {summary.completionTime}
                    </span>
                  </span>
                )}
                {summary.avgMatch && (
                  <span>
                    Avg match:{" "}
                    <span className="font-mono-code font-semibold">
                      {summary.avgMatch}
                    </span>
                  </span>
                )}
                {summary.avgCompleteness && (
                  <span>
                    Completeness:{" "}
                    <span className="font-mono-code font-semibold">
                      {summary.avgCompleteness}
                    </span>
                  </span>
                )}
              </div>

              {summary.skippedFile && (
                <div className="flex items-center gap-2">
                  <span
                    className="font-mono-code max-w-[280px] truncate text-[11px] text-[#a7f3d0]"
                    title={summary.skippedFile}
                  >
                    Skipped: {summary.skippedFile}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => handleRevealSkipped(summary.skippedFile!)}
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Reveal</span>
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* Error banner */}
          {jobStatus.error && jobStatus.error.trim() !== "" && (
            <div className="flex items-start gap-2 rounded-lg border border-[#f43f5e]/40 bg-[#f43f5e]/15 px-3 py-2 text-[12px] text-[#fecdd3]">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#fb7185] mt-0.5" />
              <span className="font-mono-code break-words">
                {jobStatus.error}
              </span>
            </div>
          )}
        </header>

        {/* Live Terminal Log Viewer */}
        <section className="flex-1 min-h-0 flex flex-col">
          {/* Toolbar */}
          <div className="px-4 py-2 border-b border-[#282e3f] bg-[#141720]/40 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <Terminal className="h-3.5 w-3.5 text-[#f59e0b]" />
                <span className="text-[12px] font-semibold text-[#eef1f8]">
                  Live Output
                </span>
              </div>

              <Badge variant="default" className="tabular-nums">
                {logFilter !== "all" || logSearch.trim()
                  ? `${filteredLogs.length} / ${logs.length}`
                  : `${logs.length} lines`}
              </Badge>

              {/* Quick Filter Pills */}
              <div className="flex items-center gap-1 pl-1">
                {(
                  [
                    { id: "all", label: "All", count: logCategoryCounts.all },
                    {
                      id: "found",
                      label: "Found",
                      count: logCategoryCounts.found,
                    },
                    {
                      id: "missing",
                      label: "Missing",
                      count: logCategoryCounts.missing,
                    },
                    {
                      id: "errors",
                      label: "Errors",
                      count: logCategoryCounts.errors,
                    },
                  ] as const
                ).map((pill) => {
                  const active = logFilter === pill.id;
                  const activeTone =
                    pill.id === "errors"
                      ? "border-[#f43f5e]/50 bg-[#f43f5e]/15 text-[#fb7185]"
                      : pill.id === "found"
                        ? "border-[#10b981]/50 bg-[#10b981]/15 text-[#34d399]"
                        : pill.id === "missing"
                          ? "border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fbbf24]"
                          : "border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fbbf24]";

                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setLogFilter(pill.id)}
                      className={`h-6 inline-flex items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors cursor-pointer ${
                        active
                          ? activeTone
                          : "border-[#282e3f] bg-[#1b1f2b]/70 text-[#9aa4bd] hover:text-[#eef1f8]"
                      }`}
                    >
                      <span>{pill.label}</span>
                      {pill.id !== "all" && pill.count > 0 && (
                        <span className="font-mono-code text-[10px] opacity-85 tabular-nums">
                          {pill.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-[#6b748f]" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Filter logs..."
                  className="h-7 w-40 rounded-md border border-[#282e3f] bg-[#0e1015] pl-7 pr-6 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                />
                {logSearch && (
                  <button
                    type="button"
                    onClick={() => setLogSearch("")}
                    title="Reset filter"
                    className="absolute right-1.5 top-1.5 text-[#6b748f] hover:text-[#eef1f8] cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setAutoScroll((v) => !v)}
                className={`h-7 inline-flex items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  autoScroll
                    ? "border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fbbf24]"
                    : "border-[#282e3f] bg-[#1b1f2b] text-[#9aa4bd] hover:text-[#eef1f8]"
                }`}
              >
                <span>Auto-scroll</span>
              </button>

              <Button
                variant="secondary"
                size="sm"
                disabled={filteredLogs.length === 0}
                onClick={handleCopyLogs}
              >
                {copiedLogs ? (
                  <>
                    <Check className="h-3 w-3 text-[#10b981]" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copy</span>
                  </>
                )}
              </Button>

              <Button
                variant="ghost"
                size="sm"
                disabled={logs.length === 0}
                onClick={onClearLogs}
                title="Clear console output"
              >
                <Trash2 className="h-3 w-3" />
                <span>Clear</span>
              </Button>
            </div>
          </div>

          {/* Scrollable monospace log container */}
          <div
            ref={logContainerRef}
            className="flex-1 overflow-y-auto p-4 font-mono-code text-[12px] leading-5 select-text bg-[#0b0d12]"
          >
            {logs.length === 0 ? (
              <div className="h-full flex items-center justify-center">
                <div className="max-w-lg w-full rounded-xl border border-dashed border-[#282e3f] bg-[#141720]/70 px-6 py-8 text-center space-y-4">
                  <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border border-[#282e3f] bg-[#1b1f2b] text-[#f59e0b]">
                    <Terminal className="h-5 w-5" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-[14px] font-semibold font-sans text-[#eef1f8]">
                      Ready for single-platform power runs
                    </h3>
                    <p className="text-[12px] font-sans text-[#8b95b0] leading-relaxed">
                      Skyscraper separates scraping and gamelist creation into
                      two fast steps so you never re-download metadata twice.
                    </p>
                  </div>

                  {/* 2-step workflow hint */}
                  <div className="grid grid-cols-2 gap-2.5 text-left font-sans">
                    <div
                      className={`rounded-lg border p-3 ${
                        mode === "scrape"
                          ? "border-[#f59e0b]/45 bg-[#f59e0b]/10"
                          : "border-[#282e3f] bg-[#0e1015]/60"
                      }`}
                    >
                      <div className="text-[11px] font-semibold text-[#fbbf24]">
                        1. Gather Metadata
                      </div>
                      <p className="mt-1 text-[11px] text-[#9aa4bd] leading-snug">
                        Fetch titles, descriptions, videos &amp; art into the
                        local cache.
                      </p>
                    </div>
                    <div
                      className={`rounded-lg border p-3 ${
                        mode === "generate"
                          ? "border-[#f59e0b]/45 bg-[#f59e0b]/10"
                          : "border-[#282e3f] bg-[#0e1015]/60"
                      }`}
                    >
                      <div className="text-[11px] font-semibold text-[#38bdf8]">
                        2. Generate Gamelist
                      </div>
                      <p className="mt-1 text-[11px] text-[#9aa4bd] leading-snug">
                        Composite artwork &amp; write the final frontend
                        gamelist from cache.
                      </p>
                    </div>
                  </div>

                  <div className="pt-1 font-sans">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onNavigate("scrape")}
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[#f59e0b]" />
                      <span>Scraping a whole SD card? Go to Scrape</span>
                      <ArrowRight className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="py-10 text-center font-sans text-[12px] text-[#8b95b0] space-y-2">
                <p>
                  No log lines match the current filter
                  {logSearch.trim() ? ` (“${logSearch}”)` : ""}.
                </p>
                {(logFilter !== "all" || logSearch.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      setLogFilter("all");
                      setLogSearch("");
                    }}
                    className="text-[11px] text-[#fbbf24] hover:underline cursor-pointer"
                  >
                    Reset log filters
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-0.5">
                {filteredLogs.map((item, idx) => (
                  <div
                    key={idx}
                    className={`whitespace-pre-wrap break-words ${classifyLogLineColor(
                      item.category
                    )}`}
                  >
                    {item.line === "" ? "\u00a0" : item.line}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
