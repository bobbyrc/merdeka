import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  KeyRound,
  Loader2,
  PackageCheck,
  Pencil,
  Radar,
  RefreshCw,
  RotateCcw,
  Save,
  SearchCheck,
  SlidersHorizontal,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { ConfigService, errorMessage, SystemService } from "../lib/api";
import type {
  AppContextProps,
  BinaryInfo,
  ScraperAuthStatus,
  ScreenScraperCheckResult,
  Settings,
} from "../lib/types";
import { Badge, Button, PathPicker } from "../components/ui";

interface FolderCardItem {
  key: string;
  title: string;
  description: string;
  path: string;
}

interface BuildMetaPill {
  label: string;
  value: string;
}

function parseBuildInfoPills(buildInfo?: string): BuildMetaPill[] {
  if (!buildInfo || !buildInfo.trim()) return [];
  const pills: BuildMetaPill[] = [];
  const seen = new Set<string>();

  for (const rawLine of buildInfo.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (!seen.has("Qt")) {
      const qtColon = line.match(/^qt(?:\s+version)?\s*:\s*(.+)$/i);
      const qtSpace = line.match(/\bqt\s+([0-9]+(?:\.[0-9]+)+(?:[A-Za-z0-9._+-]*)?)/i);
      if (qtColon && qtColon[1].trim()) {
        seen.add("Qt");
        pills.push({ label: "Qt", value: qtColon[1].trim() });
        continue;
      }
      if (qtSpace && qtSpace[1].trim()) {
        seen.add("Qt");
        pills.push({ label: "Qt", value: qtSpace[1].trim() });
      }
    }

    if (!seen.has("Architecture")) {
      const archMatch = line.match(/^(?:architecture|arch)\s*:\s*(.+)$/i);
      if (archMatch && archMatch[1].trim()) {
        seen.add("Architecture");
        pills.push({ label: "Architecture", value: archMatch[1].trim() });
      }
    }
  }

  return pills;
}

