export {
  ArtworkService,
  CacheService,
  ConfigService,
  DiscoveryService,
  RunnerService,
  SystemService,
} from "../../bindings/github.com/bobbyrc/merdeka/services/index.js";

export {
  RunnerBatch,
  RunnerFinished,
  RunnerLog,
  RunnerProgress,
  RunnerPrompt,
  RunnerPromptCleared,
} from "../../bindings/events/index.js";

export function cacheMediaUrl(
  platform: string,
  relPath: string,
  cacheBust?: number
): string {
  const encodedRel = relPath
    .replace(/^\/+/, "")
    .split("/")
    .filter((seg) => seg.length > 0)
    .map(encodeURIComponent)
    .join("/");
  const base = `/media/cache/${encodeURIComponent(platform)}/${encodedRel}`;
  return cacheBust ? `${base}?v=${cacheBust}` : base;
}

export function resourceMediaUrl(relPath: string): string {
  const encodedRel = relPath
    .replace(/^\/+/, "")
    .split("/")
    .filter((seg) => seg.length > 0)
    .map(encodeURIComponent)
    .join("/");
  return `/media/resource/${encodedRel}`;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message || err.name;
  }
  if (typeof err === "string") {
    return err;
  }
  if (err && typeof err === "object") {
    const record = err as Record<string, unknown>;
    if (typeof record.message === "string" && record.message.trim() !== "") {
      return record.message;
    }
    if (typeof record.error === "string" && record.error.trim() !== "") {
      return record.error;
    }
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err ?? "Unknown error");
}
