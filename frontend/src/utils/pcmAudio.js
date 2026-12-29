/**
 * Low-latency browser PCM16 audio capture (16kHz) and gapless Web Audio playback (24kHz).
 * Zero external packages — uses native Web Audio API.
 */

function downsampleToInt16(float32Buffer, inputRate, targetRate = 16000) {
  if (!float32Buffer || float32Buffer.length === 0) return new Int16Array(0);
  if (inputRate === targetRate) {
    const out = new Int16Array(float32Buffer.length);
    for (let i = 0; i < float32Buffer.length; i += 1) {
      const s = Math.max(-1, Math.min(1, float32Buffer[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / targetRate;
  const newLength = Math.round(float32Buffer.length / ratio);
  const out = new Int16Array(newLength);
  for (let i = 0; i < newLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(float32Buffer.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += float32Buffer[j];
      count += 1;
    }
    const avg = count > 0 ? sum / count : float32Buffer[Math.min(start, float32Buffer.length - 1)];
    const s = Math.max(-1, Math.min(1, avg));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/**
 * Gapless PCM16 streaming player built on an unlocked AudioContext.
 */
export function createPcmPlayer(audioCtx, sampleRate = 24000, onIdle = null) {
  let nextStartTime = 0;
  let activeSources = 0;
  let endedFlag = false;

  const ensureContext = async () => {
    if (audioCtx && audioCtx.state === 'suspended') {
      try {
        await audioCtx.resume();
      } catch {
        // ignore resume race
      }
    }
  };

  return {
    reset() {
      endedFlag = false;
      nextStartTime = audioCtx ? audioCtx.currentTime : 0;
    },

    async enqueue(arrayBuffer) {
      if (!audioCtx || audioCtx.state === 'closed' || !arrayBuffer || arrayBuffer.byteLength < 2) {
        return;
      }
      await ensureContext();
      const usableLen = arrayBuffer.byteLength - (arrayBuffer.byteLength % 2);
      const int16 = new Int16Array(arrayBuffer.slice(0, usableLen));
      const float32 = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i += 1) {
        float32[i] = int16[i] / 0x8000;
      }
      const buffer = audioCtx.createBuffer(1, float32.length, sampleRate);
      buffer.copyToChannel(float32, 0);

      const source = audioCtx.createBufferSource();
      source.buffer = buffer;
      source.connect(audioCtx.destination);

      const startAt = Math.max(audioCtx.currentTime + 0.02, nextStartTime);
      nextStartTime = startAt + buffer.duration;
      activeSources += 1;

      source.onended = () => {
        activeSources = Math.max(0, activeSources - 1);
        if (endedFlag && activeSources === 0 && typeof onIdle === 'function') {
          onIdle();
        }
      };
      source.start(startAt);
    },

    markStreamDone() {
      endedFlag = true;
      if (activeSources === 0 && typeof onIdle === 'function') {
        onIdle();
      }
    },

    stop() {
      endedFlag = true;
      activeSources = 0;
      nextStartTime = 0;
    },
  };
}

/**
 * Capture raw PCM16 @ 16kHz binary chunks (~85-100ms) from a MediaStream.
 */
export function startPcmCapture(audioCtx, stream, onChunk, shouldSend) {
  const source = audioCtx.createMediaStreamSource(stream);
  // ScriptProcessorNode works cleanly across all Chromium/Brave/Safari builds with zero bundler config
  const processor = audioCtx.createScriptProcessor(4096, 1, 1);
  const muteGain = audioCtx.createGain();
  muteGain.gain.value = 0;

  processor.onaudioprocess = (ev) => {
    if (typeof shouldSend === 'function' && !shouldSend()) {
      return;
    }
    const input = ev.inputBuffer.getChannelData(0);
    const pcm16 = downsampleToInt16(input, audioCtx.sampleRate, 16000);
    if (pcm16.length > 0 && typeof onChunk === 'function') {
      onChunk(pcm16.buffer);
    }
  };

  source.connect(processor);
  processor.connect(muteGain);
  muteGain.connect(audioCtx.destination);

  return () => {
    processor.onaudioprocess = null;
    try {
      source.disconnect();
      processor.disconnect();
      muteGain.disconnect();
    } catch {
      // ignore disconnect errors
    }
  };
}
