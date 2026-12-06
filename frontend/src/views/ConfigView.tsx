import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Code2,
  Compass,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FolderOpen,
  FolderTree,
  Gamepad2,
  Globe,
  Image,
  KeyRound,
  Loader2,
  Monitor,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { ConfigService, SystemService, errorMessage } from "../lib/api";
import {
  SectionKind,
  type AppContextProps,
  type ConfigDocument,
  type ConfigValidationIssue,
  type EffectivePlatformPaths,
  type KeySpec,
  type ScraperModule,
  type ScreenScraperCheckResult,
  type Section,
} from "../lib/types";
import { Badge, Button, EmptyState, PathPicker } from "../components/ui";

type EditorMode = "form" | "raw";
type ViewFilter = "essentials" | "configured" | "all";
type AddSectionCategory = "platform" | "frontend" | "scraper" | "custom";

interface NormalizedSection {
  name: string;
  kind: SectionKind;
  values: Record<string, string>;
}

const GROUP_ORDER = [
  "Credentials",
  "Paths",
  "Frontend",
  "Scraping",
  "Cache & Media",
  "Gamelist & Naming",
  "Advanced",
];

const GROUP_META: Record<string, { icon: LucideIcon; accent: string }> = {
  Credentials: { icon: KeyRound, accent: "text-[#f59e0b]" },
  Paths: { icon: FolderOpen, accent: "text-[#38bdf8]" },
  Frontend: { icon: Monitor, accent: "text-[#10b981]" },
  Scraping: { icon: Compass, accent: "text-[#f59e0b]" },
  "Cache & Media": { icon: Image, accent: "text-[#38bdf8]" },
  "Gamelist & Naming": { icon: Tag, accent: "text-[#10b981]" },
  Advanced: { icon: Wrench, accent: "text-[#8b95b0]" },
};

const ESSENTIAL_KEYS = new Set([
  "userCreds",
  "frontend",
  "inputFolder",
  "gameListFolder",
  "mediaFolder",
  "cacheFolder",
  "artworkXml",
  "threads",
  "minMatch",
  "videos",
  "manuals",
  "onlyMissing",
  "brackets",
  "region",
  "lang",
  "unattend",
  "emulator",
  "launch",
  "raExtra",
  "gameListFilename",
  "mediaFolderHidden",
  "extensions",
  "addExtensions",
  "gameBaseFile",
]);

const FRIENDLY_KEY_TITLES: Record<string, string> = {
  userCreds: "Account Credentials",
  inputFolder: "ROMs Input Folder",
  gameListFolder: "Gamelist Output Folder",
  mediaFolder: "Media Output Folder",
  cacheFolder: "Cache Folder",
  artworkXml: "Artwork Layout File",
  importFolder: "Import Scraper Folder",
  gameBaseFile: "GameBase Database File",
  scummIni: "ScummVM INI File",
  includeFrom: "Include List File",
  excludeFrom: "Exclude List File",
  frontend: "Target Frontend",
  gameListFilename: "Gamelist Filename",
  gameListBackup: "Backup Existing Gamelist",
  gameListVariants: "Gamelist Variants",
  mediaFolderHidden: "Use Hidden .media Folder",
  addFolders: "Include Subfolder Entries",
  emulator: "Attract-Mode Emulator",
  launch: "Pegasus Launch Command",
  raExtra: "RetroArch Core Info",
  platform: "Default Platform",
  threads: "Concurrent Threads",
  minMatch: "Minimum Match Score (%)",
  maxFails: "Max Consecutive Failures",
  maxLength: "Max Description Length",
  interactive: "Interactive Match Prompt",
  onlyMissing: "Only Scrape Missing Games",
  cacheRefresh: "Force Cache Refresh",
  unattend: "Skip Prompts (Unattended)",
  unattendSkip: "Skip Existing Gamelist Entries",
  pretend: "Dry Run (Pretend)",
  skipped: "Include Unmatched ROMs",
  region: "Preferred Region",
  regionPrios: "Region Priority Order",
  regionFromFilename: "Detect Region from Filename",
  lang: "Preferred Language",
  langPrios: "Language Priority Order",
  searchStem: "Custom Search Stem",
  ignoreYearInFilename: "Ignore Year in Filename",
  keepDiscInfo: "Keep Disc Info in Title",
  subdirs: "Scan Subfolders",
  unpack: "Unpack Compressed ROMs",
  addExtensions: "Extra File Extensions",
  extensions: "Allowed File Extensions",
  includePattern: "Include Filename Pattern",
  excludePattern: "Exclude Filename Pattern",
  startAt: "Start at ROM",
  endAt: "End at ROM",
  cacheCovers: "Cache Cover Artwork",
  cacheScreenshots: "Cache Screenshots",
  cacheWheels: "Cache Wheel Logos",
  cacheMarquees: "Cache Marquees",
  cacheTextures: "Cache Textures",
  cacheResize: "Resize Cached Artwork",
  jpgQuality: "JPEG Quality",
  videos: "Download & Export Videos",
  videoSizeLimit: "Max Video Size (MB)",
  videoConvertCommand: "Video Convert Command",
  videoConvertExtension: "Video Output Extension",
  videoPreferNormalized: "Prefer Normalized Videos",
  manuals: "Download Game Manuals",
  fanarts: "Download Fanart",
  backcovers: "Download Back Covers",
  cropBlack: "Auto-Crop Black Borders",
  symlink: "Symlink Videos",
  brackets: "Keep Title Brackets",
  theInFront: "Move 'The' to Front",
  forceFilename: "Use Filename as Title",
  nameTemplate: "Title Name Template",
  relativePaths: "Use Relative Paths",
  tidyDesc: "Tidy Game Descriptions",
  innerBracketsReplace: "Inner Square Bracket Replacement",
  innerParenthesesReplace: "Inner Parentheses Replacement",
  verbosity: "Log Verbosity",
  hints: "Show Runtime Hints",
  spaceCheck: "Check Free Disk Space",
};

