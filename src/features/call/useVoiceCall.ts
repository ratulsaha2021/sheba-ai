"use client";

import { GoogleGenAI, type LiveServerMessage, type Session } from "@google/genai";
import { useCallback, useEffect, useRef, useState } from "react";
import { CallAudio } from "@/lib/voice/client/audio";
import { classifyMicError, classifySessionFailure, type CallError } from "@/lib/voice/client/errors";
import { callClock } from "@/lib/voice/client/limits";
import { appendTranscript, type Turn } from "@/lib/voice/client/transcript";
import { CALL_START_SIGNAL, INPUT_SAMPLE_RATE } from "@/lib/voice/config";

export type CallStatus = "idle" | "connecting" | "live" | "ending" | "ended" | "error";
type EndReason = "caller_hangup" | "agent_ended" | "error" | "timeout";

export interface CallResult {
  status: string;
  outcome: string | null;
}

interface ActiveCall {
  callId: string;
  callToken: string;
  session: Session | null;
  audio: CallAudio | null;
  stream: MediaStream | null;
  startedAt: number;
  turns: Turn[];
  ending: boolean;
}

const QUIET_BEFORE_HANGUP_MS = 600;
const MAX_WAIT_FOR_GOODBYE_MS = 12_000;

/**
 * One browser voice call, start to finish:
 *   mic permission -> POST /api/voice/session -> Live API session (audio both ways)
 *   -> tool calls relayed to the server -> on hang-up: recording upload + POST finalize.
 */
