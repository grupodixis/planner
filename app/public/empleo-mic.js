/* AudioWorklet del micrófono de la entrevista por voz: trozos de ~100 ms en PCM 16 bits al hilo principal */
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.n = 0; this.max = Math.round(sampleRate / 10); }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      this.buf.push(new Float32Array(ch)); this.n += ch.length;
      if (this.n >= this.max) {
        const out = new Int16Array(this.n); let o = 0; let pico = 0;
        for (const b of this.buf) for (let i = 0; i < b.length; i++) { const s = Math.max(-1, Math.min(1, b[i])); out[o++] = s < 0 ? s * 0x8000 : s * 0x7fff; pico = Math.max(pico, Math.abs(s)); }
        this.port.postMessage({ pcm: out.buffer, pico }, [out.buffer]);
        this.buf = []; this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('empleo-mic', Mic);
