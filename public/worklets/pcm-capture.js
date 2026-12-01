/**
 * Runs on the audio thread. Takes microphone audio at the device rate (usually 48 kHz), averages
 * it down to the target rate (16 kHz for the Live API) and posts 16-bit PCM chunks to the page.
 * Averaging each group of input samples is a cheap low-pass filter, which is enough for speech.
 */
class PcmCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { targetRate, chunkSamples } = options.processorOptions;
    this.ratio = sampleRate / targetRate;
    this.out = new Int16Array(chunkSamples);
    this.filled = 0;
    this.position = 0;
    this.sum = 0;
    this.count = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      this.sum += channel[i];
      this.count++;
      this.position++;
      if (this.position >= this.ratio) {
        this.position -= this.ratio;
        const sample = Math.max(-1, Math.min(1, this.sum / this.count));
        this.out[this.filled++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
        this.sum = 0;
        this.count = 0;
        if (this.filled === this.out.length) {
          const chunk = this.out.slice();
          this.port.postMessage(chunk.buffer, [chunk.buffer]);
          this.filled = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("pcm-capture", PcmCapture);
