export function downsampleToPcm24k(input: Float32Array, inputSampleRate: number): Int16Array {
  const targetRate = 24000;
  const ratio = inputSampleRate / targetRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    const sample = count > 0 ? sum / count : input[Math.min(input.length - 1, start)] ?? 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

export function voiceWsUrl(mode: "note" | "call"): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/ws/voice?mode=${mode}`;
}

export class PcmStreamPlayer {
  private ctx: AudioContext | null = null;
  private nextTime = 0;
  private sources = new Set<AudioBufferSourceNode>();

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === "closed") {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  prime(): void {
    this.ensureContext();
  }

  playTone(kind: "connect" | "disconnect"): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const notes = kind === "connect" ? [523.25, 783.99] : [587.33, 392.0];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.09);
        gain.gain.setValueAtTime(0.001, now + idx * 0.09);
        gain.gain.linearRampToValueAtTime(0.11, now + idx * 0.09 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + idx * 0.09 + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.15);
      });
    } catch { /* ignore */ }
  }

  enqueueBase64Pcm(base64: string, sampleRate = 24000): void {
    const ctx = this.ensureContext();
    const bin = atob(base64);
    const byteLen = bin.length - (bin.length % 2);
    if (byteLen <= 0) return;
    const bytes = new Uint8Array(byteLen);
    for (let i = 0; i < byteLen; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    const view = new DataView(bytes.buffer);
    const sampleCount = byteLen / 2;
    const audioBuf = ctx.createBuffer(1, sampleCount, sampleRate);
    const channel = audioBuf.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      channel[i] = view.getInt16(i * 2, true) / 0x8000;
    }

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(ctx.destination);
    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextTime);
    this.nextTime = startAt + audioBuf.duration;
    this.sources.add(src);
    src.onended = () => {
      this.sources.delete(src);
    };
    src.start(startAt);
  }

  stop(): void {
    for (const src of this.sources) {
      try {
        src.stop();
        src.disconnect();
      } catch { /* ignore */ }
    }
    this.sources.clear();
    if (this.ctx && this.ctx.state !== "closed") {
      this.nextTime = this.ctx.currentTime;
    } else {
      this.nextTime = 0;
    }
  }

  close(): void {
    this.stop();
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}
