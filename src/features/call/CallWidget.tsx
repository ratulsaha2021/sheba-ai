"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/features/i18n/LanguageProvider";
import { useVoiceCall } from "./useVoiceCall";
import { VoiceOrb } from "./VoiceOrb";

function useElapsed(startedAt: number | null, running: boolean) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!startedAt || !running) return;
    const update = () => setSeconds(Math.floor((Date.now() - startedAt) / 1000));
    update();
    const timer = setInterval(update, 500);
    return () => clearInterval(timer);
  }, [startedAt, running]);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

const PhoneIcon = ({ className = "" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z" />
  </svg>
);

/** The hero's live demo: the 3D orb, the "Talk to our Bangla caller" button and the call itself. */
export function CallWidget() {
  const { t } = useLanguage();
  const call = useVoiceCall();
  const { status, error, turns, muted, result } = call;
  const elapsed = useElapsed(call.startedAt, status === "live");
  const transcriptRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: "smooth" });
  }, [turns]);

  const inCall = status === "connecting" || status === "live" || status === "ending";
  const outcome = result?.outcome && result.outcome in t.call.outcome ? t.call.outcome[result.outcome as keyof typeof t.call.outcome] : null;

  return (
    <div className="flex w-full flex-col items-center">
      <div className="relative aspect-square w-full max-w-[26rem]">
        <div className="orb-glow absolute inset-[12%] rounded-full" aria-hidden="true" />
        <VoiceOrb levels={call.levels} active={status === "live"} className="absolute inset-0" />
      </div>

      <div className="-mt-4 flex min-h-[9.5rem] w-full max-w-md flex-col items-center gap-3">
        {!inCall && (
          <>
            <button type="button" onClick={() => void call.start()} className="btn-primary group text-base">
              <PhoneIcon className="h-5 w-5 transition-transform group-hover:-rotate-12" />
              {status === "ended" || status === "error" ? t.call.again : t.call.start}
            </button>
            <p className="text-center text-sm text-muted">{t.call.micHint}</p>
            <p className="max-w-sm text-center text-xs text-muted/80">{t.call.privacy}</p>
          </>
        )}

        {inCall && (
          <>
            <div className="flex items-center gap-3 rounded-full border border-line bg-white px-4 py-2 text-sm shadow-sm" role="status" aria-live="polite">
              <span className={`h-2.5 w-2.5 rounded-full ${status === "live" ? "animate-pulse bg-emerald-500" : "bg-amber-400"}`} />
              <span className="font-medium">
                {status === "connecting" ? t.call.connecting : status === "ending" ? t.call.ending : t.call.live}
              </span>
              {status === "live" && <span className="tabular-nums text-muted">{elapsed}</span>}
            </div>
            {call.secondsLeft !== null && (
              <p className="text-sm text-amber-800" role="status">
                {t.call.endsIn.replace("{s}", String(call.secondsLeft))}
              </p>
            )}
            {status === "live" && (
              <div className="flex gap-2">
                <button type="button" onClick={call.toggleMute} className="btn-secondary" aria-pressed={muted}>
                  {muted ? t.call.unmute : t.call.mute}
                </button>
                <button type="button" onClick={call.hangUp} className="btn-danger">
                  <PhoneIcon className="h-4 w-4 rotate-[135deg]" />
                  {t.call.hangUp}
                </button>
              </div>
            )}
          </>
        )}

        {status === "error" && error && (
          <p role="alert" className="max-w-sm rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-center text-sm text-red-800">
            {t.call.errors[error]}
          </p>
        )}
      </div>

      {(inCall || turns.length > 0) && (
        <section className="mt-2 w-full max-w-md rounded-3xl border border-line bg-white/90 p-4 shadow-sm backdrop-blur" aria-label={t.call.transcript}>
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-muted">{t.call.transcript}</h3>
          <div ref={transcriptRef} className="flex max-h-56 flex-col gap-2 overflow-y-auto pr-1">
            {turns.length === 0 && <p className="py-3 text-center text-sm text-muted">{t.call.listening}</p>}
            {turns.map((turn, i) => (
              <div key={i} className={`flex flex-col ${turn.speaker === "caller" ? "items-end" : "items-start"}`}>
                <span className="mb-0.5 text-[11px] text-muted">{turn.speaker === "caller" ? t.call.you : t.call.agent}</span>
                <p className={`max-w-[88%] rounded-2xl px-3 py-2 font-bangla text-[15px] leading-relaxed ${turn.speaker === "caller" ? "bg-ink text-white" : "bg-surface text-ink"}`}>
                  {turn.text}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {(status === "ended" || (status === "error" && result)) && result && (
        <div className="mt-3 w-full max-w-md rounded-3xl border border-emerald-200 bg-emerald-50 p-4 text-sm">
          <p className="font-medium text-emerald-900">
            {t.call.savedTitle}
            {outcome ? ` · ${outcome}` : ""}
          </p>
          <p className="mt-1 text-emerald-800">{t.call.savedBody}</p>
          <Link href="/portal" className="mt-3 inline-flex font-medium text-emerald-900 underline underline-offset-4">
            {t.call.openPortal} →
          </Link>
        </div>
      )}
    </div>
  );
}
