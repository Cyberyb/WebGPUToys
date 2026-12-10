export class FabricAudioEngine {
    ctx = null;
    noiseBuffer = null;
    tensionGain = null;
    tensionFilter = null;
    toolGain = null;
    toolFilter = null;
    enabled = true;
    lastRipTime = 0;
    setEnabled(on) {
        this.enabled = on;
        if (!on && this.ctx) {
            this.tensionGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
            this.toolGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
        }
    }
    unlock() {
        if (!this.enabled)
            return;
        if (!this.ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx)
                return;
            this.ctx = new AudioCtx();
            this.initGraph();
        }
        if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => { });
        }
    }
    initGraph() {
        const ctx = this.ctx;
        // Create 2 seconds of smooth pink-ish fabric noise
        const length = ctx.sampleRate * 2;
        const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        let b0 = 0, b1 = 0, b2 = 0;
        for (let i = 0; i < length; i++) {
            const white = Math.random() * 2 - 1;
            b0 = 0.997 * b0 + white * 0.029;
            b1 = 0.985 * b1 + white * 0.032;
            b2 = 0.950 * b2 + white * 0.048;
            data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.18) * 1.6));
        }
        this.noiseBuffer = buffer;
        // Continuous fabric tension / rustle channel
        const tensionSrc = ctx.createBufferSource();
        tensionSrc.buffer = buffer;
        tensionSrc.loop = true;
        const tFilter = ctx.createBiquadFilter();
        tFilter.type = 'bandpass';
        tFilter.frequency.value = 1100;
        tFilter.Q.value = 2.6;
        const tGain = ctx.createGain();
        tGain.gain.value = 0;
        tensionSrc.connect(tFilter);
        tFilter.connect(tGain);
        tGain.connect(ctx.destination);
        tensionSrc.start();
        this.tensionFilter = tFilter;
        this.tensionGain = tGain;
        // Continuous tool channel (wind whoosh / mist spray / ember crackle)
        const toolSrc = ctx.createBufferSource();
        toolSrc.buffer = buffer;
        toolSrc.loop = true;
        const toolF = ctx.createBiquadFilter();
        toolF.type = 'bandpass';
        toolF.frequency.value = 600;
        toolF.Q.value = 1.4;
        const toolG = ctx.createGain();
        toolG.gain.value = 0;
        toolSrc.connect(toolF);
        toolF.connect(toolG);
        toolG.connect(ctx.destination);
        toolSrc.start();
        this.toolFilter = toolF;
        this.toolGain = toolG;
    }
    triggerRipBurst(intensity, crispness) {
        if (!this.ctx || !this.noiseBuffer || !this.enabled)
            return;
        const now = this.ctx.currentTime;
        if (now - this.lastRipTime < 0.035)
            return;
        this.lastRipTime = now;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const offset = Math.random() * 1.4;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(1600 + crispness * 2200 + Math.random() * 900, now);
        hp.frequency.exponentialRampToValueAtTime(620 + crispness * 700, now + 0.085);
        hp.Q.value = 1.8 + crispness * 1.6;
        const gain = this.ctx.createGain();
        const peak = Math.min(0.32, 0.06 + intensity * 0.22);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(peak, now + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.065 + Math.random() * 0.04);
        src.connect(hp);
        hp.connect(gain);
        gain.connect(this.ctx.destination);
        src.start(now, offset, 0.14);
    }
    update(telemetry, tool, toolActive, pointerSpeed) {
        if (!this.ctx || !this.enabled || this.ctx.state !== 'running')
            return;
        const now = this.ctx.currentTime;
        // Modulate tension rustle based on GPU peakStrain + drag motion
        const strainFactor = Math.min(1, telemetry.peakStrain);
        const motionFactor = Math.min(1, pointerSpeed * 0.14);
        const tensionVol = tool === 'grab' && toolActive ? Math.min(0.16, strainFactor * 0.12 + motionFactor * 0.05) : 0;
        const tensionFreq = 850 + strainFactor * 2400;
        this.tensionGain?.gain.setTargetAtTime(tensionVol, now, 0.03);
        this.tensionFilter?.frequency.setTargetAtTime(tensionFreq, now, 0.04);
        // Trigger crisp fiber ripping impulses directly from GPU telemetry!
        if (telemetry.frameTears > 0) {
            const intensity = Math.min(1.0, Math.log2(telemetry.frameTears + 1) / 5.0);
            this.triggerRipBurst(intensity, tool === 'cut' ? 0.9 : 0.45);
        }
        // Tool ambient feedback (wind / water mist / ember crackle)
        let tVol = 0;
        let tFreq = 600;
        let tQ = 1.4;
        if (toolActive && tool === 'wind') {
            tVol = 0.09 + motionFactor * 0.06;
            tFreq = 320 + motionFactor * 420;
            tQ = 2.2;
        }
        else if (toolActive && tool === 'wet') {
            tVol = 0.065;
            tFreq = 3600;
            tQ = 0.85;
        }
        else if ((toolActive && tool === 'burn') || telemetry.activeBurns > 12) {
            tVol = Math.min(0.07, 0.02 + telemetry.activeBurns * 0.00018);
            tFreq = 2200 + Math.random() * 1400;
            tQ = 3.5;
        }
        this.toolGain?.gain.setTargetAtTime(tVol, now, 0.04);
        this.toolFilter?.frequency.setTargetAtTime(tFreq, now, 0.04);
        this.toolFilter?.Q.setTargetAtTime(tQ, now, 0.04);
    }
}
//# sourceMappingURL=audio.js.map