export type Speaker = "agent" | "caller";

export interface Turn {
  speaker: Speaker;
  text: string;
  /** Milliseconds from the start of the call to the first word of this turn. */
  startedMs: number;
}

/**
 * The Live API streams transcription a few words at a time. This folds those chunks into turns:
 * same speaker -> extend the last turn, different speaker -> start a new one. Returns a new array
 * (or the same one if nothing changed) so it can be used directly as React state.
 */
export function appendTranscript(turns: Turn[], speaker: Speaker, chunk: string, atMs: number): Turn[] {
  if (!chunk) return turns;
  const last = turns[turns.length - 1];
  if (last && last.speaker === speaker) {
    return [...turns.slice(0, -1), { ...last, text: last.text + chunk }];
  }
  const text = chunk.trimStart();
  if (!text) return turns;
  return [...turns, { speaker, text, startedMs: Math.max(0, Math.round(atMs)) }];
}
