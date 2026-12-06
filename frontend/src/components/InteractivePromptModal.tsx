import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Sparkles, XOctagon } from "lucide-react";
import type { MatchCandidate, Prompt } from "../lib/types";
import { Badge, Button } from "./ui";

export interface InteractivePromptModalProps {
  prompt: Prompt;
  onRespond: (response: string) => Promise<void>;
  onCancelJob: () => Promise<void>;
}

export function InteractivePromptModal({
  prompt,
  onRespond,
  onCancelJob,
}: InteractivePromptModalProps) {
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setSubmitting(false);
  }, [prompt.id]);

  const submitResponse = useCallback(
    async (value: string) => {
      if (submitting) return;
      setSubmitting(true);
      try {
        await onRespond(value);
      } catch {
        setSubmitting(false);
      }
    },
    [onRespond, submitting]
  );

  const handleCancelJob = useCallback(async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onCancelJob();
    } catch {
      setSubmitting(false);
    }
  }, [onCancelJob, submitting]);

  const candidates: MatchCandidate[] = prompt.candidates ?? [];

  useEffect(() => {
    if (prompt.kind !== "match") return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || submitting) return;

      if (e.key === "Enter") {
        e.preventDefault();
        void submitResponse("");
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        void submitResponse("-1");
        return;
      }

      if (e.key >= "1" && e.key <= "9") {
        const num = Number(e.key);
        const match = candidates.find((c) => c.index === num);
        if (match) {
          e.preventDefault();
          void submitResponse(String(match.index));
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [candidates, prompt.kind, submitResponse, submitting]);

  if (prompt.kind === "confirm") {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        aria-label="Skyscraper Confirmation"
      >
        <div className="w-full max-w-md rounded-xl border border-[#282e3f] bg-[#141720] shadow-2xl">
          <div className="flex items-center justify-between border-b border-[#282e3f] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-[#f59e0b]" />
              <h3 className="text-[14px] font-semibold text-[#eef1f8]">
                Skyscraper Confirmation
              </h3>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={handleCancelJob}
              className="inline-flex items-center gap-1 text-[12px] text-[#fb7185] hover:text-[#fda4af] disabled:opacity-50 cursor-pointer"
            >
              <XOctagon className="h-3.5 w-3.5" />
              <span>Stop Job</span>
            </button>
          </div>

          <div className="px-5 py-4">
            <p className="text-[13px] leading-relaxed text-[#eef1f8] whitespace-pre-wrap">
              {prompt.question}
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[#282e3f] bg-[#0e1015]/50 px-5 py-3 rounded-b-xl">
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => void submitResponse("n")}
            >
              No (n)
            </Button>
            <Button
              variant="primary"
              disabled={submitting}
              onClick={() => void submitResponse("y")}
            >
              Yes (y)
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Interactive Match Picker"
    >
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl border border-[#282e3f] bg-[#141720] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#282e3f] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-[#f59e0b]" />
              <h3 className="text-[15px] font-semibold text-[#eef1f8]">
                Interactive Match Picker
              </h3>
            </div>
            {prompt.compareTitle && (
              <div className="mt-1.5 flex items-center gap-2 text-[12px] text-[#8b95b0]">
                <span>Matching ROM:</span>
                <span className="font-mono-code truncate rounded border border-[#f59e0b]/30 bg-[#f59e0b]/10 px-2 py-0.5 text-[#fbbf24]">
                  {prompt.compareTitle}
                </span>
              </div>
            )}
            {prompt.question && (
              <p className="mt-1.5 text-[12px] text-[#9aa4bd]">
                {prompt.question}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={handleCancelJob}
            className="inline-flex shrink-0 items-center gap-1 text-[12px] text-[#fb7185] hover:text-[#fda4af] disabled:opacity-50 cursor-pointer"
          >
            <XOctagon className="h-3.5 w-3.5" />
            <span>Stop Job</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-2">
          {candidates.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#282e3f] bg-[#0e1015]/60 px-4 py-6 text-center text-[12px] text-[#8b95b0]">
              No candidate entries reported. Choose &ldquo;None of the above&rdquo;
              or accept Skyscraper&apos;s default.
            </div>
          ) : (
            candidates.map((candidate) => (
              <button
                key={`${candidate.index}-${candidate.title}`}
                type="button"
                disabled={submitting}
                onClick={() => void submitResponse(String(candidate.index))}
                className={`group w-full rounded-lg border p-3 text-left transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]/60 disabled:opacity-50 ${
                  candidate.suggested
                    ? "border-[#10b981]/45 bg-[#10b981]/8 hover:bg-[#10b981]/14"
                    : "border-[#282e3f] bg-[#1b1f2b]/70 hover:border-[#f59e0b]/50 hover:bg-[#1b1f2b]"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={`font-mono-code mt-0.5 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded px-1.5 text-[11px] font-semibold ${
                        candidate.suggested
                          ? "bg-[#10b981]/20 text-[#34d399] border border-[#10b981]/40"
                          : "bg-[#0e1015] text-[#b4bdd4] border border-[#282e3f] group-hover:border-[#f59e0b]/50 group-hover:text-[#fbbf24]"
                      }`}
                    >
                      {candidate.index}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold text-[#eef1f8] break-words">
                          {candidate.title}
                        </span>
                        {candidate.suggested && (
                          <Badge variant="emerald">
                            <CheckCircle2 className="h-3 w-3" />
                            <span>Skyscraper&apos;s choice</span>
                          </Badge>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {candidate.platform && (
                          <Badge variant="sky">{candidate.platform}</Badge>
                        )}
                        {candidate.releaseDate && (
                          <Badge variant="default">{candidate.releaseDate}</Badge>
                        )}
                        {candidate.publisher && (
                          <Badge variant="default">{candidate.publisher}</Badge>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#282e3f] bg-[#0e1015]/50 px-5 py-3 rounded-b-xl">
          <div className="text-[11px] text-[#7c859e]">
            Keys: <span className="font-mono-code text-[#b4bdd4]">1-9</span> pick,{" "}
            <span className="font-mono-code text-[#b4bdd4]">Enter</span> suggested,{" "}
            <span className="font-mono-code text-[#b4bdd4]">Esc</span> none
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => void submitResponse("-1")}
            >
              None of the above (-1)
            </Button>
            <Button
              variant="primary"
              disabled={submitting}
              onClick={() => void submitResponse("")}
            >
              Use Skyscraper&apos;s Choice (Enter)
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
