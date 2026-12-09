/**
 * Web Audio API 音效合成引擎（零外部音檔依賴，支援離線與低延遲播放）
 * - VALID: 清脆雙音階高音（叮咚聲）
 * - WRONG_GATE / WRONG_SESSION: 連續三短音警示
 * - DUPLICATE: 低沉雙短音警告
 * - INVALID: 長低音蜂鳴警報
 */
window.TicketAudio = (function () {
  let ctx = null;

  function ensureContext() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        ctx = new AudioCtx();
      }
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(function () {});
    }
    return ctx;
  }

  function playTone(freq, startOffset, duration, type, volume) {
    const audioCtx = ensureContext();
    if (!audioCtx) return;

    const now = audioCtx.currentTime + startOffset;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(volume || 0.35, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  return {
    unlock: function () {
      ensureContext();
    },

    play: function (result) {
      switch (result) {
        case 'VALID':
          playTone(1046.5, 0, 0.13, 'sine', 0.35);
          playTone(1318.5, 0.12, 0.22, 'sine', 0.38);
          break;

        case 'WRONG_GATE':
        case 'WRONG_SESSION':
          playTone(784, 0, 0.11, 'triangle', 0.4);
          playTone(784, 0.16, 0.11, 'triangle', 0.4);
          playTone(784, 0.32, 0.14, 'triangle', 0.4);
          break;

        case 'DUPLICATE':
          playTone(320, 0, 0.15, 'sawtooth', 0.28);
          playTone(260, 0.2, 0.18, 'sawtooth', 0.28);
          break;

        case 'INVALID':
        default:
          playTone(185, 0, 0.55, 'sawtooth', 0.35);
          break;
      }
    }
  };
})();