function renderScreenScraperBanner(result: ScreenScraperCheckResult) {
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
      className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-[12px] leading-snug ${tone.box}`}
    >
      <div className="flex items-start gap-2">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{result.message}</span>
      </div>
      {result.valid && typeof result.allowedThreads === "number" && result.allowedThreads > 0 && (
        <Badge variant="emerald" className="shrink-0">
          {result.allowedThreads} {result.allowedThreads === 1 ? "thread" : "threads"}
        </Badge>
      )}
    </div>
  );
}

export function SettingsView(props: AppContextProps) {
  const {
    binaryInfo,
    settings,
    onRefreshBinary,
    onUpdateSettings,
    notify,
  } = props;

  const [binaryPath, setBinaryPath] = useState(settings.binaryPath ?? "");
  const [configIniPath, setConfigIniPath] = useState(
    settings.configIniPath ?? ""
  );
  const [probeResult, setProbeResult] = useState<BinaryInfo | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [probing, setProbing] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [usingBundled, setUsingBundled] = useState(false);

  // ScreenScraper account state
  const [authStatus, setAuthStatus] = useState<ScraperAuthStatus | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [ssFormOpen, setSsFormOpen] = useState(false);
  const [ssUsername, setSsUsername] = useState("");
  const [ssPassword, setSsPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [ssSaving, setSsSaving] = useState(false);
  const [ssChecking, setSsChecking] = useState(false);
  const [ssCheckResult, setSsCheckResult] =
    useState<ScreenScraperCheckResult | null>(null);
  const ssCheckSeqRef = useRef(0);

  // Collapsible sections
  const [overridesOpen, setOverridesOpen] = useState(() =>
    Boolean(
      settings.binaryPath?.trim() ||
        settings.configIniPath?.trim() ||
        (binaryInfo && !binaryInfo.found)
    )
  );
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [diagTab, setDiagTab] = useState<"build" | "config">("build");

  // Copy feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setBinaryPath(settings.binaryPath ?? "");
    setConfigIniPath(settings.configIniPath ?? "");
  }, [settings.binaryPath, settings.configIniPath]);

  useEffect(() => {
    setProbeResult(null);
  }, [binaryInfo]);

  const activeInfo = probeResult ?? binaryInfo;

  useEffect(() => {
    if (
      settings.binaryPath?.trim() ||
      settings.configIniPath?.trim() ||
      (activeInfo && !activeInfo.found)
    ) {
      setOverridesOpen(true);
    }
  }, [settings.binaryPath, settings.configIniPath, activeInfo]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    setAuthLoading(true);
    try {
      const status = await ConfigService.GetScraperAuthStatus("screenscraper");
      setAuthStatus(status);
    } catch {
      setAuthStatus(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

  const isDirty =
    binaryPath.trim() !== (settings.binaryPath ?? "").trim() ||
    configIniPath.trim() !== (settings.configIniPath ?? "").trim();

  const hasSavedOverrides = Boolean(
    settings.binaryPath?.trim() || settings.configIniPath?.trim()
  );

  const triggerCopyFeedback = (key: string) => {
    setCopiedKey(key);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey(null);
      copyTimerRef.current = null;
    }, 1800);
  };

  const handleCopyText = async (
    key: string,
    text: string,
    errorTitle = "Could not copy to clipboard"
  ) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      triggerCopyFeedback(key);
    } catch {
      notify("error", errorTitle);
    }
  };

  const handleRecheck = async () => {
    setRechecking(true);
    try {
      const info = await SystemService.ProbeBinary(binaryPath.trim());
      setProbeResult(info);
      if (!isDirty) {
        await onRefreshBinary();
      }
      if (info.found) {
        notify(
          "success",
          "Skyscraper engine ready",
          info.version ? `Skyscraper ${info.version}` : info.path
        );
      } else {
        notify(
          "error",
          "Skyscraper not found",
          info.error || "No executable found."
        );
      }
    } catch (err) {
      notify("error", "Engine check failed", errorMessage(err));
    } finally {
      setRechecking(false);
    }
  };

  const handleAutoDetect = async () => {
    setDetecting(true);
    try {
      const info = await SystemService.AutoDetectBinary();
      setProbeResult(info);
      if (info.found && info.path) {
        setBinaryPath(info.path);
        notify("success", "Skyscraper detected", info.path);
      } else {
        notify(
          "error",
          "Skyscraper binary not found",
          info.error || "No executable found on PATH or standard install locations."
        );
      }
    } catch (err) {
      notify("error", "Auto-detect failed", errorMessage(err));
    } finally {
      setDetecting(false);
    }
  };

  const handleProbe = async () => {
    setProbing(true);
    try {
      const info = await SystemService.ProbeBinary(binaryPath.trim());
      setProbeResult(info);
      if (info.found) {
        notify(
          "success",
          "Binary probe succeeded",
          info.version ? `Skyscraper ${info.version}` : info.path
        );
      } else {
        notify(
          "error",
          "Binary probe failed",
          info.error || "Executable could not be probed."
        );
      }
    } catch (err) {
      notify("error", "Probe failed", errorMessage(err));
    } finally {
      setProbing(false);
    }
  };

  const handleSaveOverrides = async () => {
    setSaving(true);
    try {
      const next: Settings = {
        ...settings,
        binaryPath: binaryPath.trim(),
        configIniPath: configIniPath.trim(),
      };
      await onUpdateSettings(next);
      await onRefreshBinary();
      await refreshAuthStatus();
      setProbeResult(null);
      notify("success", "Overrides saved");
    } catch (err) {
      notify("error", "Failed to save overrides", errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleResetOverrides = async () => {
    setBinaryPath("");
    setConfigIniPath("");
    if (!hasSavedOverrides) {
      setProbeResult(null);
      return;
    }
    setSaving(true);
    try {
      const next: Settings = {
        ...settings,
        binaryPath: "",
        configIniPath: "",
      };
      await onUpdateSettings(next);
      await onRefreshBinary();
      await refreshAuthStatus();
      setProbeResult(null);
      notify("info", "Overrides cleared", "Reverted to automatic defaults.");
    } catch (err) {
      notify("error", "Failed to reset overrides", errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleUseBundled = async () => {
    setUsingBundled(true);
    try {
      const info = await SystemService.UseBundledBinary();
      setBinaryPath("");
      await onRefreshBinary();
      setProbeResult(null);
      notify(
        "success",
        "Using bundled Skyscraper",
        info.version ? `Skyscraper ${info.version}` : info.path
      );
    } catch (err) {
      notify("error", "Failed to switch to bundled binary", errorMessage(err));
    } finally {
      setUsingBundled(false);
    }
  };

  const handleRevealFolder = async (folderPath: string) => {
    if (!folderPath.trim()) return;
    try {
      await SystemService.RevealInFileManager(folderPath);
    } catch (err) {
      notify("error", "Could not open folder", errorMessage(err));
    }
  };

  const handleVerifyScreenScraper = async (useSavedOnly: boolean) => {
    const trimmedUser = ssUsername.trim();
    const hasTypedCreds =
      !useSavedOnly && trimmedUser !== "" && ssPassword.trim() !== "";
    if (!hasTypedCreds && !authStatus?.configured) {
      return;
    }

    const credsOverride = hasTypedCreds ? `${trimmedUser}:${ssPassword}` : "";
    const reqSeq = ++ssCheckSeqRef.current;
    setSsChecking(true);
    setSsCheckResult(null);

    try {
      const result = await ConfigService.VerifyScreenScraperLogin(credsOverride);
      if (reqSeq !== ssCheckSeqRef.current) return;
      setSsCheckResult(result);
    } catch (err) {
      if (reqSeq !== ssCheckSeqRef.current) return;
      setSsCheckResult({
        valid: false,
        status: "error",
        message: errorMessage(err),
      });
    } finally {
      if (reqSeq === ssCheckSeqRef.current) {
        setSsChecking(false);
      }
    }
  };

  const handleSaveScreenScraper = async () => {
    const username = ssUsername.trim();
    if (!username || !ssPassword) {
      notify(
        "error",
        "Username and password required",
        "Enter both your ScreenScraper username and password."
      );
      return;
    }
    setSsSaving(true);
    try {
      await ConfigService.SaveScraperCreds(
        "screenscraper",
        `${username}:${ssPassword}`
      );
      await refreshAuthStatus();
      setSsFormOpen(false);
      setSsPassword("");
      setShowPassword(false);
      notify(
        "success",
        "ScreenScraper account saved",
        `Saved credentials for ${username} to config.ini.`
      );
    } catch (err) {
      notify("error", "Failed to save ScreenScraper account", errorMessage(err));
    } finally {
      setSsSaving(false);
    }
  };

  const handleClearScreenScraper = async () => {
    setSsSaving(true);
    ssCheckSeqRef.current += 1;
    setSsChecking(false);
    setSsCheckResult(null);
    try {
      await ConfigService.SaveScraperCreds("screenscraper", "");
      await refreshAuthStatus();
      setSsFormOpen(false);
      setSsUsername("");
      setSsPassword("");
      setShowPassword(false);
      notify(
        "info",
        "ScreenScraper account cleared",
        "Removed ScreenScraper login from config.ini."
      );
    } catch (err) {
      notify("error", "Failed to clear credentials", errorMessage(err));
    } finally {
      setSsSaving(false);
    }
  };

  const handleToggleSsForm = () => {
    setSsFormOpen((prev) => {
      const next = !prev;
      if (next && authStatus?.username && !ssUsername) {
        setSsUsername(authStatus.username);
      }
      if (!next) {
        setSsPassword("");
        setShowPassword(false);
      }
      return next;
    });
  };

  const buildMetaPills = useMemo(
    () => parseBuildInfoPills(activeInfo?.buildInfo),
    [activeInfo?.buildInfo]
  );

  const folderCards: FolderCardItem[] = useMemo(() => {
    const folders = activeInfo?.folders;
    return [
      {
        key: "config",
        title: "Config",
        description: "config.ini, artwork.xml, and custom platform overrides",
        path: folders?.config ?? "",
      },
      {
        key: "cache",
        title: "Cache",
        description: "Downloaded game metadata, box art, screenshots & videos",
        path: folders?.cache ?? "",
      },
      {
        key: "resource",
        title: "Resources",
        description:
          "Custom frames, masks, and scanline overlays for Artwork Studio",
        path: folders?.resource ?? "",
      },
      {
        key: "import",
        title: "Import",
        description: "Manual custom metadata & artwork import files",
        path: folders?.import ?? "",
      },
      {
        key: "report",
        title: "Reports",
        description: "Missing-media reports generated by cache tools",
        path: folders?.report ?? "",
      },
      {
        key: "log",
        title: "Logs",
        description: "Skipped-game lists and Skyscraper run logs",
        path: folders?.log ?? "",
      },
    ];
  }, [activeInfo?.folders]);

  const showUseBundled = Boolean(
    binaryInfo?.bundledPath &&
      (binaryPath.trim() !== "" || activeInfo?.source === "custom")
  );

  const diagText =
    diagTab === "build"
      ? activeInfo?.buildInfo?.trim() || "No --buildinfo output captured."
      : activeInfo?.configInfo?.trim() || "No --configinfo output captured.";
  const diagHasContent =
    diagTab === "build"
      ? Boolean(activeInfo?.buildInfo?.trim())
      : Boolean(activeInfo?.configInfo?.trim());

  const heroTitle = activeInfo?.found
    ? `Skyscraper ${activeInfo.version || ""}`.trim()
    : "Skyscraper Not Found";

  return (
    <div className="h-full overflow-y-auto bg-[#0e1015]">
      <div className="mx-auto max-w-4xl space-y-5 p-6">
        {/* 1. Page Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-[#eef1f8]">
              Settings
            </h1>
            <p className="text-[13px] text-[#98a2b8]">
              Skyscraper engine, ScreenScraper account, and local folders.
            </p>
          </div>
          {isDirty && (
            <div className="flex items-center gap-2">
              <Badge variant="amber">Unsaved overrides</Badge>
              <Button
                variant="primary"
                disabled={saving}
                onClick={() => void handleSaveOverrides()}
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? "Saving…" : "Save Overrides"}</span>
              </Button>
            </div>
          )}
        </div>

        {/* 2. Hero Engine Status Card */}
        <section
          className={`rounded-xl border bg-[#141720] p-5 space-y-4 ${
            activeInfo?.found ? "border-[#282e3f]" : "border-[#f59e0b]/40"
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5 min-w-0 flex-1">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                  activeInfo?.found
                    ? "border-[#10b981]/35 bg-[#10b981]/10 text-[#34d399]"
                    : "border-[#f59e0b]/40 bg-[#f59e0b]/10 text-[#fbbf24]"
                }`}
              >
                {activeInfo?.found ? (
                  <PackageCheck className="h-5 w-5" />
                ) : (
                  <AlertTriangle className="h-5 w-5" />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[15px] font-semibold text-[#eef1f8]">
                    {heroTitle}
                  </h2>
                  {activeInfo?.source === "bundled" && (
                    <Badge variant="emerald">Bundled</Badge>
                  )}
                  {activeInfo?.source === "custom" && (
                    <Badge variant="amber">Custom Override</Badge>
                  )}
                  {activeInfo?.source === "system" && (
                    <Badge variant="sky">System PATH</Badge>
                  )}
                </div>

                {activeInfo?.source === "bundled" ? (
                  <p className="text-[13px] text-[#98a2b8]">
                    Using Merdeka&apos;s built-in Skyscraper engine—no manual
                    setup needed.
                  </p>
                ) : activeInfo?.found ? (
                  <p className="font-mono-code text-[12px] text-[#8b95b0] break-all">
                    {activeInfo.path}
                  </p>
                ) : (
                  <p className="text-[13px] text-[#98a2b8]">
                    No Skyscraper executable could be resolved.
                  </p>
                )}

                {activeInfo?.found && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {buildMetaPills.map((pill) => (
                      <Badge key={pill.label} variant="default">
                        <span className="text-[#8b95b0]">{pill.label}:</span>
                        <span className="text-[#eef1f8]">{pill.value}</span>
                      </Badge>
                    ))}
                    <Badge
                      variant={activeInfo.folders.isXdg ? "sky" : "amber"}
                    >
                      {activeInfo.folders.isXdg
                        ? "XDG Standard"
                        : "Legacy ~/.skyscraper"}
                    </Badge>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {showUseBundled && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={rechecking || detecting || probing || saving || usingBundled}
                  onClick={() => void handleUseBundled()}
                >
                  <PackageCheck className="h-3.5 w-3.5 text-[#10b981]" />
                  <span>{usingBundled ? "Switching…" : "Use Bundled"}</span>
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                disabled={rechecking || usingBundled}
                onClick={() => void handleRecheck()}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-[#98a2b8] ${
                    rechecking ? "animate-spin" : ""
                  }`}
                />
                <span>{rechecking ? "Checking…" : "Re-check"}</span>
              </Button>
            </div>
          </div>

          {activeInfo?.error && (
            <div className="rounded-lg border border-[#f43f5e]/35 bg-[#f43f5e]/10 px-3.5 py-2 text-[12px] text-[#fda4af]">
              {activeInfo.error}
            </div>
          )}

          {!activeInfo?.found && (
            <div className="rounded-lg border border-[#f59e0b]/30 bg-[#f59e0b]/10 px-4 py-3 text-[12px] leading-relaxed text-[#d6dce9]">
              Merdeka uses Gemba&apos;s maintained fork of Skyscraper to scrape
              metadata, manage caches, and composite artwork. Build the bundled
              sidecar with{" "}
              <span className="font-mono-code text-[#fbbf24]">
                mise run sidecar
              </span>{" "}
              (or{" "}
              <span className="font-mono-code text-[#fbbf24]">
                ./scripts/build-skyscraper.sh
              </span>
              ), or install Skyscraper from{" "}
              <span className="font-mono-code text-[#fbbf24]">
                github.com/Gemba/Skyscraper
              </span>{" "}
              onto your <span className="font-mono-code">PATH</span> and click{" "}
              <strong className="text-[#eef1f8]">Re-check</strong>.
            </div>
          )}
        </section>

        {/* 3. ScreenScraper Account Card */}
        <section className="rounded-xl border border-[#282e3f] bg-[#141720] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[14px] font-semibold text-[#eef1f8]">
                  ScreenScraper Account
                </h2>
                {authLoading ? (
                  <Badge variant="default">Checking…</Badge>
                ) : authStatus?.configured ? (
                  <Badge variant="emerald">
                    Connected
                    {authStatus.username ? `: ${authStatus.username}` : ""}
                  </Badge>
                ) : (
                  <Badge variant="default">Anonymous (1 thread)</Badge>
                )}
              </div>
              <p className="text-[12px] text-[#8b95b0]">
                A free ScreenScraper account unlocks faster multi-threaded
                scraping and higher daily quotas.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {authStatus?.configured ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={ssChecking || ssSaving}
                    onClick={() => void handleVerifyScreenScraper(true)}
                  >
                    {ssChecking ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f59e0b]" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5 text-[#34d399]" />
                    )}
                    <span>{ssChecking ? "Testing…" : "Test Login"}</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={ssSaving}
                    onClick={handleToggleSsForm}
                  >
                    {ssFormOpen ? (
                      <>
                        <X className="h-3.5 w-3.5 text-[#8b95b0]" />
                        <span>Close</span>
                      </>
                    ) : (
                      <>
                        <Pencil className="h-3.5 w-3.5 text-[#f59e0b]" />
                        <span>Edit</span>
                      </>
                    )}
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={ssSaving || ssChecking}
                    onClick={() => void handleClearScreenScraper()}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Clear</span>
                  </Button>
                </>
              ) : (
                <Button
                  variant={ssFormOpen ? "ghost" : "secondary"}
                  size="sm"
                  disabled={authLoading || ssSaving}
                  onClick={handleToggleSsForm}
                >
                  {ssFormOpen ? (
                    <>
                      <X className="h-3.5 w-3.5" />
                      <span>Cancel</span>
                    </>
                  ) : (
                    <>
                      <KeyRound className="h-3.5 w-3.5 text-[#f59e0b]" />
                      <span>Add Account</span>
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>

          {ssFormOpen && (
            <div className="rounded-lg border border-[#282e3f] bg-[#1b1f2b]/50 p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-[#b4bdd4]">
                    Username
                  </span>
                  <input
                    type="text"
                    value={ssUsername}
                    onChange={(e) => {
                      setSsUsername(e.target.value);
                      ssCheckSeqRef.current += 1;
                      setSsChecking(false);
                      setSsCheckResult(null);
                    }}
                    placeholder={authStatus?.username || "ScreenScraper username"}
                    spellCheck={false}
                    className="h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-[#b4bdd4]">
                    Password
                  </span>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      value={ssPassword}
                      onChange={(e) => {
                        setSsPassword(e.target.value);
                        ssCheckSeqRef.current += 1;
                        setSsChecking(false);
                        setSsCheckResult(null);
                      }}
                      placeholder="••••••••"
                      className="h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] pl-2.5 pr-8 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8b95b0] hover:text-[#eef1f8] cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={
                    ssChecking ||
                    ssSaving ||
                    (!(ssUsername.trim() && ssPassword.trim()) &&
                      !authStatus?.configured)
                  }
                  onClick={() => void handleVerifyScreenScraper(false)}
                >
                  {ssChecking ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f59e0b]" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5 text-[#34d399]" />
                  )}
                  <span>{ssChecking ? "Testing…" : "Test Login"}</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={ssSaving || ssChecking || !ssUsername.trim() || !ssPassword}
                  onClick={() => void handleSaveScreenScraper()}
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{ssSaving ? "Saving…" : "Save Account"}</span>
                </Button>
              </div>
            </div>
          )}

          {ssCheckResult && renderScreenScraperBanner(ssCheckResult)}
        </section>

        {/* 4. Working Folders 2-Column Card Grid */}
        <section className="rounded-xl border border-[#282e3f] bg-[#141720] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h2 className="text-[14px] font-semibold text-[#eef1f8]">
                Skyscraper Folders
              </h2>
              <p className="text-[12px] text-[#8b95b0]">
                {activeInfo
                  ? activeInfo.folders.isXdg
                    ? "Resolved using XDG Base Directory paths (~/.config, ~/.cache, ~/.local/share)."
                    : "Resolved using Skyscraper's legacy ~/.skyscraper directory layout."
                  : "Probe or configure a Skyscraper binary to resolve working directories."}
              </p>
            </div>
            {activeInfo && (
              <Badge variant={activeInfo.folders.isXdg ? "sky" : "amber"}>
                {activeInfo.folders.isXdg
                  ? "XDG Standard"
                  : "Legacy (~/.skyscraper)"}
              </Badge>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {folderCards.map((folder) => {
              const copyId = `folder-${folder.key}`;
              const isCopied = copiedKey === copyId;
              return (
                <div
                  key={folder.key}
                  className="flex flex-col justify-between gap-2.5 rounded-lg border border-[#282e3f] bg-[#1b1f2b]/50 p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-[13px] font-semibold text-[#eef1f8]">
                        {folder.title}
                      </h3>
                      <p className="text-[11px] text-[#8b95b0] leading-snug">
                        {folder.description}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!folder.path}
                        onClick={() => void handleCopyText(copyId, folder.path)}
                        title="Copy folder path"
                        className="px-2"
                      >
                        {isCopied ? (
                          <Check className="h-3.5 w-3.5 text-[#34d399]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5 text-[#98a2b8]" />
                        )}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!folder.path}
                        onClick={() => void handleRevealFolder(folder.path)}
                        title="Open in Finder / File Manager"
                      >
                        <FolderOpen className="h-3.5 w-3.5 text-[#f59e0b]" />
                        <span>Open</span>
                      </Button>
                    </div>
                  </div>

                  <div
                    className="font-mono-code rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 py-1.5 text-[11px] text-[#b4bdd4] break-all"
                    title={folder.path || undefined}
                  >
                    {folder.path || (
                      <span className="text-[#5c657e]">Not resolved</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 5. Collapsible Custom Binary & Config Overrides Card */}
        <section className="rounded-xl border border-[#282e3f] bg-[#141720] overflow-hidden">
          <button
            type="button"
            onClick={() => setOverridesOpen((v) => !v)}
            className="flex w-full items-center justify-between px-5 py-3.5 text-left hover:bg-[#1b1f2b]/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              {overridesOpen ? (
                <ChevronDown className="h-4 w-4 text-[#8b95b0]" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#8b95b0]" />
              )}
              <SlidersHorizontal className="h-4 w-4 text-[#f59e0b]" />
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-semibold text-[#eef1f8]">
                    Custom Binary &amp; Config Overrides
                  </span>
                  {(hasSavedOverrides || isDirty) && (
                    <Badge variant="amber">
                      {isDirty ? "Modified" : "Active"}
                    </Badge>
                  )}
                </div>
              </div>
            </div>
            <span className="text-[12px] text-[#8b95b0]">
              {overridesOpen ? "Hide" : "Configure"}
            </span>
          </button>

          {overridesOpen && (
            <div className="border-t border-[#282e3f] p-5 space-y-5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="block text-[13px] font-semibold text-[#eef1f8]">
                      Custom Skyscraper Binary
                    </label>
                    <p className="text-[12px] text-[#8b95b0]">
                      Optional path to a custom Gemba/Skyscraper executable.
                      Leave blank to use the bundled engine.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={detecting || probing || usingBundled}
                      onClick={() => void handleAutoDetect()}
                    >
                      <Radar className="h-3.5 w-3.5 text-[#f59e0b]" />
                      <span>{detecting ? "Detecting…" : "Auto-Detect"}</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={probing || detecting || usingBundled}
                      onClick={() => void handleProbe()}
                    >
                      <SearchCheck className="h-3.5 w-3.5 text-[#38bdf8]" />
                      <span>{probing ? "Probing…" : "Test / Probe"}</span>
                    </Button>
                  </div>
                </div>
                <PathPicker
                  mode="file"
                  title="Select Skyscraper Binary"
                  placeholder="Using bundled Skyscraper (leave blank for automatic)"
                  value={binaryPath}
                  onChange={setBinaryPath}
                />
              </div>

              <div className="border-t border-[#282e3f] pt-4 space-y-2">
                <div>
                  <label className="block text-[13px] font-semibold text-[#eef1f8]">
                    Custom config.ini Override
                  </label>
                  <p className="text-[12px] text-[#8b95b0]">
                    Optional override. When empty, Merdeka uses{" "}
                    <span className="font-mono-code text-[#b4bdd4]">
                      config.ini
                    </span>{" "}
                    from Skyscraper&apos;s Config directory.
                  </p>
                </div>
                <PathPicker
                  mode="file"
                  title="Select config.ini"
                  placeholder="Auto-resolved from Skyscraper config directory"
                  value={configIniPath}
                  onChange={setConfigIniPath}
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#282e3f] pt-4">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={
                    saving ||
                    (!hasSavedOverrides &&
                      binaryPath.trim() === "" &&
                      configIniPath.trim() === "")
                  }
                  onClick={() => void handleResetOverrides()}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset Overrides</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={saving || !isDirty}
                  onClick={() => void handleSaveOverrides()}
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{saving ? "Saving…" : "Save Overrides"}</span>
                </Button>
              </div>
            </div>
          )}
        </section>

        {/* 6. Collapsible Engine Diagnostics Card */}
        <section className="rounded-xl border border-[#282e3f] bg-[#141720] overflow-hidden">
          <button
            type="button"
            onClick={() => setDiagnosticsOpen((v) => !v)}
            className="flex w-full items-center justify-between px-5 py-3.5 text-left hover:bg-[#1b1f2b]/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              {diagnosticsOpen ? (
                <ChevronDown className="h-4 w-4 text-[#8b95b0]" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#8b95b0]" />
              )}
              <Terminal className="h-4 w-4 text-[#38bdf8]" />
              <span className="text-[14px] font-semibold text-[#eef1f8]">
                Engine Diagnostics
              </span>
            </div>
            <Badge variant="default">
              {activeInfo?.buildInfo || activeInfo?.configInfo
                ? "Available"
                : "Empty"}
            </Badge>
          </button>

          {diagnosticsOpen && (
            <div className="border-t border-[#282e3f] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border border-[#282e3f] bg-[#0e1015] p-0.5">
                  <button
                    type="button"
                    onClick={() => setDiagTab("build")}
                    className={`rounded-md px-3 py-1 text-[12px] font-medium transition-colors cursor-pointer ${
                      diagTab === "build"
                        ? "bg-[#1b1f2b] text-[#eef1f8] shadow-sm"
                        : "text-[#8b95b0] hover:text-[#eef1f8]"
                    }`}
                  >
                    Build Info (--buildinfo)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiagTab("config")}
                    className={`rounded-md px-3 py-1 text-[12px] font-medium transition-colors cursor-pointer ${
                      diagTab === "config"
                        ? "bg-[#1b1f2b] text-[#eef1f8] shadow-sm"
                        : "text-[#8b95b0] hover:text-[#eef1f8]"
                    }`}
                  >
                    Config Info (--configinfo)
                  </button>
                </div>

                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!diagHasContent}
                  onClick={() =>
                    void handleCopyText(`diag-${diagTab}`, diagText)
                  }
                >
                  {copiedKey === `diag-${diagTab}` ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#34d399]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-[#98a2b8]" />
                      <span>Copy</span>
                    </>
                  )}
                </Button>
              </div>

              <div className="rounded-lg border border-[#282e3f] bg-[#0e1015] p-4">
                <pre className="font-mono-code max-h-64 overflow-auto whitespace-pre-wrap text-[11px] leading-relaxed text-[#b4bdd4]">
                  {diagText}
                </pre>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
