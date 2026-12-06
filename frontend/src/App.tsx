import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Events } from "@wailsio/runtime";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Layers,
  Library,
  Play,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import {
  RunnerBatch,
  RunnerFinished,
  RunnerLog,
  RunnerProgress,
  RunnerPrompt,
  RunnerPromptCleared,
  RunnerService,
  SystemService,
  errorMessage,
} from "./lib/api";
import type {
  AppContextProps,
  BatchStatus,
  BinaryInfo,
  FrontendInfo,
  JobStatus,
  NavTab,
  Platform,
  Progress,
  Prompt,
  ScraperModule,
  Settings,
  ToastKind,
  ToastMessage,
} from "./lib/types";
import { InteractivePromptModal } from "./components/InteractivePromptModal";
import { ArtworkView } from "./views/ArtworkView";
import { ConfigView } from "./views/ConfigView";
import { LibraryView } from "./views/LibraryView";
import { QuickScrapeView } from "./views/QuickScrapeView";
import { RunnerView } from "./views/RunnerView";
import { SettingsView } from "./views/SettingsView";

const MAX_LOG_LINES = 3000;
const LOG_FLUSH_INTERVAL_MS = 100;
const TOAST_TTL_MS = 4500;
const MAX_TOASTS = 5;

const DEFAULT_SETTINGS: Settings = {
  binaryPath: "",
  configIniPath: "",
  lastPlatform: "",
  lastScraper: "",
  lastFrontend: "",
};

const EMPTY_JOB_STATUS: JobStatus = {
  running: false,
  jobId: "",
  mode: "",
  platform: "",
  scraper: "",
  commandDisplay: "",
  progress: {
    current: 0,
    total: 0,
    found: 0,
    notFound: 0,
    currentGame: "",
    elapsed: "",
    eta: "",
    phase: "",
  },
  activePrompt: null,
  exitCode: null,
  error: "",
  summary: null,
};

const EMPTY_BATCH_STATUS: BatchStatus = {
  running: false,
  batchId: "",
  currentIndex: 0,
  totalItems: 0,
  currentStage: "idle",
  items: [],
  error: "",
};

const PRIMARY_NAV_ITEMS: { id: NavTab; label: string; icon: typeof Play }[] = [
  { id: "scrape", label: "Scrape", icon: Sparkles },
  { id: "library", label: "Library", icon: Library },
  { id: "artwork", label: "Artwork", icon: Layers },
];

const ADVANCED_NAV_ITEMS: { id: NavTab; label: string; icon: typeof Play }[] = [
  { id: "runner", label: "Single-Platform", icon: Play },
  { id: "config", label: "Configuration", icon: SlidersHorizontal },
  { id: "settings", label: "Settings", icon: Settings2 },
];

function unwrapEventData<T>(raw: unknown): T | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === undefined || value === null ? null : (value as T);
}

function appendCappedLogsBatch(prev: string[], batch: string[]): string[] {
  if (batch.length === 0) return prev;
  if (batch.length >= MAX_LOG_LINES) {
    return batch.slice(batch.length - MAX_LOG_LINES);
  }
  const total = prev.length + batch.length;
  if (total <= MAX_LOG_LINES) {
    return [...prev, ...batch];
  }
  return [...prev.slice(total - MAX_LOG_LINES), ...batch];
}

function resolveInitialPlatform(
  lastPlatform: string,
  platformList: Platform[]
): string {
  const ids = new Set(platformList.map((p) => p.id));
  if (lastPlatform && (ids.size === 0 || ids.has(lastPlatform))) {
    return lastPlatform;
  }
  if (ids.has("snes")) {
    return "snes";
  }
  return platformList[0]?.id ?? "";
}

