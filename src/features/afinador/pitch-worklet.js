class PitchDetectorProcessor extends AudioWorkletProcessor {
  constructor(){
    super();
    this.N = 8192;
    this.minF = 40;
    this.maxF = 2000;
    this.sampleRate_ = sampleRate;
    this.buf = new Float32Array(this.N);
    this.off = 0;
    this.hann = this.buildHann(this.N);
  }
  buildHann(N){
    const w = new Float32Array(N);
    for (let i=0;i<N;i++){ w[i] = 0.5*(1-Math.cos(2*Math.PI*i/(N-1))); }
    return w;
  }
  process(inputs){
    const ch = inputs[0];
    if (!ch || !ch[0]) return true;
    const input = ch[0];
    const L = input.length;
    // accumulate into circular buffer
    if (L >= this.N){
      this.buf.set(input.subarray(L - this.N));
      this.off = 0;
      this.detectAndPost();
      return true;
    }
    if (this.off + L <= this.N){
      this.buf.set(input, this.off);
      this.off += L;
    } else {
      const first = this.N - this.off;
      this.buf.set(input.subarray(0, first), this.off);
      this.buf.set(input.subarray(first), 0);
      this.off = L - first;
    }
    // run detection roughly every ~N/4 new samples
    if (this.off % 2048 < 128){ this.detectAndPost(); }
    return true;
  }
  detectAndPost(){
    const frame = this.buf;
    // quick RMS
    let sum=0, maxAbs=0;
    for (let i=0;i<frame.length;i++){ const v = frame[i]*this.hann[i]; sum += v*v; if (Math.abs(v)>maxAbs) maxAbs=Math.abs(v); }
    const rms = Math.sqrt(sum / frame.length);
    const det = this.detectPitch(frame, this.sampleRate_, this.minF, this.maxF, rms);
    if (det) { this.port.postMessage(det); }
  }
  detectPitch(buf, sr, minF, maxF, rms){
    const minLag = Math.floor(sr / maxF);
    const maxLag = Math.floor(sr / Math.max(1, minF));
    const diff = new Float32Array(maxLag+1);
    const cmndf = new Float32Array(maxLag+1);

    for (let tau=0;tau<=maxLag;tau++){ diff[tau]=0; }
    for (let tau=1; tau<=maxLag; tau++){
      let d=0;
      for (let i=0;i<buf.length - tau;i++){
        const v = buf[i]-buf[i+tau];
        d += v*v;
      }
      diff[tau]=d;
    }
    cmndf[0]=1;
    let run=0;
    for (let tau=1; tau<=maxLag; tau++){
      run += diff[tau];
      cmndf[tau] = diff[tau]*tau/(run||1);
    }
    const base = 0.9;
    const adj = base - 0.12 * Math.tanh((rms - 0.02)*40);
    const thresh = Math.max(0.6, Math.min(0.97, adj));
    let tau=-1;
    for (let t=minLag; t<=maxLag; t++){
      if (cmndf[t] < thresh){
        if (t+1<=maxLag && cmndf[t] < cmndf[t+1]){ tau=t; break; }
      }
    }
    if (tau === -1){
      let minVal=Infinity, minIdx=-1;
      for (let t=minLag;t<=maxLag;t++){ if (cmndf[t]<minVal){ minVal=cmndf[t]; minIdx=t; } }
      tau = minIdx;
    }
    const prev = Math.max(minLag, tau-1);
    const next = Math.min(maxLag, tau+1);
    const a = cmndf[prev], b = cmndf[tau], c = cmndf[next];
    const denom = (a - 2*b + c);
    const shift = denom !== 0 ? 0.5 * (a - c) / denom : 0;
    const tauRef = Math.max(minLag, Math.min(maxLag, tau + shift));
    let freq = sr / tauRef;

    // anti-octava
    const tau2 = Math.round(tauRef/2);
    if (tau2 >= minLag && tau2 <= maxLag){
      if (cmndf[tau2] + 0.02 < cmndf[Math.round(tauRef)]) { freq = sr / tau2; }
    }
    const confidence = 1 - cmndf[Math.round(tauRef)];
    if (!isFinite(freq) || freq<=0) return null;
    return { freq, confidence, rms };
  }
}
registerProcessor('pitch-detector', PitchDetectorProcessor);
