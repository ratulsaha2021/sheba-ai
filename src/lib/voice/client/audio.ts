import { INPUT_SAMPLE_RATE } from "../config";
import { chunkRms, EchoGate } from "./echo-gate";
import { base64ToFloat32, int16ToBase64, sampleRateFromMime } from "./pcm";

const CHUNK_SAMPLES = 1600; // 100 ms at 16 kHz: small enough for low latency, large enough to be cheap
/** Chrome, Edge and Firefox record WebM/Opus; Safari only records MP4/AAC. */
const RECORDING_FORMATS = [
  { recorderType: "audio/webm;codecs=opus", fileType: "audio/webm" },
  { recorderType: "audio/mp4", fileType: "audio/mp4" },
] as const;

/**
 * All Web Audio for one call, in a single AudioContext:
 *
 *   microphone -> worklet (16 kHz PCM chunks) -> onChunk -> Live API
 *   Live API   -> play()  -> speakers
 *   microphone + agent audio -> MediaRecorder (the call recording)
 *
 * Both sides also feed analysers, which drive the voice visualisation.
 */
export class CallAudio {
  private readonly ctx: AudioContext;
  private readonly agentBus: GainNode;
  private readonly micAnalyser: AnalyserNode;
  private readonly agentAnalyser: AnalyserNode;
  private readonly recordingBus: MediaStreamAudioDestinationNode;
  private readonly playing = new Set<AudioBufferSourceNode>();
  private readonly gate = new EchoGate();
  private readonly levelBuffer: Uint8Array<ArrayBuffer>;
  private recorder: MediaRecorder | null = null;
  private recorded: Blob[] = [];
  /** File type of the recording this browser makes, or null if it cannot record. */
  recordingType: "audio/webm" | "audio/mp4" | null = null;
  private nextStart = 0;
  private lastActive = 0;
  muted = false;

  private constructor(
    ctx: AudioContext,
    private readonly stream: MediaStream,
  ) {
    this.ctx = ctx;
    this.agentBus = ctx.createGain();
    this.micAnalyser = ctx.createAnalyser();
    this.agentAnalyser = ctx.createAnalyser();
    this.micAnalyser.fftSize = this.agentAnalyser.fftSize = 256;
    this.levelBuffer = new Uint8Array(this.micAnalyser.fftSize);
    this.recordingBus = ctx.createMediaStreamDestination();
    this.agentBus.connect(ctx.destination);
    this.agentBus.connect(this.agentAnalyser);
    this.agentBus.connect(this.recordingBus);
  }

  /** Must be called from a user gesture (the button click) so the browser allows audio. */
  static async start(stream: MediaStream, onChunk: (base64Pcm: string) => void): Promise<CallAudio> {
    const ctx = new AudioContext({ latencyHint: "interactive" });
    await ctx.resume();
    await ctx.audioWorklet.addModule("/worklets/pcm-capture.js");
    const audio = new CallAudio(ctx, stream);

    const mic = ctx.createMediaStreamSource(stream);
    const capture = new AudioWorkletNode(ctx, "pcm-capture", {
      numberOfOutputs: 0,
      processorOptions: { targetRate: INPUT_SAMPLE_RATE, chunkSamples: CHUNK_SAMPLES },
    });
    capture.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      if (audio.muted) return;
      const samples = new Int16Array(event.data);
      // While the agent is talking, her own voice coming back through the speakers must not reach
      // the model. Blocked chunks are sent as silence so the audio clock stays continuous.
      const pass = audio.gate.allow(chunkRms(samples), audio.playing.size > 0, performance.now());
      onChunk(int16ToBase64(pass ? samples : new Int16Array(samples.length)));
    };
    mic.connect(capture);
    mic.connect(audio.micAnalyser);
    mic.connect(audio.recordingBus);

    const format = typeof MediaRecorder === "undefined" ? undefined : RECORDING_FORMATS.find((f) => MediaRecorder.isTypeSupported(f.recorderType));
    if (format) {
      audio.recordingType = format.fileType;
      audio.recorder = new MediaRecorder(audio.recordingBus.stream, { mimeType: format.recorderType, audioBitsPerSecond: 32_000 });
      audio.recorder.ondataavailable = (event) => {
        if (event.data.size) audio.recorded.push(event.data);
      };
      audio.recorder.start(1000);
    }
    return audio;
  }

  /** Queues a chunk of agent speech to play right after the previous one, with no gap. */
  play(base64Pcm: string, mime: string | undefined): void {
    const samples = base64ToFloat32(base64Pcm);
    if (!samples.length) return;
    const buffer = this.ctx.createBuffer(1, samples.length, sampleRateFromMime(mime));
    buffer.copyToChannel(samples, 0);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.agentBus);
    const startAt = Math.max(this.nextStart, this.ctx.currentTime + 0.02);
    source.start(startAt);
    this.nextStart = startAt + buffer.duration;
    this.playing.add(source);
    source.onended = () => {
      this.playing.delete(source);
      this.lastActive = performance.now();
    };
  }

  /** Barge-in: the caller started talking, so drop everything the agent still had queued. */
  interrupt(): void {
    for (const source of this.playing) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // already stopped
      }
    }
    this.playing.clear();
    this.nextStart = 0;
    this.lastActive = performance.now();
  }

  /** True once the agent has been silent for `quietMs` (used to hang up after the goodbye). */
  agentQuietFor(quietMs: number): boolean {
    return this.playing.size === 0 && performance.now() - this.lastActive >= quietMs;
  }

  /** Current loudness of each side, 0..1, for the visualisation. */
  levels(): { mic: number; agent: number } {
    return { mic: this.rms(this.micAnalyser), agent: this.rms(this.agentAnalyser) };
  }

  private rms(analyser: AnalyserNode): number {
    analyser.getByteTimeDomainData(this.levelBuffer);
    let sum = 0;
    for (const value of this.levelBuffer) {
      const centered = (value - 128) / 128;
      sum += centered * centered;
    }
    return Math.min(1, Math.sqrt(sum / this.levelBuffer.length) * 3);
  }

  /** Stops everything and returns the recording, if the browser could make one. */
  async stop(): Promise<Blob | null> {
    this.interrupt();
    this.stream.getTracks().forEach((track) => track.stop());
    let recording: Blob | null = null;
    const recorder = this.recorder;
    if (recorder && recorder.state !== "inactive") {
      await new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
        recorder.stop();
      });
      if (this.recorded.length && this.recordingType) recording = new Blob(this.recorded, { type: this.recordingType });
    }
    await this.ctx.close().catch(() => {});
    return recording;
  }
}