function BrandEmblem() {
  return (
    <svg
      viewBox="0 0 32 32"
      className="h-8 w-8 shrink-0"
      aria-hidden="true"
    >
      <rect
        x="1"
        y="1"
        width="30"
        height="30"
        rx="7"
        fill="#1b1f2b"
        stroke="#282e3f"
        strokeWidth="1.5"
      />
      {/* Stacked retro archivist layers */}
      <path d="M7 20.5L16 25L25 20.5L16 16Z" fill="#475569" />
      <path d="M7 16L16 20.5L25 16L16 11.5Z" fill="#d97706" />
      <path d="M7 11.5L16 16L25 11.5L16 7Z" fill="#fbbf24" />
      <rect x="14.5" y="10" width="3" height="3" rx="0.5" fill="#0e1015" />
    </svg>
  );
}

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("scrape");
  const [visitedTabs, setVisitedTabs] = useState<Set<NavTab>>(
    () => new Set<NavTab>(["scrape"])
  );
  const [binaryInfo, setBinaryInfo] = useState<BinaryInfo | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [scrapers, setScrapers] = useState<ScraperModule[]>([]);
  const [frontends, setFrontends] = useState<FrontendInfo[]>([]);
  const [selectedPlatform, setSelectedPlatform] = useState<string>("");
  const [jobStatus, setJobStatus] = useState<JobStatus>(EMPTY_JOB_STATUS);
  const [batchStatus, setBatchStatus] = useState<BatchStatus>(EMPTY_BATCH_STATUS);
  const [logs, setLogs] = useState<string[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const settingsRef = useRef<Settings>(DEFAULT_SETTINGS);
  const platformSaveTimerRef = useRef<number | null>(null);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const liveRunnerEventRef = useRef(false);
  const liveBatchEventRef = useRef(false);
  const batchRunningRef = useRef(false);
  const pendingLogsRef = useRef<string[]>([]);
  const logFlushTimerRef = useRef<number | null>(null);

  const clearPendingLogs = useCallback(() => {
    if (logFlushTimerRef.current !== null) {
      window.clearTimeout(logFlushTimerRef.current);
      logFlushTimerRef.current = null;
    }
    pendingLogsRef.current = [];
  }, []);

  const flushPendingLogs = useCallback(() => {
    if (logFlushTimerRef.current !== null) {
      window.clearTimeout(logFlushTimerRef.current);
      logFlushTimerRef.current = null;
    }
    if (pendingLogsRef.current.length === 0) return;
    const batch = pendingLogsRef.current;
    pendingLogsRef.current = [];
    setLogs((prev) => appendCappedLogsBatch(prev, batch));
  }, []);

  useEffect(() => {
    setVisitedTabs((prev) => {
      if (prev.has(activeTab)) return prev;
      const next = new Set(prev);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (kind: ToastKind, title: string, detail?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => {
        const next = [...prev, { id, kind, title, detail }];
        if (next.length > MAX_TOASTS) {
          const evicted = next.slice(0, next.length - MAX_TOASTS);
          for (const item of evicted) {
            const oldTimer = toastTimersRef.current.get(item.id);
            if (oldTimer !== undefined) {
              window.clearTimeout(oldTimer);
              toastTimersRef.current.delete(item.id);
            }
          }
          return next.slice(next.length - MAX_TOASTS);
        }
        return next;
      });

      const timer = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, TOAST_TTL_MS);
      toastTimersRef.current.set(id, timer);
    },
    []
  );

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      if (platformSaveTimerRef.current !== null) {
        window.clearTimeout(platformSaveTimerRef.current);
      }
      clearPendingLogs();
      for (const timer of toastTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      toastTimersRef.current.clear();
    };
  }, [clearPendingLogs]);

  // Startup hydration
  useEffect(() => {
    let cancelled = false;

    async function hydrate() {
      const [
        settingsRes,
        binaryRes,
        platformsRes,
        scrapersRes,
        frontendsRes,
        statusRes,
        batchRes,
        logsRes,
      ] = await Promise.allSettled([
        SystemService.GetSettings(),
        SystemService.ProbeBinary(""),
        SystemService.ListPlatforms(),
        SystemService.ListScrapers(),
        SystemService.ListFrontends(),
        RunnerService.Status(),
        RunnerService.BatchStatus(),
        RunnerService.RecentLogs(),
      ]);

      if (cancelled) return;

      const loadedSettings =
        settingsRes.status === "fulfilled" && settingsRes.value
          ? settingsRes.value
          : DEFAULT_SETTINGS;
      settingsRef.current = loadedSettings;
      setSettings(loadedSettings);

      if (binaryRes.status === "fulfilled") {
        setBinaryInfo(binaryRes.value);
      } else {
        notify(
          "error",
          "Failed to probe Skyscraper binary",
          errorMessage(binaryRes.reason)
        );
      }

      const loadedPlatforms =
        platformsRes.status === "fulfilled" && Array.isArray(platformsRes.value)
          ? platformsRes.value
          : [];
      setPlatforms(loadedPlatforms);

      if (scrapersRes.status === "fulfilled" && Array.isArray(scrapersRes.value)) {
        setScrapers(scrapersRes.value);
      }
      if (frontendsRes.status === "fulfilled" && Array.isArray(frontendsRes.value)) {
        setFrontends(frontendsRes.value);
      }

      if (statusRes.status === "fulfilled" && statusRes.value && !liveRunnerEventRef.current) {
        setJobStatus(statusRes.value);
      }

      if (batchRes.status === "fulfilled" && batchRes.value && !liveBatchEventRef.current) {
        setBatchStatus(batchRes.value);
        batchRunningRef.current = batchRes.value.running;
      }

      if (logsRes.status === "fulfilled" && Array.isArray(logsRes.value) && logsRes.value.length > 0) {
        const initialLogs =
          logsRes.value.length > MAX_LOG_LINES
            ? logsRes.value.slice(logsRes.value.length - MAX_LOG_LINES)
            : logsRes.value;
        setLogs((prev) =>
          prev.length === 0 ? initialLogs : appendCappedLogsBatch(initialLogs, prev)
        );
      }

      setSelectedPlatform(
        resolveInitialPlatform(loadedSettings.lastPlatform, loadedPlatforms)
      );
    }

    void hydrate();

    return () => {
      cancelled = true;
    };
  }, [notify]);

  // Real-time Wails v3 event subscriptions
  useEffect(() => {
    const unsubLog = Events.On(RunnerLog, (ev) => {
      const line = unwrapEventData<string>(ev.data);
      if (line === null) return;
      pendingLogsRef.current.push(line);
      if (logFlushTimerRef.current === null) {
        logFlushTimerRef.current = window.setTimeout(flushPendingLogs, LOG_FLUSH_INTERVAL_MS);
      }
    });

    const unsubProgress = Events.On(RunnerProgress, (ev) => {
      const progress = unwrapEventData<Progress>(ev.data);
      if (!progress) return;
      liveRunnerEventRef.current = true;
      setJobStatus((prev) => ({
        ...prev,
        running: true,
        progress,
      }));
    });

    const unsubPrompt = Events.On(RunnerPrompt, (ev) => {
      const prompt = unwrapEventData<Prompt>(ev.data);
      if (!prompt) return;
      liveRunnerEventRef.current = true;
      flushPendingLogs();
      setJobStatus((prev) => ({
        ...prev,
        running: true,
        activePrompt: prompt,
      }));
    });

    const unsubPromptCleared = Events.On(RunnerPromptCleared, () => {
      liveRunnerEventRef.current = true;
      setJobStatus((prev) => ({
        ...prev,
        activePrompt: undefined,
      }));
    });

    const unsubFinished = Events.On(RunnerFinished, (ev) => {
      const finished = unwrapEventData<JobStatus>(ev.data);
      if (!finished) return;
      liveRunnerEventRef.current = true;
      flushPendingLogs();
      setJobStatus(finished);

      if (!batchRunningRef.current) {
        if (finished.exitCode === 0) {
          const target = finished.platform
            ? `${finished.platform}${finished.mode ? ` (${finished.mode})` : ""}`
            : "Skyscraper job";
          notify("success", "Job completed", `${target} finished cleanly.`);
        } else {
          const detail =
            finished.error ||
            (finished.exitCode !== undefined && finished.exitCode !== null
              ? `Exited with code ${finished.exitCode}.`
              : "Skyscraper job ended with an error.");
          notify("error", "Job failed", detail);
        }
      }
    });

    const unsubBatch = Events.On(RunnerBatch, (ev) => {
      const batch = unwrapEventData<BatchStatus>(ev.data);
      if (!batch) return;
      liveBatchEventRef.current = true;
      const wasRunning = batchRunningRef.current;
      batchRunningRef.current = batch.running;
      if (!batch.running) {
        flushPendingLogs();
      }
      setBatchStatus(batch);

      if (wasRunning && !batch.running) {
        const items = batch.items ?? [];
        const doneCount = items.filter((i) => i.state === "done").length;
        const errorCount = items.filter((i) => i.state === "error").length;
        if (batch.currentStage === "done") {
          notify(
            errorCount > 0 ? "info" : "success",
            "Batch completed",
            errorCount > 0
              ? `${doneCount}/${batch.totalItems} platforms completed (${errorCount} failed).`
              : `${doneCount}/${batch.totalItems} platforms finished cleanly.`
          );
        } else if (batch.currentStage === "cancelled") {
          notify("info", "Batch cancelled", "Stopped multi-platform scrape.");
        }
      }
    });

    return () => {
      unsubLog();
      unsubProgress();
      unsubPrompt();
      unsubPromptCleared();
      unsubFinished();
      unsubBatch();
      clearPendingLogs();
    };
  }, [notify, flushPendingLogs, clearPendingLogs]);

  const onRefreshBinary = useCallback(async () => {
    const [info, platformList, latestSettings] = await Promise.all([
      SystemService.ProbeBinary(""),
      SystemService.ListPlatforms(),
      SystemService.GetSettings().catch(() => null),
    ]);
    setBinaryInfo(info);
    if (Array.isArray(platformList)) {
      setPlatforms(platformList);
    }
    if (latestSettings) {
      const merged: Settings = {
        ...settingsRef.current,
        binaryPath: latestSettings.binaryPath,
      };
      settingsRef.current = merged;
      setSettings(merged);
    }
  }, []);

  const onUpdateSettings = useCallback(
    async (next: Settings) => {
      const saved = await SystemService.SaveSettings(next);
      settingsRef.current = saved;
      setSettings(saved);
      await onRefreshBinary();
    },
    [onRefreshBinary]
  );

  const onSelectPlatform = useCallback((platform: string) => {
    setSelectedPlatform(platform);
    const nextSettings: Settings = {
      ...settingsRef.current,
      lastPlatform: platform,
    };
    settingsRef.current = nextSettings;
    setSettings(nextSettings);

    if (platformSaveTimerRef.current !== null) {
      window.clearTimeout(platformSaveTimerRef.current);
    }
    platformSaveTimerRef.current = window.setTimeout(() => {
      platformSaveTimerRef.current = null;
      void SystemService.SaveSettings(settingsRef.current).catch(() => {
        // Fire-and-forget platform persistence
      });
    }, 250);
  }, []);

  const onClearLogs = useCallback(() => {
    clearPendingLogs();
    setLogs([]);
  }, [clearPendingLogs]);

  const handlePromptRespond = useCallback(
    async (response: string) => {
      try {
        await RunnerService.Respond(response);
      } catch (err) {
        notify("error", "Failed to send prompt response", errorMessage(err));
        throw err;
      }
    },
    [notify]
  );

  const handlePromptCancel = useCallback(async () => {
    try {
      await RunnerService.Cancel();
    } catch (err) {
      notify("error", "Failed to stop job", errorMessage(err));
      throw err;
    }
  }, [notify]);

  const appContextProps: AppContextProps = useMemo(
    () => ({
      binaryInfo,
      settings,
      platforms,
      scrapers,
      frontends,
      selectedPlatform,
      onSelectPlatform,
      onNavigate: setActiveTab,
      onRefreshBinary,
      onUpdateSettings,
      notify,
      jobStatus,
      batchStatus,
      logs,
      onClearLogs,
    }),
    [
      binaryInfo,
      settings,
      platforms,
      scrapers,
      frontends,
      selectedPlatform,
      onSelectPlatform,
      onRefreshBinary,
      onUpdateSettings,
      notify,
      jobStatus,
      batchStatus,
      logs,
      onClearLogs,
    ]
  );

  const progressCurrent = jobStatus.progress?.current ?? 0;
  const progressTotal = jobStatus.progress?.total ?? 0;
  const progressPct =
    progressTotal > 0
      ? Math.min(100, Math.round((progressCurrent / progressTotal) * 100))
      : 0;

  const batchTotal = batchStatus.totalItems;
  const batchCompleted = (batchStatus.items ?? []).filter(
    (i) => i.state === "done"
  ).length;
  const batchPct =
    batchTotal > 0 ? Math.min(100, Math.round((batchCompleted / batchTotal) * 100)) : 0;

  const renderNavButton = ({
    id,
    label,
    icon: Icon,
  }: {
    id: NavTab;
    label: string;
    icon: typeof Play;
  }) => {
    const active = activeTab === id;
    const showPromptDot =
      (id === "scrape" && batchStatus.running && Boolean(jobStatus.activePrompt)) ||
      (id === "runner" && !batchStatus.running && Boolean(jobStatus.activePrompt));
    const showRunningDot =
      (id === "scrape" && batchStatus.running && !jobStatus.activePrompt) ||
      (id === "runner" &&
        !batchStatus.running &&
        jobStatus.running &&
        !jobStatus.activePrompt);

    return (
      <button
        key={id}
        type="button"
        onClick={() => setActiveTab(id)}
        className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] font-medium transition-colors cursor-pointer ${
          active
            ? "bg-[#f59e0b]/12 text-[#fbbf24] border border-[#f59e0b]/30"
            : "text-[#98a2b8] hover:text-[#eef1f8] hover:bg-[#1b1f2b] border border-transparent"
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Icon className="h-4 w-4 shrink-0" />
          <span className="truncate">{label}</span>
        </span>
        {showPromptDot ? (
          <span
            className="h-2 w-2 shrink-0 rounded-full bg-[#f59e0b] animate-pulse"
            title="Waiting for interactive input"
          />
        ) : showRunningDot ? (
          <span
            className="h-2 w-2 shrink-0 rounded-full bg-[#38bdf8] animate-pulse"
            title="Job running"
          />
        ) : null}
      </button>
    );
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[#0e1015] text-[#eef1f8] select-none">
      {/* Left Sidebar */}
      <aside className="w-56 shrink-0 bg-[#141720] border-r border-[#282e3f] flex flex-col">
        {/* Brand Header */}
        <div className="px-4 py-4 border-b border-[#282e3f] flex items-center gap-3">
          <BrandEmblem />
          <div className="min-w-0">
            <div className="text-[14px] font-bold tracking-tight text-[#eef1f8] leading-tight">
              Merdeka
            </div>
            <div className="text-[11px] text-[#98a2b8] leading-tight mt-0.5">
              Skyscraper Studio
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 p-2 space-y-4 overflow-y-auto" aria-label="Main navigation">
          <div className="space-y-0.5">
            {PRIMARY_NAV_ITEMS.map(renderNavButton)}
          </div>

          <div className="space-y-1">
            <div className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-[#64708a]">
              Advanced
            </div>
            <div className="space-y-0.5">
              {ADVANCED_NAV_ITEMS.map(renderNavButton)}
            </div>
          </div>
        </nav>

        {/* Sidebar Footer */}
        <div className="p-3 border-t border-[#282e3f] space-y-2">
          {batchStatus.running && activeTab !== "scrape" && (
            <button
              type="button"
              onClick={() => setActiveTab("scrape")}
              className={`w-full rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                jobStatus.activePrompt
                  ? "border-[#f59e0b]/40 bg-[#f59e0b]/10 hover:bg-[#f59e0b]/15"
                  : "border-[#38bdf8]/35 bg-[#38bdf8]/10 hover:bg-[#38bdf8]/15"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full animate-pulse ${
                      jobStatus.activePrompt ? "bg-[#f59e0b]" : "bg-[#38bdf8]"
                    }`}
                  />
                  <span className="truncate text-[11px] font-semibold text-[#eef1f8]">
                    Batch Scrape
                  </span>
                </span>
                <span className="font-mono-code shrink-0 text-[10px] text-[#b4bdd4]">
                  {batchTotal > 0
                    ? `${Math.min(batchStatus.currentIndex + 1, batchTotal)}/${batchTotal}`
                    : batchStatus.currentStage}
                </span>
              </div>
              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#0e1015]">
                <div
                  className={`h-full transition-all duration-200 ${
                    jobStatus.activePrompt ? "bg-[#f59e0b]" : "bg-[#38bdf8]"
                  }`}
                  style={{
                    width: `${batchTotal > 0 ? Math.max(10, batchPct) : 35}%`,
                  }}
                />
              </div>
            </button>
          )}

          {!batchStatus.running && jobStatus.running && activeTab !== "runner" && (
            <button
              type="button"
              onClick={() => setActiveTab("runner")}
              className={`w-full rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                jobStatus.activePrompt
                  ? "border-[#f59e0b]/40 bg-[#f59e0b]/10 hover:bg-[#f59e0b]/15"
                  : "border-[#38bdf8]/35 bg-[#38bdf8]/10 hover:bg-[#38bdf8]/15"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full animate-pulse ${
                      jobStatus.activePrompt ? "bg-[#f59e0b]" : "bg-[#38bdf8]"
                    }`}
                  />
                  <span className="truncate text-[11px] font-semibold text-[#eef1f8]">
                    {jobStatus.platform || selectedPlatform || "Skyscraper"}
                  </span>
                </span>
                <span className="font-mono-code shrink-0 text-[10px] text-[#b4bdd4]">
                  {progressTotal > 0
                    ? `${progressCurrent}/${progressTotal}`
                    : jobStatus.progress?.phase || "running"}
                </span>
              </div>
              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#0e1015]">
                <div
                  className={`h-full transition-all duration-200 ${
                    jobStatus.activePrompt ? "bg-[#f59e0b]" : "bg-[#38bdf8]"
                  }`}
                  style={{
                    width: `${progressTotal > 0 ? progressPct : 35}%`,
                  }}
                />
              </div>
            </button>
          )}

          {binaryInfo?.found ? (
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              className="w-full flex flex-col gap-1.5 rounded-lg border border-[#282e3f] bg-[#0e1015]/80 px-2.5 py-2 text-left hover:border-[#34d399]/40 hover:bg-[#1b1f2b] transition-colors cursor-pointer"
              title={binaryInfo.path}
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="h-2 w-2 shrink-0 rounded-full bg-[#10b981]" />
                <span className="truncate text-[11px] font-medium text-[#eef1f8]">
                  Skyscraper {binaryInfo.version || "Ready"}
                </span>
              </span>
              <span className="flex items-center gap-1.5 pl-3.5">
                {binaryInfo.source === "bundled" && (
                  <span className="rounded border border-[#10b981]/35 bg-[#10b981]/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#34d399]">
                    Bundled
                  </span>
                )}
                {binaryInfo.source === "custom" && (
                  <span className="rounded border border-[#f59e0b]/35 bg-[#f59e0b]/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#fbbf24]">
                    Custom
                  </span>
                )}
                {binaryInfo.source === "system" && (
                  <span className="rounded border border-[#38bdf8]/35 bg-[#38bdf8]/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#7dd3fc]">
                    System
                  </span>
                )}
                <span className="rounded border border-[#282e3f] bg-[#141720] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#98a2b8]">
                  {binaryInfo.folders?.isXdg ? "XDG" : "Legacy"}
                </span>
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              className="w-full flex items-center gap-2 rounded-lg border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-2.5 py-2 text-left text-[11px] font-medium text-[#fbbf24] hover:bg-[#f59e0b]/15 transition-colors cursor-pointer"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Skyscraper not found — Configure</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 h-full overflow-hidden flex flex-col">
        {visitedTabs.has("scrape") && (
          <div
            className={
              activeTab === "scrape" ? "flex-1 min-h-0 overflow-hidden" : "hidden"
            }
          >
            <QuickScrapeView {...appContextProps} />
          </div>
        )}

        {visitedTabs.has("runner") && (
          <div
            className={
              activeTab === "runner" ? "flex-1 min-h-0 overflow-hidden" : "hidden"
            }
          >
            <RunnerView {...appContextProps} />
          </div>
        )}

        {visitedTabs.has("library") && (
          <div
            className={
              activeTab === "library" ? "flex-1 min-h-0 overflow-hidden" : "hidden"
            }
          >
            <LibraryView {...appContextProps} />
          </div>
        )}

        {visitedTabs.has("artwork") && (
          <div
            className={
              activeTab === "artwork" ? "flex-1 min-h-0 overflow-hidden" : "hidden"
            }
          >
            <ArtworkView {...appContextProps} />
          </div>
        )}

        {visitedTabs.has("config") && (
          <div
            className={
              activeTab === "config" ? "flex-1 min-h-0 overflow-hidden" : "hidden"
            }
          >
            <ConfigView {...appContextProps} />
          </div>
        )}

        {visitedTabs.has("settings") && (
          <div
            className={
              activeTab === "settings" ? "flex-1 min-h-0 overflow-y-auto" : "hidden"
            }
          >
            <SettingsView {...appContextProps} />
          </div>
        )}
      </main>

      {/* Global Interactive Prompt Modal */}
      {jobStatus.activePrompt && (
        <InteractivePromptModal
          prompt={jobStatus.activePrompt}
          onRespond={handlePromptRespond}
          onCancelJob={handlePromptCancel}
        />
      )}

      {/* Toast Stack */}
      <div
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 pointer-events-none"
        aria-live="polite"
      >
        {toasts.map((toast) => {
          const styles =
            toast.kind === "success"
              ? {
                  border: "border-[#10b981]/45 bg-[#141720]/95",
                  icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34d399]" />,
                }
              : toast.kind === "error"
              ? {
                  border: "border-[#f43f5e]/45 bg-[#141720]/95",
                  icon: <XCircle className="h-4 w-4 shrink-0 text-[#fb7185]" />,
                }
              : {
                  border: "border-[#38bdf8]/45 bg-[#141720]/95",
                  icon: <Info className="h-4 w-4 shrink-0 text-[#38bdf8]" />,
                };

          return (
            <div
              key={toast.id}
              className={`pointer-events-auto flex items-start gap-2.5 rounded-lg border p-3 shadow-xl backdrop-blur-sm ${styles.border}`}
            >
              <div className="mt-0.5">{styles.icon}</div>
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-semibold text-[#eef1f8] break-words">
                  {toast.title}
                </div>
                {toast.detail && (
                  <div className="mt-0.5 text-[11px] text-[#98a2b8] break-words">
                    {toast.detail}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="shrink-0 rounded p-0.5 text-[#7c859e] hover:text-[#eef1f8] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default App;
