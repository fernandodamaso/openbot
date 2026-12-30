const BATCH_SAMPLES = 1_024;

class VoiceTapProcessor extends AudioWorkletProcessor {
  #batch = new Float32Array(BATCH_SAMPLES);
  #filled = 0;

  constructor() {
    super();
    this.port.onmessage = () => {
      if (this.#filled > 0) {
        const tail = this.#batch.slice(0, this.#filled);
        this.port.postMessage(tail, [tail.buffer]);
        this.#filled = 0;
      }
      this.port.postMessage(null);
    };
  }

  process([input]) {
    const samples = input?.[0];
    if (!samples) return true;
    this.#batch.set(samples, this.#filled);
    this.#filled += samples.length;
    if (this.#filled === BATCH_SAMPLES) {
      this.port.postMessage(this.#batch, [this.#batch.buffer]);
      this.#batch = new Float32Array(BATCH_SAMPLES);
      this.#filled = 0;
    }
    return true;
  }
}

registerProcessor("openbot-voice-tap", VoiceTapProcessor);