function humanizeKey(key: string): string {
  if (FRIENDLY_KEY_TITLES[key]) {
    return FRIENDLY_KEY_TITLES[key];
  }
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  if (!spaced) return key;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const FILE_PATH_KEYS = new Set([
  "artworkXml",
  "gameBaseFile",
  "scummIni",
  "includeFrom",
  "excludeFrom",
]);

const CREDENTIAL_HINTS: Record<string, string> = {
  screenscraper: "USER:PASS",
  igdb: "CLIENTID:SECRETKEY",
  mobygames: "API_KEY",
  thegamesdb: "API_KEY",
  tgdb: "API_KEY",
};

const KNOWN_FRONTENDS = new Set([
  "emulationstation",
  "esde",
  "retrobat",
  "batocera",
  "attractmode",
  "pegasus",
  "retroarch",
]);

const KNOWN_SCRAPERS = new Set([
  "screenscraper",
  "thegamesdb",
  "tgdb",
  "igdb",
  "mobygames",
  "arcadedb",
  "openretro",
  "worldofspectrum",
  "zxinfo",
  "wos",
  "import",
  "gamebase",
  "esgamelist",
]);

const SECTION_KIND_META: Record<
  string,
  {
    label: string;
    badgeVariant: "default" | "amber" | "emerald" | "rose" | "sky";
    icon: LucideIcon;
  }
> = {
  [SectionKind.KindMain]: {
    label: "main",
    badgeVariant: "amber",
    icon: Globe,
  },
  [SectionKind.KindPlatform]: {
    label: "platform",
    badgeVariant: "sky",
    icon: Gamepad2,
  },
  [SectionKind.KindFrontend]: {
    label: "frontend",
    badgeVariant: "emerald",
    icon: Monitor,
  },
  [SectionKind.KindScraper]: {
    label: "scraper",
    badgeVariant: "default",
    icon: Cloud,
  },
};

const QUICK_ADD_SECTIONS: {
  name: string;
  category: AddSectionCategory;
  hint: string;
}[] = [
  { name: "screenscraper", category: "scraper", hint: "Scraper credentials" },
  { name: "esde", category: "frontend", hint: "ES-DE overrides" },
  { name: "batocera", category: "frontend", hint: "Batocera overrides" },
];

function inferKindFallback(name: string): SectionKind {
  const normalized = name.trim().toLowerCase();
  if (normalized === "main") return SectionKind.KindMain;
  if (KNOWN_FRONTENDS.has(normalized)) return SectionKind.KindFrontend;
  if (KNOWN_SCRAPERS.has(normalized)) return SectionKind.KindScraper;
  return SectionKind.KindPlatform;
}

function normalizeSections(rawSections: Section[] | null): NormalizedSection[] {
  const list = (rawSections ?? []).map((sec) => {
    const cleanValues: Record<string, string> = {};
    if (sec.values) {
      for (const [k, v] of Object.entries(sec.values)) {
        if (typeof v === "string") {
          cleanValues[k] = v;
        }
      }
    }
    const kind = sec.kind ? sec.kind : inferKindFallback(sec.name);
    return {
      name: sec.name,
      kind,
      values: cleanValues,
    };
  });

  const hasMain = list.some((s) => s.name.toLowerCase() === "main");
  if (!hasMain) {
    list.unshift({
      name: "main",
      kind: SectionKind.KindMain,
      values: {},
    });
  }
  return list;
}

function serializeSections(sections: NormalizedSection[]): string {
  return JSON.stringify(
    sections.map((s) => ({
      name: s.name,
      kind: s.kind,
      values: Object.keys(s.values)
        .sort()
        .reduce<Record<string, string>>((acc, key) => {
          acc[key] = s.values[key];
          return acc;
        }, {}),
    }))
  );
}

function getCredentialHint(
  sectionName: string,
  scrapers: ScraperModule[]
): string | undefined {
  const normalized = sectionName.trim().toLowerCase();
  if (CREDENTIAL_HINTS[normalized]) {
    return CREDENTIAL_HINTS[normalized];
  }
  const match = scrapers.find(
    (s) =>
      s.id.toLowerCase() === normalized ||
      s.aliases?.some((a) => a.toLowerCase() === normalized)
  );
  return match?.credsHint || undefined;
}

function isSpecApplicable(
  spec: KeySpec,
  section: NormalizedSection,
  activeFrontend: string,
  isConfigured: boolean
): boolean {
  const allowedInKind = spec.sections?.includes(section.kind) ?? false;
  if (!allowedInKind) {
    return false;
  }

  if (spec.frontendOnly && spec.frontendOnly.length > 0) {
    const targetFe =
      section.kind === SectionKind.KindFrontend
        ? section.name.trim().toLowerCase()
        : activeFrontend.trim().toLowerCase();
    const matchesFe = spec.frontendOnly.some(
      (fe) => fe.toLowerCase() === targetFe
    );
    if (!matchesFe && !isConfigured) {
      return false;
    }
  }

  if (
    spec.scraperOnly &&
    spec.scraperOnly.length > 0 &&
    section.kind === SectionKind.KindScraper
  ) {
    const targetScraper = section.name.trim().toLowerCase();
    const matchesScraper = spec.scraperOnly.some(
      (sc) => sc.toLowerCase() === targetScraper
    );
    if (!matchesScraper && !isConfigured) {
      return false;
    }
  }

  return true;
}

const SECRET_KEY_PATTERN = /creds|password|secret|token|apikey/i;

interface EffectivePathsBannerProps {
  platform: string;
  hasUnsavedChanges: boolean;
  refreshToken: number;
  onNotifyError: (title: string, detail: string) => void;
}

function EffectivePathsBanner({
  platform,
  hasUnsavedChanges,
  refreshToken,
  onNotifyError,
}: EffectivePathsBannerProps) {
  const [expanded, setExpanded] = useState(true);
  const [loading, setLoading] = useState(false);
  const [paths, setPaths] = useState<EffectivePlatformPaths | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const loadPaths = useCallback(
    async (isCancelled?: () => boolean) => {
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const resolved = await SystemService.EffectivePaths(platform);
        if (isCancelled?.() || seq !== loadSeqRef.current) return;
        setPaths(resolved);
      } catch (err) {
        if (isCancelled?.() || seq !== loadSeqRef.current) return;
        setError(errorMessage(err));
      } finally {
        if (!isCancelled?.() && seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [platform]
  );

  useEffect(() => {
    let cancelled = false;
    void loadPaths(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadPaths, refreshToken]);

  const handleReveal = async (target: string) => {
    if (!target.trim()) return;
    try {
      await SystemService.RevealInFileManager(target);
    } catch (err) {
      onNotifyError("Could not reveal path", errorMessage(err));
    }
  };

  const rows: { label: string; value: string }[] = paths
    ? [
        { label: "inputFolder", value: paths.inputFolder },
        { label: "cacheFolder", value: paths.cacheFolder },
        { label: "gameListFolder", value: paths.gameListFolder },
        { label: "mediaFolder", value: paths.mediaFolder },
        { label: "artworkXml", value: paths.artworkXml },
      ]
    : [];

  return (
    <div className="rounded-xl border border-[#282e3f] bg-[#141720]/70 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex items-center gap-2 text-left text-[12px] font-medium text-[#eef1f8] hover:text-[#fbbf24] transition-colors cursor-pointer"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-[#8b95b0]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-[#8b95b0]" />
          )}
          <FolderTree className="h-3.5 w-3.5 text-[#38bdf8]" />
          <span>Effective Resolved Paths</span>
          {paths?.frontend && (
            <Badge variant="sky" className="font-mono-code">
              {paths.frontend}
            </Badge>
          )}
          {hasUnsavedChanges && (
            <span className="text-[11px] text-[#8b95b0] font-normal">
              (reflects last saved config.ini)
            </span>
          )}
        </button>

        <Button
          variant="ghost"
          size="sm"
          disabled={loading}
          onClick={() => void loadPaths()}
          title="Refresh resolved paths"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </Button>
      </div>

      {expanded && (
        <div className="border-t border-[#282e3f]/70 px-3.5 py-2.5">
          {error ? (
            <p className="text-[12px] text-[#fb7185]">{error}</p>
          ) : !paths ? (
            <p className="text-[12px] text-[#8b95b0]">Resolving paths...</p>
          ) : (
            <div className="grid grid-cols-1 gap-1.5 lg:grid-cols-2">
              {rows.map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#282e3f]/70 bg-[#0e1015] px-2.5 py-1.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-medium text-[#b4bdd4]">
                        {humanizeKey(row.label)}
                      </span>
                      <span className="font-mono-code text-[10px] text-[#6e7791]">
                        {row.label}
                      </span>
                    </div>
                    <div
                      className="font-mono-code truncate text-[11px] text-[#eef1f8]"
                      title={row.value}
                    >
                      {row.value || "—"}
                    </div>
                  </div>
                  {row.value && (
                    <button
                      type="button"
                      onClick={() => void handleReveal(row.value)}
                      title="Reveal in File Manager"
                      className="shrink-0 rounded p-1 text-[#8b95b0] hover:bg-[#1b1f2b] hover:text-[#eef1f8] transition-colors cursor-pointer"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface ValidationListProps {
  issues: ConfigValidationIssue[];
}

function ValidationList({ issues }: ValidationListProps) {
  if (issues.length === 0) return null;
  return (
    <div className="mt-2 space-y-1">
      {issues.map((issue, idx) => {
        const isError = issue.severity === "error";
        return (
          <div
            key={`${issue.key}-${idx}`}
            className={`flex items-start gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] border ${
              isError
                ? "border-[#f43f5e]/35 bg-[#f43f5e]/10 text-[#fb7185]"
                : "border-[#f59e0b]/35 bg-[#f59e0b]/10 text-[#fbbf24]"
            }`}
          >
            {isError ? (
              <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
            )}
            <span>{issue.message}</span>
          </div>
        );
      })}
    </div>
  );
}

interface KeyRowProps {
  spec: KeySpec;
  section: NormalizedSection;
  mainValues: Record<string, string>;
  scrapers: ScraperModule[];
  issues: ConfigValidationIssue[];
  onSetValue: (key: string, value: string) => void;
  onClearValue: (key: string) => void;
}

function KeyRow({
  spec,
  section,
  mainValues,
  scrapers,
  issues,
  onSetValue,
  onClearValue,
}: KeyRowProps) {
  const [secretVisible, setSecretVisible] = useState(false);
  const [ssChecking, setSsChecking] = useState(false);
  const [ssCheckResult, setSsCheckResult] =
    useState<ScreenScraperCheckResult | null>(null);
  const ssCheckSeqRef = useRef(0);

  const isScreenScraperCreds =
    section.name.toLowerCase() === "screenscraper" && spec.key === "userCreds";

  const isOverridden = Object.prototype.hasOwnProperty.call(
    section.values,
    spec.key
  );
  const currentValue = isOverridden ? section.values[spec.key] ?? "" : "";

  useEffect(() => {
    ssCheckSeqRef.current += 1;
    setSsChecking(false);
    setSsCheckResult(null);
  }, [section.name, currentValue]);

  const handleTestScreenScraperLogin = async () => {
    if (!isScreenScraperCreds) return;
    const rawValue = currentValue.trim() === "" ? "" : currentValue;
    const reqSeq = ++ssCheckSeqRef.current;
    setSsChecking(true);
    setSsCheckResult(null);

    try {
      const result = await ConfigService.VerifyScreenScraperLogin(rawValue);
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

  const inheritedFromMain =
    section.kind !== SectionKind.KindMain &&
    Object.prototype.hasOwnProperty.call(mainValues, spec.key)
      ? mainValues[spec.key]
      : undefined;

  const effectiveHint =
    inheritedFromMain !== undefined
      ? `Inherited from [main]: ${inheritedFromMain}`
      : spec.default
      ? `Default: ${spec.default}`
      : undefined;

  const credHint = spec.secret
    ? getCredentialHint(section.name, scrapers)
    : undefined;

  const friendlyTitle = humanizeKey(spec.key);
  const isCompactControl =
    !spec.secret &&
    (spec.type === "bool" || spec.type === "enum" || spec.type === "int");

  const renderControl = () => {
    if (spec.secret) {
      return (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <input
              type={secretVisible ? "text" : "password"}
              value={currentValue}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "") {
                  onClearValue(spec.key);
                } else {
                  onSetValue(spec.key, v);
                }
              }}
              placeholder={
                credHint ? `Format: ${credHint}` : "Enter credentials..."
              }
              autoComplete="off"
              spellCheck={false}
              className="font-mono-code h-8 flex-1 min-w-0 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
            />
            <Button
              variant="secondary"
              size="md"
              onClick={() => setSecretVisible((prev) => !prev)}
              title={secretVisible ? "Hide credentials" : "Show credentials"}
              className="px-2.5"
            >
              {secretVisible ? (
                <EyeOff className="h-3.5 w-3.5 text-[#9aa4bd]" />
              ) : (
                <Eye className="h-3.5 w-3.5 text-[#9aa4bd]" />
              )}
            </Button>
            {isScreenScraperCreds && (
              <Button
                variant="secondary"
                size="md"
                onClick={() => void handleTestScreenScraperLogin()}
                disabled={ssChecking}
                title="Verify ScreenScraper credentials (uses current field value, or saved config.ini value if blank)"
                className="px-2.5 shrink-0"
              >
                {ssChecking ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f59e0b]" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#34d399]" />
                )}
                <span>{ssChecking ? "Testing…" : "Test Login"}</span>
              </Button>
            )}
          </div>
          {credHint && (
            <p className="text-[11px] text-[#8b95b0]">
              Expected format:{" "}
              <code className="font-mono-code text-[#b4bdd4]">{credHint}</code>
            </p>
          )}
          {isScreenScraperCreds &&
            ssCheckResult &&
            (() => {
              const tone = ssCheckResult.valid
                ? {
                    box: "border-[#10b981]/35 bg-[#10b981]/10 text-[#34d399]",
                    Icon: CheckCircle2,
                  }
                : ssCheckResult.status === "invalid"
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
                  <span>{ssCheckResult.message}</span>
                </div>
              );
            })()}
        </div>
      );
    }

    switch (spec.type) {
      case "bool": {
        const activeState: "default" | "true" | "false" = !isOverridden
          ? "default"
          : currentValue === "true"
          ? "true"
          : currentValue === "false"
          ? "false"
          : "default";

        const defaultTooltip =
          inheritedFromMain !== undefined
            ? `Use [main] value (${inheritedFromMain})`
            : spec.default
            ? `Use Skyscraper default (${spec.default})`
            : "Unset (use default)";

        return (
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex items-center rounded-lg border border-[#282e3f] bg-[#0e1015] p-0.5"
              role="group"
              aria-label={friendlyTitle}
            >
              <button
                type="button"
                onClick={() => onClearValue(spec.key)}
                title={defaultTooltip}
                className={`px-2.5 py-1 text-[11.5px] rounded-md transition-colors cursor-pointer ${
                  !isOverridden
                    ? "bg-[#1b1f2b] text-[#eef1f8] font-medium shadow-xs"
                    : "text-[#8b95b0] hover:text-[#eef1f8]"
                }`}
              >
                Default
              </button>
              <button
                type="button"
                onClick={() => onSetValue(spec.key, "true")}
                className={`px-2.5 py-1 text-[11.5px] rounded-md transition-colors cursor-pointer ${
                  isOverridden && activeState === "true"
                    ? "bg-[#10b981]/20 text-[#34d399] font-medium ring-1 ring-inset ring-[#10b981]/35"
                    : "text-[#8b95b0] hover:text-[#eef1f8]"
                }`}
              >
                On
              </button>
              <button
                type="button"
                onClick={() => onSetValue(spec.key, "false")}
                className={`px-2.5 py-1 text-[11.5px] rounded-md transition-colors cursor-pointer ${
                  isOverridden && activeState === "false"
                    ? "bg-[#f43f5e]/20 text-[#fb7185] font-medium ring-1 ring-inset ring-[#f43f5e]/35"
                    : "text-[#8b95b0] hover:text-[#eef1f8]"
                }`}
              >
                Off
              </button>
            </div>
            {isOverridden &&
              currentValue !== "true" &&
              currentValue !== "false" && (
                <Badge variant="rose" className="font-mono-code">
                  Raw: {currentValue || '""'}
                </Badge>
              )}
          </div>
        );
      }

      case "enum": {
        const options = spec.options ?? [];
        const hasUnknownValue =
          isOverridden && !options.includes(currentValue);

        return (
          <select
            value={isOverridden ? currentValue : ""}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "") {
                onClearValue(spec.key);
              } else {
                onSetValue(spec.key, v);
              }
            }}
            className="font-mono-code h-8 w-full sm:w-52 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
          >
            <option value="">
              {effectiveHint ? `Default (${inheritedFromMain ?? spec.default})` : "Default"}
            </option>
            {hasUnknownValue && (
              <option value={currentValue}>{currentValue} (invalid)</option>
            )}
            {options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        );
      }

      case "int": {
        const isNumericOrEmpty =
          currentValue === "" || /^-?\d+$/.test(currentValue);
        const hasBounds =
          spec.min !== undefined &&
          spec.min !== null &&
          spec.max !== undefined &&
          spec.max !== null;

        return (
          <div className="flex items-center gap-2">
            <input
              type={isNumericOrEmpty ? "number" : "text"}
              min={spec.min ?? undefined}
              max={spec.max ?? undefined}
              value={currentValue}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "") {
                  onClearValue(spec.key);
                } else {
                  onSetValue(spec.key, v);
                }
              }}
              placeholder={
                inheritedFromMain ?? spec.default ?? "Enter number..."
              }
              className="font-mono-code h-8 w-32 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
            />
            {hasBounds && (
              <span className="text-[11px] text-[#6e7791] whitespace-nowrap">
                {spec.min}–{spec.max}
              </span>
            )}
          </div>
        );
      }

      case "path": {
        const pickerMode = FILE_PATH_KEYS.has(spec.key) ? "file" : "dir";
        return (
          <PathPicker
            value={currentValue}
            onChange={(v) => {
              if (v === "") {
                onClearValue(spec.key);
              } else {
                onSetValue(spec.key, v);
              }
            }}
            mode={pickerMode}
            title={`Select ${friendlyTitle} (${spec.key})`}
            placeholder={
              effectiveHint ||
              (pickerMode === "file" ? "Path to file..." : "Path to folder...")
            }
          />
        );
      }

      default:
        return (
          <input
            type="text"
            value={currentValue}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "") {
                onClearValue(spec.key);
              } else {
                onSetValue(spec.key, v);
              }
            }}
            placeholder={effectiveHint || "Not set"}
            spellCheck={false}
            className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
          />
        );
    }
  };

  return (
    <div
      className={`px-4 py-3.5 transition-colors ${
        isOverridden
          ? "bg-[#f59e0b]/[0.03] border-l-2 border-l-[#f59e0b]"
          : "border-l-2 border-l-transparent hover:bg-[#1b1f2b]/25"
      }`}
    >
      <div
        className={
          isCompactControl
            ? "flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
            : "space-y-2.5"
        }
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold text-[#eef1f8]">
              {friendlyTitle}
            </span>
            <code className="font-mono-code rounded bg-[#1b1f2b] border border-[#282e3f]/80 px-1.5 py-0.5 text-[11px] text-[#9aa4bd]">
              {spec.key}
            </code>
            {isOverridden ? (
              <Badge variant="amber">Overridden</Badge>
            ) : inheritedFromMain !== undefined ? (
              <Badge variant="sky" className="font-mono-code">
                [main]: {inheritedFromMain}
              </Badge>
            ) : spec.default ? (
              <span className="font-mono-code text-[11px] text-[#6e7791]">
                default: {spec.default}
              </span>
            ) : null}
          </div>

          {spec.description && (
            <p className="mt-1 text-[12px] text-[#8b95b0] leading-relaxed">
              {spec.description}
            </p>
          )}
        </div>

        {isCompactControl ? (
          <div className="flex items-center gap-2 shrink-0">
            {renderControl()}
            {isOverridden && (
              <button
                type="button"
                onClick={() => onClearValue(spec.key)}
                title="Reset to default"
                className="rounded-md p-1.5 text-[#8b95b0] hover:bg-[#1b1f2b] hover:text-[#eef1f8] transition-colors cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">{renderControl()}</div>
              {isOverridden && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onClearValue(spec.key)}
                  title="Remove override and reset to default"
                  className="shrink-0 h-8"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset</span>
                </Button>
              )}
            </div>
          </div>
        )}
      </div>

      <ValidationList issues={issues} />
    </div>
  );
}

interface CustomKeyRowProps {
  keyName: string;
  value: string;
  issues: ConfigValidationIssue[];
  onSetValue: (key: string, value: string) => void;
  onClearValue: (key: string) => void;
}

function CustomKeyRow({
  keyName,
  value,
  issues,
  onSetValue,
  onClearValue,
}: CustomKeyRowProps) {
  const [secretVisible, setSecretVisible] = useState(false);
  const isSecret = SECRET_KEY_PATTERN.test(keyName);

  return (
    <div className="px-4 py-3.5 bg-[#f59e0b]/[0.03] border-l-2 border-l-[#f59e0b]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-semibold text-[#eef1f8]">
            {humanizeKey(keyName)}
          </span>
          <code className="font-mono-code rounded bg-[#1b1f2b] border border-[#282e3f]/80 px-1.5 py-0.5 text-[11px] text-[#9aa4bd]">
            {keyName}
          </code>
          <Badge variant="amber">Custom</Badge>
        </div>
        <Button
          variant="danger"
          size="sm"
          onClick={() => onClearValue(keyName)}
        >
          <Trash2 className="h-3 w-3" />
          <span>Remove</span>
        </Button>
      </div>
      <div className="mt-2.5">
        {isSecret ? (
          <div className="flex items-center gap-1.5">
            <input
              type={secretVisible ? "text" : "password"}
              value={value}
              onChange={(e) => onSetValue(keyName, e.target.value)}
              autoComplete="off"
              spellCheck={false}
              className="font-mono-code h-8 flex-1 min-w-0 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
            />
            <Button
              variant="secondary"
              size="md"
              onClick={() => setSecretVisible((prev) => !prev)}
              title={secretVisible ? "Hide value" : "Show value"}
              className="px-2.5"
            >
              {secretVisible ? (
                <EyeOff className="h-3.5 w-3.5 text-[#9aa4bd]" />
              ) : (
                <Eye className="h-3.5 w-3.5 text-[#9aa4bd]" />
              )}
            </Button>
          </div>
        ) : (
          <input
            type="text"
            value={value}
            onChange={(e) => onSetValue(keyName, e.target.value)}
            spellCheck={false}
            className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
          />
        )}
      </div>
      <ValidationList issues={issues} />
    </div>
  );
}

interface AddSectionPanelProps {
  platforms: AppContextProps["platforms"];
  frontends: AppContextProps["frontends"];
  scrapers: AppContextProps["scrapers"];
  existingSectionNames: Set<string>;
  onAdd: (name: string, category: AddSectionCategory) => Promise<void>;
}

function AddSectionPanel({
  platforms,
  frontends,
  scrapers,
  existingSectionNames,
  onAdd,
}: AddSectionPanelProps) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<AddSectionCategory>("platform");
  const [selectedName, setSelectedName] = useState("");
  const [customName, setCustomName] = useState("");
  const [adding, setAdding] = useState(false);

  const options = useMemo(() => {
    if (category === "platform") {
      return platforms.map((p) => ({
        value: p.id,
        label: p.id,
        exists: existingSectionNames.has(p.id.toLowerCase()),
      }));
    }
    if (category === "frontend") {
      return frontends.map((f) => ({
        value: f.id,
        label: `${f.id} — ${f.name}`,
        exists: existingSectionNames.has(f.id.toLowerCase()),
      }));
    }
    if (category === "scraper") {
      return scrapers.map((s) => ({
        value: s.id,
        label: `${s.id} — ${s.name}`,
        exists: existingSectionNames.has(s.id.toLowerCase()),
      }));
    }
    return [];
  }, [category, platforms, frontends, scrapers, existingSectionNames]);

  useEffect(() => {
    if (category === "custom") return;
    const firstAvailable = options.find((o) => !o.exists) ?? options[0];
    setSelectedName(firstAvailable?.value ?? "");
  }, [category, options]);

  const handleSubmit = async (
    overrideName?: string,
    overrideCategory?: AddSectionCategory
  ) => {
    const targetCategory = overrideCategory ?? category;
    const rawName =
      overrideName ??
      (targetCategory === "custom" ? customName.trim() : selectedName.trim());
    if (!rawName || adding) return;
    setAdding(true);
    try {
      await onAdd(rawName, targetCategory);
      setCustomName("");
      setOpen(false);
    } finally {
      setAdding(false);
    }
  };

  if (!open) {
    return (
      <div className="border-t border-[#282e3f] p-3">
        <Button
          variant="secondary"
          size="md"
          onClick={() => setOpen(true)}
          className="w-full"
        >
          <Plus className="h-3.5 w-3.5 text-[#f59e0b]" />
          <span>Add Override Section</span>
        </Button>
      </div>
    );
  }

  const candidateName =
    category === "custom" ? customName.trim() : selectedName.trim();

  return (
    <div className="border-t border-[#282e3f] bg-[#1b1f2b]/50 p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9aa4bd]">
          New Override Section
        </span>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded p-0.5 text-[#8b95b0] hover:text-[#eef1f8] cursor-pointer"
          title="Close"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Quick chips for common sections */}
      <div className="space-y-1">
        <span className="text-[10.5px] text-[#6e7791]">Quick add</span>
        <div className="flex flex-wrap gap-1.5">
          {QUICK_ADD_SECTIONS.map((chip) => {
            const exists = existingSectionNames.has(chip.name.toLowerCase());
            return (
              <button
                key={chip.name}
                type="button"
                disabled={adding}
                onClick={() => void handleSubmit(chip.name, chip.category)}
                title={
                  exists
                    ? `Jump to [${chip.name}]`
                    : `Add [${chip.name}] (${chip.hint})`
                }
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono-code text-[11px] transition-colors cursor-pointer ${
                  exists
                    ? "border-[#282e3f] bg-[#0e1015] text-[#6e7791] hover:text-[#b4bdd4]"
                    : "border-[#282e3f] bg-[#141720] text-[#eef1f8] hover:border-[#f59e0b]/50 hover:text-[#fbbf24]"
                }`}
              >
                {exists ? (
                  <Check className="h-2.5 w-2.5 text-[#10b981]" />
                ) : (
                  <Plus className="h-2.5 w-2.5 text-[#f59e0b]" />
                )}
                <span>[{chip.name}]</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1 rounded-md border border-[#282e3f] bg-[#0e1015] p-0.5">
        {(
          [
            { id: "platform", label: "Plat" },
            { id: "frontend", label: "Front" },
            { id: "scraper", label: "Scrap" },
            { id: "custom", label: "Custom" },
          ] as { id: AddSectionCategory; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setCategory(tab.id)}
            className={`rounded py-1 text-[11px] font-medium transition-colors cursor-pointer ${
              category === tab.id
                ? "bg-[#f59e0b]/20 text-[#fbbf24]"
                : "text-[#8b95b0] hover:text-[#eef1f8]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {category === "custom" ? (
        <input
          type="text"
          value={customName}
          onChange={(e) => setCustomName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              void handleSubmit();
            }
          }}
          placeholder="Section name (e.g. snes)"
          spellCheck={false}
          autoFocus
          className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
        />
      ) : (
        <select
          value={selectedName}
          onChange={(e) => setSelectedName(e.target.value)}
          className="font-mono-code h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2 text-[12px] text-[#eef1f8] focus:border-[#f59e0b]/70 focus:outline-none"
        >
          {options.length === 0 && <option value="">None available</option>}
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
              {opt.exists ? " (exists)" : ""}
            </option>
          ))}
        </select>
      )}

      <div className="flex items-center gap-2">
        <Button
          variant="primary"
          size="sm"
          disabled={!candidateName || adding}
          onClick={() => void handleSubmit()}
          className="flex-1"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function ConfigView(props: AppContextProps) {
  const { platforms, frontends, scrapers, notify } = props;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<EditorMode>("form");

  const [doc, setDoc] = useState<ConfigDocument | null>(null);
  const [schema, setSchema] = useState<KeySpec[]>([]);
  const [sections, setSections] = useState<NormalizedSection[]>([
    { name: "main", kind: SectionKind.KindMain, values: {} },
  ]);
  const [baselineSnapshot, setBaselineSnapshot] = useState<string>("");
  const [rawText, setRawText] = useState("");
  const [issues, setIssues] = useState<ConfigValidationIssue[]>([]);

  const [activeSectionName, setActiveSectionName] = useState("main");
  const [viewFilter, setViewFilter] = useState<ViewFilter>("essentials");
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set()
  );
  const [pathsRefreshToken, setPathsRefreshToken] = useState(0);

  const applyLoadedDocument = useCallback((loaded: ConfigDocument) => {
    const normalized = normalizeSections(loaded.sections);
    setDoc(loaded);
    setSections(normalized);
    setBaselineSnapshot(serializeSections(normalized));
    setRawText(loaded.raw ?? "");
    setActiveSectionName((prev) => {
      const match = normalized.find(
        (s) => s.name.toLowerCase() === prev.toLowerCase()
      );
      return match ? match.name : normalized[0]?.name ?? "main";
    });
    setPathsRefreshToken((n) => n + 1);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [loadedDoc, loadedSchema] = await Promise.all([
        ConfigService.Load(),
        ConfigService.GetSchema(),
      ]);
      applyLoadedDocument(loadedDoc);
      setSchema(loadedSchema ?? []);
    } catch (err) {
      notify("error", "Failed to load config.ini", errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [applyLoadedDocument, notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void ConfigService.Validate(sections)
        .then((result) => {
          if (!cancelled) {
            setIssues(result ?? []);
          }
        })
        .catch(() => {
          // Keep last known issues on transient validation call error
        });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sections, loading]);

  const isFormDirty = useMemo(
    () =>
      baselineSnapshot !== "" &&
      serializeSections(sections) !== baselineSnapshot,
    [sections, baselineSnapshot]
  );

  const isRawDirty = useMemo(
    () => rawText !== (doc?.raw ?? ""),
    [rawText, doc?.raw]
  );

  const isDirty = mode === "form" ? isFormDirty : isRawDirty;

  const handleSwitchMode = (nextMode: EditorMode) => {
    if (nextMode === mode) return;
    if (
      isDirty &&
      !window.confirm(
        "You have unsaved changes in this view. Switching modes will discard them. Continue?"
      )
    ) {
      return;
    }
    if (nextMode === "raw") {
      if (isFormDirty && doc) {
        setSections(normalizeSections(doc.sections));
      }
      setRawText(doc?.raw ?? "");
    } else {
      setRawText(doc?.raw ?? "");
    }
    setMode(nextMode);
  };

  const handleReload = () => {
    if (
      isDirty &&
      !window.confirm(
        "You have unsaved changes in this view. Reloading will discard them. Continue?"
      )
    ) {
      return;
    }
    void loadAll();
  };

  const errorCount = useMemo(
    () => issues.filter((i) => i.severity === "error").length,
    [issues]
  );
  const warningCount = useMemo(
    () => issues.filter((i) => i.severity !== "error").length,
    [issues]
  );

  const activeSection = useMemo(
    () =>
      sections.find(
        (s) => s.name.toLowerCase() === activeSectionName.toLowerCase()
      ) ?? sections[0],
    [sections, activeSectionName]
  );

  const mainSection = useMemo(
    () => sections.find((s) => s.name.toLowerCase() === "main"),
    [sections]
  );

  const activeFrontend = useMemo(() => {
    const fe = mainSection?.values.frontend?.trim();
    return fe && fe !== "" ? fe : "emulationstation";
  }, [mainSection]);

  const existingSectionNames = useMemo(
    () => new Set(sections.map((s) => s.name.toLowerCase())),
    [sections]
  );

  const issuesBySection = useMemo(() => {
    const map = new Map<string, ConfigValidationIssue[]>();
    for (const issue of issues) {
      const list = map.get(issue.section) ?? [];
      list.push(issue);
      map.set(issue.section, list);
    }
    return map;
  }, [issues]);

  const groupedNavSections = useMemo(() => {
    const global: NormalizedSection[] = [];
    const platformSecs: NormalizedSection[] = [];
    const frontendSecs: NormalizedSection[] = [];
    const scraperSecs: NormalizedSection[] = [];

    for (const sec of sections) {
      if (sec.kind === SectionKind.KindMain) {
        global.push(sec);
      } else if (sec.kind === SectionKind.KindFrontend) {
        frontendSecs.push(sec);
      } else if (sec.kind === SectionKind.KindScraper) {
        scraperSecs.push(sec);
      } else {
        platformSecs.push(sec);
      }
    }

    return [
      {
        title: "Global",
        icon: Globe,
        iconClass: "text-[#f59e0b]",
        items: global,
      },
      {
        title: "Platforms",
        icon: Gamepad2,
        iconClass: "text-[#38bdf8]",
        items: platformSecs,
      },
      {
        title: "Frontends",
        icon: Monitor,
        iconClass: "text-[#10b981]",
        items: frontendSecs,
      },
      {
        title: "Scrapers",
        icon: Cloud,
        iconClass: "text-[#9aa4bd]",
        items: scraperSecs,
      },
    ];
  }, [sections]);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const updated =
        mode === "form"
          ? await ConfigService.SaveSections(sections)
          : await ConfigService.SaveRaw(rawText);
      applyLoadedDocument(updated);
      notify("success", "Saved config.ini", updated.path);
    } catch (err) {
      notify("error", "Failed to save config.ini", errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRevealFile = async () => {
    const target = doc?.path?.trim();
    if (!target) return;
    try {
      await SystemService.RevealInFileManager(target);
    } catch (err) {
      notify("error", "Could not reveal config.ini", errorMessage(err));
    }
  };

  const handleAddSection = async (
    name: string,
    category: AddSectionCategory
  ) => {
    const trimmed = name.trim();
    if (!trimmed) return;

    const existing = sections.find(
      (s) => s.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      setActiveSectionName(existing.name);
      notify("info", `Section [${existing.name}] already exists`);
      return;
    }

    let kind: SectionKind;
    if (category === "platform") {
      kind = SectionKind.KindPlatform;
    } else if (category === "frontend") {
      kind = SectionKind.KindFrontend;
    } else if (category === "scraper") {
      kind = SectionKind.KindScraper;
    } else {
      try {
        const inferred = await ConfigService.InferSectionKind(trimmed);
        kind = inferred ? inferred : inferKindFallback(trimmed);
      } catch {
        kind = inferKindFallback(trimmed);
      }
    }

    setSections((prev) => [...prev, { name: trimmed, kind, values: {} }]);
    setActiveSectionName(trimmed);
  };

  const handleDeleteSection = (sectionName: string) => {
    if (sectionName.toLowerCase() === "main") return;
    setSections((prev) => {
      const next = prev.filter((s) => s.name !== sectionName);
      if (activeSectionName === sectionName) {
        setActiveSectionName(next[0]?.name ?? "main");
      }
      return next;
    });
  };

  const handleSetKey = (key: string, value: string) => {
    if (!activeSection) return;
    const targetName = activeSection.name;
    setSections((prev) =>
      prev.map((sec) =>
        sec.name === targetName
          ? { ...sec, values: { ...sec.values, [key]: value } }
          : sec
      )
    );
  };

  const handleClearKey = (key: string) => {
    if (!activeSection) return;
    const targetName = activeSection.name;
    setSections((prev) =>
      prev.map((sec) => {
        if (sec.name !== targetName) return sec;
        if (!Object.prototype.hasOwnProperty.call(sec.values, key)) {
          return sec;
        }
        const nextValues = { ...sec.values };
        delete nextValues[key];
        return { ...sec, values: nextValues };
      })
    );
  };

  const toggleGroupCollapsed = (groupName: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupName)) {
        next.delete(groupName);
      } else {
        next.add(groupName);
      }
      return next;
    });
  };

  const activeSectionIssues = useMemo(
    () => (activeSection ? issuesBySection.get(activeSection.name) ?? [] : []),
    [activeSection, issuesBySection]
  );

  const sectionLevelIssues = useMemo(
    () => activeSectionIssues.filter((i) => i.key === ""),
    [activeSectionIssues]
  );

  const issuesByKey = useMemo(() => {
    const map = new Map<string, ConfigValidationIssue[]>();
    for (const issue of activeSectionIssues) {
      if (!issue.key) continue;
      const list = map.get(issue.key) ?? [];
      list.push(issue);
      map.set(issue.key, list);
    }
    return map;
  }, [activeSectionIssues]);

  const {
    groupedSpecs,
    customKeys,
    configuredCount,
    allApplicableCount,
    isSearching,
  } = useMemo(() => {
    if (!activeSection) {
      return {
        groupedSpecs: [] as {
          group: string;
          specs: KeySpec[];
          configuredInGroup: number;
        }[],
        customKeys: [] as string[],
        configuredCount: 0,
        allApplicableCount: 0,
        isSearching: false,
      };
    }

    const q = searchQuery.trim().toLowerCase();
    const searching = q !== "";
    const values = activeSection.values;
    const renderedKeySet = new Set<string>();
    const groupBuckets = new Map<string, KeySpec[]>();
    let applicableTotal = 0;

    for (const spec of schema) {
      const isConfigured = Object.prototype.hasOwnProperty.call(
        values,
        spec.key
      );
      if (!isSpecApplicable(spec, activeSection, activeFrontend, isConfigured)) {
        continue;
      }
      renderedKeySet.add(spec.key);
      applicableTotal += 1;

      if (searching) {
        const val = values[spec.key] ?? "";
        const title = humanizeKey(spec.key).toLowerCase();
        const matches =
          title.includes(q) ||
          spec.key.toLowerCase().includes(q) ||
          spec.description.toLowerCase().includes(q) ||
          spec.group.toLowerCase().includes(q) ||
          val.toLowerCase().includes(q);
        if (!matches) {
          continue;
        }
      } else if (viewFilter === "configured") {
        if (!isConfigured) {
          continue;
        }
      } else if (viewFilter === "essentials") {
        if (!ESSENTIAL_KEYS.has(spec.key) && !isConfigured) {
          continue;
        }
      }

      const groupName = spec.group || "Advanced";
      const bucket = groupBuckets.get(groupName) ?? [];
      bucket.push(spec);
      groupBuckets.set(groupName, bucket);
    }

    const countConfigured = (specs: KeySpec[]) =>
      specs.reduce(
        (acc, spec) =>
          Object.prototype.hasOwnProperty.call(values, spec.key)
            ? acc + 1
            : acc,
        0
      );

    const orderedGroups: {
      group: string;
      specs: KeySpec[];
      configuredInGroup: number;
    }[] = [];
    for (const g of GROUP_ORDER) {
      const list = groupBuckets.get(g);
      if (list && list.length > 0) {
        orderedGroups.push({
          group: g,
          specs: list,
          configuredInGroup: countConfigured(list),
        });
        groupBuckets.delete(g);
      }
    }
    for (const [g, list] of groupBuckets.entries()) {
      if (list.length > 0) {
        orderedGroups.push({
          group: g,
          specs: list,
          configuredInGroup: countConfigured(list),
        });
      }
    }

    const extraKeys = Object.keys(values)
      .filter((k) => !renderedKeySet.has(k))
      .filter((k) => {
        if (!q) return true;
        const val = values[k] ?? "";
        return (
          k.toLowerCase().includes(q) ||
          humanizeKey(k).toLowerCase().includes(q) ||
          val.toLowerCase().includes(q)
        );
      })
      .sort();

    return {
      groupedSpecs: orderedGroups,
      customKeys: extraKeys,
      configuredCount: Object.keys(values).length,
      allApplicableCount: applicableTotal,
      isSearching: searching,
    };
  }, [activeSection, schema, activeFrontend, viewFilter, searchQuery]);

  const activeKindMeta = activeSection
    ? SECTION_KIND_META[activeSection.kind] ?? {
        label: activeSection.kind || "platform",
        badgeVariant: "default" as const,
        icon: Gamepad2,
      }
    : null;
  const ActiveSectionIcon = activeKindMeta?.icon ?? Gamepad2;

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#0e1015]">
      {/* Top Header Bar */}
      <header className="px-4 py-3 border-b border-[#282e3f] bg-[#141720] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <h1 className="text-[15px] font-semibold tracking-tight text-[#eef1f8] whitespace-nowrap">
            Configuration (config.ini)
          </h1>

          {doc && (
            <div className="flex items-center gap-1.5 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 py-1 max-w-md">
              <span
                className="font-mono-code truncate text-[11px] text-[#b4bdd4]"
                title={doc.path}
              >
                {doc.path || "config.ini"}
              </span>
              {!doc.exists && (
                <Badge variant="sky" className="shrink-0">
                  New file — will be created on save
                </Badge>
              )}
              <button
                type="button"
                disabled={!doc.path}
                onClick={() => void handleRevealFile()}
                title="Reveal config.ini in File Manager"
                className="shrink-0 rounded p-0.5 text-[#8b95b0] hover:text-[#eef1f8] disabled:opacity-40 cursor-pointer"
              >
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          )}

          {/* Form vs Raw INI toggle */}
          <div className="inline-flex rounded-md border border-[#282e3f] bg-[#0e1015] p-0.5">
            <button
              type="button"
              onClick={() => handleSwitchMode("form")}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer ${
                mode === "form"
                  ? "bg-[#1b1f2b] text-[#eef1f8]"
                  : "text-[#8b95b0] hover:text-[#eef1f8]"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#f59e0b]" />
              <span>Form</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode("raw")}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer ${
                mode === "raw"
                  ? "bg-[#1b1f2b] text-[#eef1f8]"
                  : "text-[#8b95b0] hover:text-[#eef1f8]"
              }`}
            >
              <Code2 className="h-3.5 w-3.5 text-[#38bdf8]" />
              <span>Raw INI</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isDirty && <Badge variant="amber">Unsaved changes</Badge>}

          {errorCount > 0 ? (
            <Badge variant="rose">
              <AlertCircle className="h-3 w-3" />
              <span>
                {errorCount} {errorCount === 1 ? "error" : "errors"}
                {warningCount > 0 ? ` · ${warningCount} warn` : ""}
              </span>
            </Badge>
          ) : warningCount > 0 ? (
            <Badge variant="amber">
              <AlertTriangle className="h-3 w-3" />
              <span>
                {warningCount} {warningCount === 1 ? "warning" : "warnings"}
              </span>
            </Badge>
          ) : (
            <Badge variant="emerald">
              <CheckCircle2 className="h-3 w-3" />
              <span>Valid</span>
            </Badge>
          )}

          <Button
            variant="secondary"
            size="md"
            disabled={loading || saving}
            onClick={handleReload}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Reload</span>
          </Button>

          <Button
            variant="primary"
            size="md"
            disabled={loading || saving}
            onClick={() => void handleSave()}
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "Saving..." : "Save config.ini"}</span>
          </Button>
        </div>
      </header>

      {loading && !doc ? (
        <div className="flex flex-1 items-center justify-center text-[13px] text-[#8b95b0]">
          Loading config.ini...
        </div>
      ) : mode === "form" ? (
        /* Form Mode */
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Section Navigator */}
          <aside className="w-64 shrink-0 border-r border-[#282e3f] bg-[#141720] flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {groupedNavSections.map((group) => {
                const GroupIcon = group.icon;
                return (
                  <div key={group.title} className="space-y-1">
                    <div className="px-2 pb-1 flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <GroupIcon className={`h-3.5 w-3.5 ${group.iconClass}`} />
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8b95b0]">
                          {group.title}
                        </span>
                      </div>
                      <span className="text-[11px] text-[#5c657e]">
                        {group.items.length}
                      </span>
                    </div>

                    {group.items.length === 0 ? (
                      <p className="px-2 py-1 text-[11px] text-[#5c657e] italic">
                        None configured
                      </p>
                    ) : (
                      <div className="space-y-0.5">
                        {group.items.map((sec) => {
                          const isActive =
                            activeSection?.name.toLowerCase() ===
                            sec.name.toLowerCase();
                          const overrideCount = Object.keys(sec.values).length;
                          const secIssues = issuesBySection.get(sec.name) ?? [];
                          const hasErrors = secIssues.some(
                            (i) => i.severity === "error"
                          );
                          const hasWarnings = secIssues.some(
                            (i) => i.severity !== "error"
                          );
                          const isMain = sec.name.toLowerCase() === "main";
                          const secMeta =
                            SECTION_KIND_META[sec.kind] ??
                            SECTION_KIND_META[SectionKind.KindPlatform];
                          const SecIcon = secMeta.icon;

                          return (
                            <div
                              key={sec.name}
                              className={`group flex items-center justify-between gap-1 rounded-md border px-2.5 py-1.5 transition-colors ${
                                isActive
                                  ? "border-[#f59e0b]/45 bg-[#1b1f2b] text-[#eef1f8]"
                                  : "border-transparent text-[#9aa4bd] hover:bg-[#1b1f2b]/60 hover:text-[#eef1f8]"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => setActiveSectionName(sec.name)}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                              >
                                <SecIcon
                                  className={`h-3.5 w-3.5 shrink-0 ${
                                    isActive
                                      ? "text-[#f59e0b]"
                                      : "text-[#6e7791] group-hover:text-[#9aa4bd]"
                                  }`}
                                />
                                <span className="font-mono-code truncate text-[12px] font-medium">
                                  [{sec.name}]
                                </span>
                              </button>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {hasErrors ? (
                                  <span
                                    className="h-2 w-2 rounded-full bg-[#f43f5e]"
                                    title="Section has validation errors"
                                  />
                                ) : hasWarnings ? (
                                  <span
                                    className="h-2 w-2 rounded-full bg-[#f59e0b]"
                                    title="Section has validation warnings"
                                  />
                                ) : null}

                                <span
                                  className={`font-mono-code rounded px-1.5 py-0.5 text-[10px] ${
                                    overrideCount > 0
                                      ? "bg-[#f59e0b]/15 text-[#fbbf24]"
                                      : "bg-[#0e1015] text-[#6e7791]"
                                  }`}
                                  title={`${overrideCount} configured key(s)`}
                                >
                                  {overrideCount}
                                </span>

                                {!isMain && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteSection(sec.name);
                                    }}
                                    title={`Delete [${sec.name}]`}
                                    className="rounded p-0.5 text-[#6e7791] opacity-0 group-hover:opacity-100 hover:bg-[#f43f5e]/15 hover:text-[#fb7185] transition-all cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <AddSectionPanel
              platforms={platforms}
              frontends={frontends}
              scrapers={scrapers}
              existingSectionNames={existingSectionNames}
              onAdd={handleAddSection}
            />
          </aside>

          {/* Right Settings Form */}
          <section className="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#0e1015]">
            {activeSection && (
              <>
                {/* Sticky sub-bar */}
                <div className="px-5 py-3 border-b border-[#282e3f] bg-[#141720]/50 space-y-2.5 shrink-0">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <ActiveSectionIcon className="h-4 w-4 text-[#f59e0b]" />
                      <h2 className="font-mono-code text-[15px] font-semibold text-[#eef1f8]">
                        [{activeSection.name}]
                      </h2>
                      {activeKindMeta && (
                        <Badge variant={activeKindMeta.badgeVariant}>
                          {activeKindMeta.label}
                        </Badge>
                      )}
                      {activeSectionIssues.length > 0 && (
                        <Badge
                          variant={
                            activeSectionIssues.some((i) => i.severity === "error")
                              ? "rose"
                              : "amber"
                          }
                        >
                          {activeSectionIssues.length}{" "}
                          {activeSectionIssues.length === 1 ? "issue" : "issues"}
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      {/* 3-way segmented view filter */}
                      <div
                        className="inline-flex items-center rounded-lg border border-[#282e3f] bg-[#0e1015] p-0.5"
                        role="group"
                        aria-label="Filter settings view"
                      >
                        {(
                          [
                            { id: "essentials", label: "Essentials" },
                            {
                              id: "configured",
                              label: "Configured",
                              count: configuredCount,
                            },
                            {
                              id: "all",
                              label: "All",
                              count: allApplicableCount,
                            },
                          ] as {
                            id: ViewFilter;
                            label: string;
                            count?: number;
                          }[]
                        ).map((pill) => {
                          const active = !isSearching && viewFilter === pill.id;
                          return (
                            <button
                              key={pill.id}
                              type="button"
                              onClick={() => setViewFilter(pill.id)}
                              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] transition-colors cursor-pointer ${
                                active
                                  ? "bg-[#1b1f2b] text-[#eef1f8] font-medium"
                                  : isSearching
                                  ? "text-[#5c657e] hover:text-[#9aa4bd]"
                                  : "text-[#8b95b0] hover:text-[#eef1f8]"
                              }`}
                            >
                              <span>{pill.label}</span>
                              {pill.count !== undefined && (
                                <span
                                  className={`font-mono-code rounded px-1 py-0.2 text-[10px] ${
                                    active
                                      ? "bg-[#f59e0b]/15 text-[#fbbf24]"
                                      : "bg-[#141720] text-[#6e7791]"
                                  }`}
                                >
                                  {pill.count}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      <div className="relative w-64">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6e7791]" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search settings or INI keys..."
                          spellCheck={false}
                          className="h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] pl-8 pr-7 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => setSearchQuery("")}
                            title="Clear search"
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6e7791] hover:text-[#eef1f8] cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {activeSection.kind === SectionKind.KindPlatform && (
                    <EffectivePathsBanner
                      platform={activeSection.name}
                      hasUnsavedChanges={isFormDirty}
                      refreshToken={pathsRefreshToken}
                      onNotifyError={(title, detail) =>
                        notify("error", title, detail)
                      }
                    />
                  )}
                </div>

                {/* Scrollable grouped key list */}
                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                  {sectionLevelIssues.length > 0 && (
                    <ValidationList issues={sectionLevelIssues} />
                  )}

                  {isSearching && (
                    <div className="flex items-center justify-between text-[11px] text-[#8b95b0] px-1">
                      <span>
                        Searching across all {allApplicableCount} applicable
                        settings in [{activeSection.name}]
                      </span>
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        className="text-[#fbbf24] hover:underline cursor-pointer"
                      >
                        Clear search
                      </button>
                    </div>
                  )}

                  {groupedSpecs.length === 0 && customKeys.length === 0 ? (
                    <EmptyState
                      icon={<SlidersHorizontal className="h-5 w-5" />}
                      title="No matching configuration keys"
                      description={
                        isSearching
                          ? `No settings or INI keys matched "${searchQuery}" in [${activeSection.name}].`
                          : viewFilter === "configured"
                          ? `No keys are currently configured in [${activeSection.name}]. Switch to Essentials or All to add overrides.`
                          : `No settings available for [${activeSection.name}].`
                      }
                      action={
                        (viewFilter === "configured" || isSearching) && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setViewFilter("essentials");
                              setSearchQuery("");
                            }}
                          >
                            {isSearching
                              ? "Clear search"
                              : "Show Essentials"}
                          </Button>
                        )
                      }
                    />
                  ) : (
                    <>
                      {groupedSpecs.map(
                        ({ group, specs, configuredInGroup }) => {
                          const meta = GROUP_META[group] ?? {
                            icon: Wrench,
                            accent: "text-[#8b95b0]",
                          };
                          const GroupIcon = meta.icon;
                          const isCollapsed =
                            !isSearching && collapsedGroups.has(group);

                          return (
                            <div
                              key={group}
                              className="rounded-xl border border-[#282e3f] bg-[#141720]/70 overflow-hidden"
                            >
                              <button
                                type="button"
                                onClick={() => toggleGroupCollapsed(group)}
                                className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-[#1b1f2b]/50 transition-colors cursor-pointer"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#282e3f] bg-[#1b1f2b]">
                                    <GroupIcon
                                      className={`h-3.5 w-3.5 ${meta.accent}`}
                                    />
                                  </span>
                                  <h3 className="text-[13px] font-semibold text-[#eef1f8] truncate">
                                    {group}
                                  </h3>
                                  <span className="font-mono-code text-[11px] text-[#6e7791]">
                                    {specs.length}
                                  </span>
                                  {configuredInGroup > 0 && (
                                    <Badge variant="amber">
                                      {configuredInGroup} set
                                    </Badge>
                                  )}
                                </div>

                                {isCollapsed ? (
                                  <ChevronRight className="h-4 w-4 shrink-0 text-[#8b95b0]" />
                                ) : (
                                  <ChevronDown className="h-4 w-4 shrink-0 text-[#8b95b0]" />
                                )}
                              </button>

                              {!isCollapsed && (
                                <div className="border-t border-[#282e3f]/70 divide-y divide-[#282e3f]/60">
                                  {specs.map((spec) => (
                                    <KeyRow
                                      key={spec.key}
                                      spec={spec}
                                      section={activeSection}
                                      mainValues={mainSection?.values ?? {}}
                                      scrapers={scrapers}
                                      issues={issuesByKey.get(spec.key) ?? []}
                                      onSetValue={handleSetKey}
                                      onClearValue={handleClearKey}
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        }
                      )}

                      {customKeys.length > 0 && (
                        <div className="rounded-xl border border-[#f59e0b]/35 bg-[#141720]/70 overflow-hidden">
                          <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                            <div className="flex items-center gap-2.5">
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#f59e0b]/35 bg-[#f59e0b]/10">
                                <Wrench className="h-3.5 w-3.5 text-[#fbbf24]" />
                              </span>
                              <h3 className="text-[13px] font-semibold text-[#fbbf24]">
                                Custom / Unrecognized Keys
                              </h3>
                              <Badge variant="amber">
                                {customKeys.length} set
                              </Badge>
                            </div>
                          </div>

                          <div className="border-t border-[#282e3f]/70 divide-y divide-[#282e3f]/60">
                            {customKeys.map((key) => (
                              <CustomKeyRow
                                key={key}
                                keyName={key}
                                value={activeSection.values[key] ?? ""}
                                issues={issuesByKey.get(key) ?? []}
                                onSetValue={handleSetKey}
                                onClearValue={handleClearKey}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      ) : (
        /* Raw INI Mode */
        <div className="flex-1 min-h-0 flex flex-col p-4 gap-3 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#282e3f] bg-[#141720] px-3 py-2 text-[12px] text-[#9aa4bd] shrink-0">
            <div className="flex items-center gap-2">
              <FileCode2 className="h-4 w-4 text-[#38bdf8] shrink-0" />
              <span>
                Saving in Raw INI mode writes this exact text to{" "}
                <code className="font-mono-code text-[#eef1f8]">
                  config.ini
                </code>{" "}
                and reloads parsed sections.
              </span>
            </div>
            {isFormDirty && (
              <Badge variant="amber">
                Note: Unsaved Form edits exist separately
              </Badge>
            )}
          </div>

          <textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            spellCheck={false}
            placeholder="[main]&#10;frontend=emulationstation"
            className="font-mono-code flex-1 min-h-0 w-full resize-none rounded-lg border border-[#282e3f] bg-[#141720] p-4 text-[12.5px] leading-relaxed text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none"
          />
        </div>
      )}
    </div>
  );
}