export function useVoiceCall() {
  const [status, setStatus] = useState<CallStatus>("idle");
  const [error, setError] = useState<CallError | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [muted, setMuted] = useState(false);
  const [result, setResult] = useState<CallResult | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const callRef = useRef<ActiveCall | null>(null);

  const post = useCallback((call: ActiveCall, path: string, body: unknown) => {
    return fetch(`/api/calls/${call.callId}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-call-token": call.callToken },
      body: JSON.stringify(body),
      keepalive: true,
    });
  }, []);

  /** Ends the call from either side and files it. Safe to call more than once. */
  const finish = useCallback(
    async (reason: EndReason, problem: CallError | null = null) => {
      const call = callRef.current;
      if (!call || call.ending) return;
      call.ending = true;
      setStatus("ending");

      try {
        call.session?.close();
      } catch {
        // socket already closed
      }
      const recordingType = call.audio?.recordingType ?? null;
      const recording = (await call.audio?.stop().catch(() => null)) ?? null;
      call.stream?.getTracks().forEach((track) => track.stop());

      let hasRecording = false;
      if (recording && recording.size > 0) {
        try {
          const { signedUrl } = await (await post(call, "recording", { mimeType: recordingType })).json();
          const upload = await fetch(signedUrl, { method: "PUT", headers: { "content-type": recording.type }, body: recording });
          hasRecording = upload.ok;
        } catch {
          // The call is still filed without its recording.
        }
      }

      try {
        const response = await post(call, "finalize", { endReason: reason, hasRecording, turns: call.turns });
        if (response.ok) setResult(await response.json());
      } catch {
        // Nothing more the browser can do; the call row stays "in_progress" for staff to see.
      }

      callRef.current = null;
      if (problem) {
        setError(problem);
        setStatus("error");
      } else {
        setStatus("ended");
      }
    },
    [post],
  );

  const handleMessage = useCallback(
    (call: ActiveCall, message: LiveServerMessage) => {
      const content = message.serverContent;
      if (content?.interrupted) call.audio?.interrupt();

      for (const part of content?.modelTurn?.parts ?? []) {
        if (part.inlineData?.data) call.audio?.play(part.inlineData.data, part.inlineData.mimeType);
      }

      const now = performance.now() - call.startedAt;
      const heard = content?.inputTranscription?.text;
      const spoken = content?.outputTranscription?.text;
      if (heard) call.turns = appendTranscript(call.turns, "caller", heard, now);
      if (spoken) call.turns = appendTranscript(call.turns, "agent", spoken, now);
      if (heard || spoken) setTurns(call.turns);

      for (const fn of message.toolCall?.functionCalls ?? []) {
        const name = fn.name ?? "";
        void post(call, "tool", { name, args: fn.args ?? {} })
          .then((response) => response.json())
          .catch(() => ({ ok: false, error: "network_error", say: "সিস্টেমে একটু সমস্যা হচ্ছে। ক্ষমা চেয়ে আবার চেষ্টা করো।" }))
          .then((toolResult) => {
            if (call.ending) return;
            call.session?.sendToolResponse({ functionResponses: [{ id: fn.id, name, response: toolResult }] });
            if (name === "end_call") {
              // Let the goodbye finish playing, then hang up.
              const deadline = performance.now() + MAX_WAIT_FOR_GOODBYE_MS;
              const timer = setInterval(() => {
                if (call.ending) return clearInterval(timer);
                if (call.audio?.agentQuietFor(QUIET_BEFORE_HANGUP_MS) || performance.now() > deadline) {
                  clearInterval(timer);
                  void finish("agent_ended");
                }
              }, 150);
            }
          });
      }
    },
    [finish, post],
  );

  const start = useCallback(async () => {
    if (callRef.current) return;
    setError(null);
    setResult(null);
    setTurns([]);
    setMuted(false);
    setStatus("connecting");

    const fail = (problem: CallError, stream?: MediaStream) => {
      stream?.getTracks().forEach((track) => track.stop());
      callRef.current = null;
      setError(problem);
      setStatus("error");
    };

    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined") return fail("unsupported");

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch (err) {
      return fail(classifyMicError(err));
    }

    let sessionInfo: { callId: string; callToken: string; token: string; model: string };
    try {
      const response = await fetch("/api/voice/session", { method: "POST" });
      if (!response.ok) {
        const code = await response.json().then((b: { error?: string }) => b.error).catch(() => undefined);
        return fail(classifySessionFailure(response.status, code), stream);
      }
      sessionInfo = await response.json();
    } catch {
      return fail("unavailable", stream);
    }

    const call: ActiveCall = {
      callId: sessionInfo.callId,
      callToken: sessionInfo.callToken,
      session: null,
      audio: null,
      stream,
      startedAt: performance.now(),
      turns: [],
      ending: false,
    };
    callRef.current = call;

    try {
      call.audio = await CallAudio.start(stream, (base64Pcm) => {
        if (call.session && !call.ending) {
          call.session.sendRealtimeInput({ audio: { data: base64Pcm, mimeType: `audio/pcm;rate=${INPUT_SAMPLE_RATE}` } });
        }
      });

      // The browser holds only the short-lived token; model, voice, prompt and tools are locked into it.
      const ai = new GoogleGenAI({ apiKey: sessionInfo.token, httpOptions: { apiVersion: "v1beta" } });
      call.session = await ai.live.connect({
        model: sessionInfo.model,
        callbacks: {
          onmessage: (message) => handleMessage(call, message),
          onerror: () => void finish("error", "connection_lost"),
          onclose: () => {
            if (!call.ending) void finish("error", "connection_lost");
          },
        },
      });
    } catch {
      return void finish("error", "unavailable");
    }

    call.startedAt = performance.now();
    setStartedAt(Date.now());
    setStatus("live");
    // The line is open: cue the receptionist to greet first, like a real phone call.
    call.session.sendRealtimeInput({ text: CALL_START_SIGNAL });
  }, [finish, handleMessage]);

  const hangUp = useCallback(() => void finish("caller_hangup"), [finish]);

  const toggleMute = useCallback(() => {
    setMuted((current) => {
      const next = !current;
      if (callRef.current?.audio) callRef.current.audio.muted = next;
      return next;
    });
  }, []);

  /** Loudness of each side (0..1) for the visualisation; zeros when no call is live. */
  const levels = useCallback(() => callRef.current?.audio?.levels() ?? { mic: 0, agent: 0 }, []);

  // Leaving the page mid-call still files the call.
  useEffect(() => {
    // The page is going away and will not wait for a recording upload, so file the call right
    // now with what we have. keepalive lets the request outlive the page.
    const onLeave = () => {
      const call = callRef.current;
      if (!call || call.ending) return;
      call.ending = true;
      try {
        call.session?.close();
      } catch {
        // already closed
      }
      call.stream?.getTracks().forEach((track) => track.stop());
      void post(call, "finalize", { endReason: "caller_hangup", hasRecording: false, turns: call.turns });
    };
    window.addEventListener("pagehide", onLeave);
    return () => {
      window.removeEventListener("pagehide", onLeave);
      void finish("caller_hangup");
    };
  }, [finish, post]);

  // The voice session has a hard 15-minute limit: count down in the last minute, then hang up
  // and file the call cleanly just before the provider would drop it.
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  useEffect(() => {
    if (status !== "live" || !startedAt) return;
    const timer = setInterval(() => {
      const clock = callClock(startedAt, Date.now());
      setSecondsLeft(clock.warn ? clock.secondsLeft : null);
      if (clock.hangUp) void finish("timeout");
    }, 1000);
    return () => clearInterval(timer);
  }, [status, startedAt, finish]);

  return { status, error, turns, muted, result, startedAt, secondsLeft: status === "live" ? secondsLeft : null, start, hangUp, toggleMute, levels };
}
