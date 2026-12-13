// WebPilot Health — ElevenLabs Conversational Voice Receptionist Controller
// Uses Soft Indian Girl Hinglish Voice (Nimmo / Yashoda M / Radhe / Naina),
// Realtime Scribe v2 + Scribe v1 STT, Flash v2.5 TTS, and live Barge-In interruption handling.
// Zero hardcoded API keys: reads strictly from user-entered Settings.

import { recordTelemetry } from './telemetry.js';
import { DEFAULT_KEYS } from './storage.js';

const ELEVEN_BASE = 'https://api.elevenlabs.io/v1';
const DEFAULT_VOICE_ID = 'zELrJnEGQSGWhiTNcUKq'; // Nimmo — Clear Hinglish Customer Care

const KNOWN_INDIAN_VOICES = {
  zELrJnEGQSGWhiTNcUKq: { name: 'Nimmo - WebPilot Health Hinglish', owner: '7398804d9eaf2f463899a907587c33a390591775784f87857b6d0e1e4e3e66f6' },
  '6Trh0d3geOkCWy5gyvzD': { name: 'Yashoda M - WebPilot Health Soft', owner: 'f87f057c2250691953ac2e6227859706764bd08c88a055a18c74261957885a51' },
  '48rX4rzMudS78YtRwxkj': { name: 'Radhe - WebPilot Health Hindi/Eng', owner: '01fafb2a99f5dc6d9fd77f866eeee9d87ec089fee1e5de71cd4bfcb66dbcfc25' },
  XeUIl8jQJfEEj0WuGiXf: { name: 'Naina - WebPilot Health Polite', owner: 'f87f057c2250691953ac2e6227859706764bd08c88a055a18c74261957885a51' },
};

const $ = (s) => document.querySelector(s);

function formatForHinglishTTS(text) {
  return String(text || '')
    .replace(/[*_`#>]/g, '')
    .replace(/₹\s*(\d[\d,]*)/g, '$1 rupees')
    .replace(/\s*·\s*/g, ', ')
    .replace(/\bOPD\b/g, 'O P D')
    .replace(/\bECG\b/g, 'E C G')
    .replace(/\bCBC\b/g, 'C B C')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 650);
}

export function initVoiceAgent({
  getSettings,
  isRunning,
  hasPendingApproval,
  answerPendingApproval,
  onVoiceTurn,
  onStopTask,
  onShowTab,
  onSetTheme,
  onEndSession,
}) {
  let active = false;
  let muted = false;
  let paused = false;
  let phase = 'idle'; // idle | nokey | permission | listening | speech | transcribing | working | speaking | paused | muted | error
  let micStream = null;
  let audioCtx = null;
  let micAnalyser = null;
  let ttsAnalyser = null;
  let freqBuf = null;
  let timeBuf = null;
  let mediaRecorder = null;
  let chunks = [];
  let utteranceAborted = false;
  let currentAudio = null;
  let currentAudioUrl = null;
  let currentSpeakDone = null;
  let speakingStartedAt = 0;
  let bargeFrames = 0;
  let pendingInterruptedFlag = false;
  let rafId = null;
  let vadTimerId = null;
  let ensuredVoices = new Set();

  // Real-time live captions (ElevenLabs Realtime Scribe v2 + SpeechRecognition fallback)
  let rtWs = null;
  let rtProc = null;
  let rtZeroGain = null;
  let rtSource = null;
  let speechRec = null;
  let livePartialText = '';
  let liveCommittedText = '';

  // Adaptive hands-free VAD
  let noiseFloor = 0.006;
  let speechPeakRms = 0;
  let speechEnvelope = 0;
  let speechOnFrames = 0;
  let speechDetected = false;
  let speechStartAt = 0;
  let lastLoudAt = 0;
  let listenStartedAt = 0;
  let echoGuardUntil = 0;
  let smoothedAmp = 0;
  const voiceHistory = [];
  const SILENCE_BASE_MS = 1050;
  const SILENCE_LONG_MS = 1350;
  const MAX_UTTERANCE_MS = 45000;

  const pushTurn = (role, text) => {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    voiceHistory.push({ role, text: clean.slice(0, 280) });
    while (voiceHistory.length > 12) voiceHistory.shift();
  };

  const getKey = () => {
    const s = getSettings() || {};
    return String(s.keys?.elevenlabs || s.elevenLabsKey || DEFAULT_KEYS.elevenlabs || '').trim();
  };

  const getPreferredVoiceId = () => {
    const s = getSettings() || {};
    return String(s.elevenLabsVoiceId || DEFAULT_VOICE_ID).trim() || DEFAULT_VOICE_ID;
  };

  function setStatus(nextPhase, label, subtext) {
    phase = nextPhase;
    const stage = $('#voiceStage');
    if (stage) stage.dataset.phase = nextPhase;
    const stateEl = $('#voiceStateText');
    if (stateEl && label != null) stateEl.textContent = label;
    const pillText = $('#voiceComposerText');
    if (pillText && label != null) pillText.textContent = label;
    const heardEl = $('#voiceHeard');
    if (subtext !== undefined && heardEl) {
      if (subtext) {
        heardEl.textContent = subtext;
        heardEl.hidden = false;
      } else {
        heardEl.hidden = true;
      }
    }
    const keyBanner = $('#voiceNoKeyBanner');
    if (keyBanner) keyBanner.hidden = nextPhase !== 'nokey';
    updateButtons();
  }

  function updateButtons() {
    const muteBtn = $('#voiceMuteBtn');
    const pauseBtn = $('#voicePauseBtn');
    const commitBtn = $('#voiceCommitBtn');
    if (muteBtn) {
      muteBtn.classList.toggle('is-on', muted);
      muteBtn.title = muted ? 'Unmute microphone' : 'Mute microphone';
      muteBtn.setAttribute('aria-pressed', String(muted));
    }
    if (pauseBtn) {
      pauseBtn.classList.toggle('is-on', paused);
      pauseBtn.title = paused ? 'Resume Voice Mode' : 'Pause Voice Mode';
      pauseBtn.setAttribute('aria-pressed', String(paused));
    }
    if (commitBtn) {
      commitBtn.disabled = phase === 'transcribing' || phase === 'nokey' || phase === 'permission';
    }
  }

  function ensureAudioCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function pickRecorderMime() {
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', ''];
    return candidates.find((m) => !m || MediaRecorder.isTypeSupported(m)) || '';
  }

  function cleanupTts() {
    if (currentSpeakDone) {
      const done = currentSpeakDone;
      currentSpeakDone = null;
      try { done(); } catch {}
    }
    if (currentAudio) {
      try { currentAudio.pause(); } catch {}
      currentAudio = null;
    }
    if (currentAudioUrl) {
      try { URL.revokeObjectURL(currentAudioUrl); } catch {}
      currentAudioUrl = null;
    }
    ttsAnalyser = null;
  }

  function interruptSpeech() {
    if (phase !== 'speaking') return;
    pendingInterruptedFlag = true;
    bargeFrames = 0;
    recordTelemetry({ kind: 'request', feature: 'voice', action: 'voice.barge_in', provider: 'elevenlabs', status: 'ok', latencyMs: Math.round(performance.now() - speakingStartedAt) });
    cleanupTts();
    if (active && !muted && !paused) {
      beginUtteranceRecording({ immediateSpeech: true });
    }
  }

  function stopMic() {
    utteranceAborted = true;
    try {
      if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    } catch {}
    mediaRecorder = null;
    if (micStream) {
      micStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      micStream = null;
    }
    micAnalyser = null;
  }

  async function ensureIndianVoice(apiKey, voiceId) {
    if (ensuredVoices.has(voiceId)) return voiceId;
    try {
      const r = await fetch(`${ELEVEN_BASE}/voices/${encodeURIComponent(voiceId)}`, { headers: { 'xi-api-key': apiKey } });
      if (r.ok) {
        ensuredVoices.add(voiceId);
        return voiceId;
      }
      const meta = KNOWN_INDIAN_VOICES[voiceId];
      if (meta?.owner) {
        const add = await fetch(`${ELEVEN_BASE}/voices/add/${encodeURIComponent(meta.owner)}/${encodeURIComponent(voiceId)}`, {
          method: 'POST',
          headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ new_name: meta.name }),
        });
        if (add.ok) {
          ensuredVoices.add(voiceId);
          return voiceId;
        }
      }
      // Fallback: find any Indian female voice already on the account, else Sarah / first voice
      const listRes = await fetch(`${ELEVEN_BASE}/voices`, { headers: { 'xi-api-key': apiKey } });
      if (listRes.ok) {
        const d = await listRes.json();
        const voices = Array.isArray(d.voices) ? d.voices : [];
        const indFemale = voices.find((v) => v.labels?.accent === 'indian' && v.labels?.gender === 'female')
          || voices.find((v) => v.labels?.gender === 'female');
        if (indFemale?.voice_id) return indFemale.voice_id;
        if (voices[0]?.voice_id) return voices[0].voice_id;
      }
    } catch {}
    return voiceId;
  }

  async function transcribeBlob(blob) {
    const key = getKey();
    if (!key) throw new Error('Paste your ElevenLabs API key in Settings first.');
    const fd = new FormData();
    const ext = (blob.type || '').includes('ogg') ? 'ogg' : 'webm';
    fd.set('model_id', 'scribe_v1');
    fd.set('tag_audio_events', 'false');
    fd.set('file', new File([blob], `patient-voice.${ext}`, { type: blob.type || 'audio/webm' }));

    const t0 = performance.now();
    let r;
    try {
      r = await fetch(`${ELEVEN_BASE}/speech-to-text`, {
        method: 'POST',
        headers: { 'xi-api-key': key },
        body: fd,
      });
    } catch (e) {
      recordTelemetry({ kind: 'request', feature: 'voice', action: 'voice.stt', provider: 'elevenlabs', model: 'scribe_v1', status: 'error', latencyMs: performance.now() - t0, error: e.message });
      throw e;
    }
    if (!r.ok) {
      let msg = `ElevenLabs STT error (${r.status})`;
      try {
        const j = await r.json();
        msg = j.detail?.message || j.error?.message || j.message || msg;
      } catch {}
      recordTelemetry({ kind: 'request', feature: 'voice', action: 'voice.stt', provider: 'elevenlabs', model: 'scribe_v1', status: 'error', statusCode: r.status, latencyMs: performance.now() - t0, error: msg });
      throw new Error(msg);
    }
    const data = await r.json();
    recordTelemetry({ kind: 'request', feature: 'voice', action: 'voice.stt', provider: 'elevenlabs', model: 'scribe_v1', status: 'ok', statusCode: r.status, latencyMs: performance.now() - t0 });
    return String(data.text || '').trim();
  }

  async function speakText(text) {
    const clean = formatForHinglishTTS(text);
    if (!clean || !active) return;
    pushTurn('assistant', clean);
    const key = getKey();
    if (!key || getSettings()?.voiceAutoSpeak === false) return;

    cleanupTts();
    pauseRecordingForTts();
    speakingStartedAt = performance.now();
    bargeFrames = 0;
    setStatus('speaking', 'Speaking (speak anytime to interrupt)…');

    let interruptedByUser = false;
    try {
      let vid = await ensureIndianVoice(key, getPreferredVoiceId());
      const ttsCall = (voiceId) => fetch(`${ELEVEN_BASE}/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
        method: 'POST',
        headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: clean,
          model_id: 'eleven_flash_v2_5',
          voice_settings: { stability: 0.42, similarity_boost: 0.80, style: 0.18, use_speaker_boost: true },
        }),
      });
      const ttsT0 = performance.now();
      let r = await ttsCall(vid);
      if (!r.ok && vid !== 'EXAVITQu4vr4xnSDxMaL') {
        r = await ttsCall('EXAVITQu4vr4xnSDxMaL'); // soft female fallback
      }
      if (!r.ok) {
        recordTelemetry({ kind: 'request', feature: 'voice', action: 'voice.tts', provider: 'elevenlabs', model: 'eleven_flash_v2_5', status: 'error', statusCode: r.status, latencyMs: performance.now() - ttsT0, error: `HTTP ${r.status}` });
        return;
      }
      recordTelemetry({ kind: 'request', feature: 'voice', action: 'voice.tts', provider: 'elevenlabs', model: 'eleven_flash_v2_5', status: 'ok', statusCode: r.status, latencyMs: performance.now() - ttsT0 });
      if (!active || phase !== 'speaking') return;

      const blob = await r.blob();
      currentAudioUrl = URL.createObjectURL(blob);
      const audio = new Audio(currentAudioUrl);
      currentAudio = audio;

      try {
        const ctx = ensureAudioCtx();
        const src = ctx.createMediaElementSource(audio);
        ttsAnalyser = ctx.createAnalyser();
        ttsAnalyser.fftSize = 128;
        ttsAnalyser.smoothingTimeConstant = 0.75;
        src.connect(ttsAnalyser);
        ttsAnalyser.connect(ctx.destination);
      } catch {}

      await new Promise((resolve) => {
        const safety = setTimeout(resolve, Math.max(14000, clean.length * 140));
        const done = () => {
          clearTimeout(safety);
          if (currentSpeakDone === done) currentSpeakDone = null;
          resolve();
        };
        currentSpeakDone = done;
        audio.onended = done;
        audio.onerror = done;
        audio.play().catch(done);
      });
      interruptedByUser = phase === 'speech' || pendingInterruptedFlag;
    } catch {
      // Non-fatal
    } finally {
      if (!interruptedByUser) {
        cleanupTts();
        echoGuardUntil = performance.now() + 200;
        if (active && phase === 'speaking') {
          setStatus(paused ? 'paused' : muted ? 'muted' : 'listening', paused ? 'Paused' : muted ? 'Muted' : 'Listening…');
        }
        if (active && !paused && !muted && !isRunning()) {
          setTimeout(() => {
            if (active && !paused && !muted && !isRunning() && phase !== 'speech') {
              beginUtteranceRecording();
            }
          }, 180);
        }
      }
    }
  }

  function showLiveTranscript(text, isInterim = false) {
    const heardEl = $('#voiceHeard');
    if (!heardEl) return;
    const clean = String(text || '').trim();
    if (!clean) {
      if (phase === 'listening') heardEl.hidden = true;
      return;
    }
    heardEl.textContent = isInterim ? `“${clean}…”` : `“${clean}”`;
    heardEl.classList.toggle('is-live', isInterim);
    heardEl.hidden = false;
  }

  function stopLiveCaptions() {
    if (rtProc) { try { rtProc.disconnect(); } catch {} rtProc = null; }
    if (rtSource) { try { rtSource.disconnect(); } catch {} rtSource = null; }
    if (rtZeroGain) { try { rtZeroGain.disconnect(); } catch {} rtZeroGain = null; }
    if (rtWs) { try { rtWs.close(); } catch {} rtWs = null; }
    if (speechRec) { try { speechRec.onresult = null; speechRec.onerror = null; speechRec.stop(); } catch {} speechRec = null; }
  }

  function startSpeechRecFallback() {
    if (speechRec || !active || muted || paused) return;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    try {
      const rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = getSettings()?.voiceLanguage === 'hindi' ? 'hi-IN' : 'en-IN';
      rec.onresult = (ev) => {
        if (!active || muted || paused || (phase !== 'listening' && phase !== 'speech')) return;
        let fin = '', interim = '';
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) fin += r[0].transcript + ' ';
          else interim += r[0].transcript;
        }
        const combined = (fin + interim).replace(/\s+/g, ' ').trim();
        if (combined) {
          livePartialText = combined;
          showLiveTranscript(combined, true);
        }
      };
      rec.onerror = () => {};
      rec.start();
      speechRec = rec;
    } catch {}
  }

  async function startLiveCaptions() {
    stopLiveCaptions();
    livePartialText = '';
    liveCommittedText = '';
    if (!active || muted || paused || !micStream) return;
    const key = getKey();
    if (!key) return;

    try {
      const tokT0 = performance.now();
      const tokRes = await fetch(`${ELEVEN_BASE}/single-use-token/realtime_scribe`, {
        method: 'POST',
        headers: { 'xi-api-key': key },
      });
      if (!tokRes.ok) throw new Error(`Token ${tokRes.status}`);
      recordTelemetry({ kind: 'request', feature: 'voice', action: 'voice.realtime_token', provider: 'elevenlabs', model: 'scribe_v2_realtime', status: 'ok', statusCode: tokRes.status, latencyMs: performance.now() - tokT0 });
      const tokData = await tokRes.json();
      const token = tokData?.token;
      if (!token || !active || muted || paused) throw new Error('No token');

      const wsUrl = `wss://api.elevenlabs.io/v1/speech-to-text/realtime?token=${encodeURIComponent(token)}&model_id=scribe_v2_realtime&audio_format=pcm_16000&commit_strategy=manual`;
      const socket = new WebSocket(wsUrl);
      rtWs = socket;

      socket.onmessage = (ev) => {
        if (rtWs !== socket || !active) return;
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        const type = m.message_type || m.type;
        if (type === 'partial_transcript') {
          const txt = String(m.text || '').trim();
          const full = [liveCommittedText, txt].filter(Boolean).join(' ').trim();
          if (full) {
            livePartialText = full;
            showLiveTranscript(full, true);
          }
        } else if (type === 'committed_transcript') {
          const txt = String(m.text || '').trim();
          if (txt) {
            liveCommittedText = [liveCommittedText, txt].filter(Boolean).join(' ').trim();
            livePartialText = liveCommittedText;
            showLiveTranscript(liveCommittedText, true);
          }
        }
      };

      socket.onerror = () => {
        if (rtWs === socket) {
          stopLiveCaptions();
          startSpeechRecFallback();
        }
      };

      socket.onopen = () => {
        if (rtWs !== socket || !active || !micStream) return;
        try {
          const ctx = ensureAudioCtx();
          rtSource = ctx.createMediaStreamSource(micStream);
          rtProc = ctx.createScriptProcessor(2048, 1, 1);
          rtZeroGain = ctx.createGain();
          rtZeroGain.gain.value = 0;

          rtProc.onaudioprocess = (ev) => {
            if (!rtWs || rtWs.readyState !== WebSocket.OPEN || !active || muted || paused) return;
            if (phase !== 'listening' && phase !== 'speech') return;
            const input = ev.inputBuffer.getChannelData(0);
            const ratio = ctx.sampleRate / 16000;
            const outLen = Math.floor(input.length / ratio);
            const pcm = new Int16Array(outLen);
            for (let i = 0; i < outLen; i++) {
              const idx = Math.floor(i * ratio);
              const v = Math.max(-1, Math.min(1, input[idx] || 0));
              pcm[i] = v < 0 ? v * 32768 : v * 32767;
            }
            const u8 = new Uint8Array(pcm.buffer);
            let bin = '';
            for (let i = 0; i < u8.length; i += 4096) {
              bin += String.fromCharCode(...u8.subarray(i, Math.min(i + 4096, u8.length)));
            }
            rtWs.send(JSON.stringify({
              message_type: 'input_audio_chunk',
              audio_base_64: btoa(bin),
              commit: false,
              sample_rate: 16000,
            }));
          };

          rtSource.connect(rtProc);
          rtProc.connect(rtZeroGain);
          rtZeroGain.connect(ctx.destination);
        } catch {
          stopLiveCaptions();
          startSpeechRecFallback();
        }
      };
    } catch {
      startSpeechRecFallback();
    }
  }

  function pauseRecordingForTts() {
    utteranceAborted = true;
    stopLiveCaptions();
    try {
      if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    } catch {}
    mediaRecorder = null;
  }

  function beginUtteranceRecording({ immediateSpeech = false } = {}) {
    if (!active || muted || paused || !micStream) return;
    if (phase === 'speaking' || phase === 'transcribing') return;
    try {
      if (mediaRecorder && mediaRecorder.state === 'recording') return;
    } catch {}

    chunks = [];
    utteranceAborted = false;
    speechDetected = immediateSpeech;
    speechPeakRms = immediateSpeech ? 0.06 : 0;
    speechEnvelope = 0;
    speechOnFrames = immediateSpeech ? 2 : 0;
    listenStartedAt = performance.now();
    speechStartAt = immediateSpeech ? listenStartedAt : 0;
    lastLoudAt = listenStartedAt;

    const mimeType = pickRecorderMime();
    try {
      mediaRecorder = mimeType ? new MediaRecorder(micStream, { mimeType }) : new MediaRecorder(micStream);
    } catch {
      mediaRecorder = new MediaRecorder(micStream);
    }

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    mediaRecorder.onstop = async () => {
      const aborted = utteranceAborted;
      const hadSpeech = speechDetected;
      const spokenMs = hadSpeech ? Math.max(0, lastLoudAt - speechStartAt) : 0;
      const recorded = chunks;
      chunks = [];
      mediaRecorder = null;
      stopLiveCaptions();
      if (aborted || !active || !recorded.length) return;
      if (!hadSpeech || spokenMs < 320) {
        if (active && !muted && !paused && !isRunning() && phase !== 'speaking') beginUtteranceRecording();
        return;
      }
      const blob = new Blob(recorded, { type: mimeType || 'audio/webm' });
      if (blob.size < 1600) {
        if (active && !muted && !paused && !isRunning() && phase !== 'speaking') beginUtteranceRecording();
        return;
      }
      await handleRecordedUtterance(blob);
    };

    mediaRecorder.start(180);
    if (!isRunning()) {
      setStatus(immediateSpeech ? 'speech' : 'listening', immediateSpeech ? 'Hearing you…' : 'Listening…');
    }
    startLiveCaptions();
  }

  function commitCurrentUtterance() {
    if (!active) return;
    if (phase === 'speaking') {
      interruptSpeech();
      return;
    }
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      speechDetected = true;
      utteranceAborted = false;
      mediaRecorder.stop();
    } else if (!muted && !paused && micStream) {
      beginUtteranceRecording();
    }
  }

  async function handleRecordedUtterance(blob) {
    setStatus('transcribing', 'Understanding…');
    const wasInterrupted = pendingInterruptedFlag;
    pendingInterruptedFlag = false;
    try {
      const text = await transcribeBlob(blob);
      if (!active) return;
      if (!text || /^(\[.*\]|\(.*\)|\.+|\s*)$/.test(text)) {
        setStatus('listening', 'Listening…', '');
        if (!paused && !muted && !isRunning()) beginUtteranceRecording();
        return;
      }
      pushTurn('user', text);
      setStatus('working', 'Helping you…', `“${text}”`);
      const cmdT0 = performance.now();
      await routeVoiceCommand(text, { interrupted: wasInterrupted });
      recordTelemetry({ kind: 'task', feature: 'voice', action: 'voice.turn', provider: 'elevenlabs', status: 'ok', latencyMs: performance.now() - cmdT0 });
      if (active && !paused && !muted && !isRunning() && phase !== 'speaking') {
        beginUtteranceRecording();
      }
    } catch (e) {
      recordTelemetry({ kind: 'task', feature: 'voice', action: 'voice.turn', provider: 'elevenlabs', status: 'error', error: e.message });
      setStatus('error', 'Voice error', e.message || String(e));
      setTimeout(() => {
        if (active && !paused && !muted && !isRunning()) beginUtteranceRecording();
      }, 1800);
    }
  }

  async function routeVoiceCommand(rawText, opts = {}) {
    const low = rawText.toLowerCase().replace(/[.!?,]+$/g, '').trim();

    if (/^(exit|close|stop|end|quit)\s+(voice(\s+mode)?|call)$|^(goodbye|bye bye|hang up|end session)$/.test(low)) {
      await speakText('Thank you for calling WebPilot Hospital. Take care, namaste!');
      stop();
      onEndSession?.();
      return;
    }

    if (hasPendingApproval && hasPendingApproval()) {
      if (/\b(approve|yes|confirm|allow|go ahead|continue|proceed|haan)\b/.test(low)) {
        answerPendingApproval('approve');
        setStatus('working', 'Approved — continuing…');
        return;
      }
      if (/\b(skip)\b/.test(low)) {
        answerPendingApproval('skip');
        return;
      }
      if (/\b(stop|cancel|deny|no|nahi)\b/.test(low)) {
        answerPendingApproval('stop');
        await speakText('Okay, maine woh action rok diya hai.');
        return;
      }
    }

    if (/^(stop|cancel)(\s+(the\s+)?(task|agent|this))?$/.test(low) && isRunning()) {
      onStopTask?.();
      await speakText('Theek hai, main ruk gayi hoon.');
      return;
    }

    if (/^(pause|pause listening)$/.test(low)) { togglePause(true); return; }
    if (/^(mute|mute mic|mute microphone)$/.test(low)) { toggleMute(true); return; }

    if (/dark mode|switch to dark|enable dark/.test(low)) {
      onSetTheme?.('dark');
      await speakText('Dark mode enable kar diya hai.');
      return;
    }
    if (/light mode|switch to light|enable light/.test(low)) {
      onSetTheme?.('light');
      await speakText('Light mode enable kar diya hai.');
      return;
    }

    const tabMatch = low.match(/(?:open|go to|switch to|show)\s+(?:the\s+)?(reception|patient|appointments?|settings?)(?:\s+tab)?$/);
    if (tabMatch) {
      const map = { reception: 'reception', patient: 'patient', appointment: 'appointments', appointments: 'appointments', setting: 'settings', settings: 'settings' };
      const targetTab = map[tabMatch[1]];
      onShowTab?.(targetTab);
      await speakText(`Opened the ${targetTab} tab.`);
      return;
    }

    // Main conversational hospital receptionist turn
    setStatus('working', 'Checking hospital desk…', `“${rawText}”`);
    const reply = await onVoiceTurn?.(rawText, opts);
    if (reply && active && !muted && !paused) {
      await speakText(reply);
    }
  }

  async function ensureMicrophone() {
    if (micStream && micStream.getTracks().some((t) => t.readyState === 'live')) return true;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const ctx = ensureAudioCtx();
      const src = ctx.createMediaStreamSource(micStream);
      micAnalyser = ctx.createAnalyser();
      micAnalyser.fftSize = 128;
      micAnalyser.smoothingTimeConstant = 0.72;
      src.connect(micAnalyser);
      freqBuf = new Uint8Array(micAnalyser.frequencyBinCount);
      timeBuf = new Uint8Array(micAnalyser.fftSize);
      return true;
    } catch (e) {
      const errMsg = String(e?.message || e?.name || '');
      if (/NotAllowedError|Permission|Dismissed/i.test(errMsg)) {
        setStatus('permission', 'Enable microphone access', 'Allow microphone in the permission tab that just opened.');
        chrome.tabs?.create?.({ url: chrome.runtime.getURL('sidepanel/mic-permission.html') });
      } else {
        setStatus('error', 'Microphone unavailable', errMsg || 'Could not access your microphone.');
      }
      return false;
    }
  }

  function readMicRms() {
    if (!micAnalyser || !timeBuf) return 0;
    if (timeBuf.length !== micAnalyser.fftSize) timeBuf = new Uint8Array(micAnalyser.fftSize);
    micAnalyser.getByteTimeDomainData(timeBuf);
    let sum = 0;
    for (let i = 0; i < timeBuf.length; i++) {
      const v = (timeBuf[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / timeBuf.length);
  }

  function runVadTick() {
    if (!active || muted || paused || !micAnalyser) return;
    const now = performance.now();

    // Live Barge-In detection while TTS is speaking
    if (phase === 'speaking') {
      if (getSettings()?.voiceBargeIn !== false && now - speakingStartedAt > 420) {
        const rms = readMicRms();
        const bargeThresh = Math.max(noiseFloor * 3.6, 0.052);
        if (rms > bargeThresh) {
          bargeFrames++;
          if (bargeFrames >= 3) {
            interruptSpeech();
          }
        } else {
          bargeFrames = Math.max(0, bargeFrames - 1);
        }
      }
      return;
    }

    if (phase !== 'listening' && phase !== 'speech') return;
    if (!mediaRecorder || mediaRecorder.state !== 'recording') return;
    if (now < echoGuardUntil) { speechOnFrames = 0; return; }

    const rms = readMicRms();
    const alpha = rms > speechEnvelope ? 0.65 : 0.25;
    speechEnvelope += (rms - speechEnvelope) * alpha;

    if (!speechDetected) {
      if (now - listenStartedAt < 250) {
        noiseFloor = Math.min(0.08, Math.max(0.002, noiseFloor * 0.7 + rms * 0.3));
      } else if (rms < noiseFloor * 1.8) {
        noiseFloor = Math.min(0.08, Math.max(0.002, noiseFloor * 0.92 + rms * 0.08));
      }
    }

    const startThresh = Math.max(noiseFloor * 2.1, noiseFloor + 0.011);
    if (!speechDetected) {
      if (rms > startThresh) {
        speechOnFrames++;
        if (speechOnFrames >= 2) {
          speechDetected = true;
          speechStartAt = now;
          lastLoudAt = now;
          speechPeakRms = rms;
          setStatus('speech', 'Hearing you…');
        }
      } else {
        speechOnFrames = Math.max(0, speechOnFrames - 1);
      }
      return;
    }

    speechPeakRms = Math.max(rms, speechPeakRms * 0.99);
    const sustainThresh = Math.max(noiseFloor * 1.45, noiseFloor + 0.005, speechPeakRms * 0.22);

    if (rms > sustainThresh || speechEnvelope > sustainThresh) {
      lastLoudAt = now;
    } else {
      const spokenFor = lastLoudAt - speechStartAt;
      const silentFor = now - lastLoudAt;
      const pauseLimit = spokenFor > 3000 ? SILENCE_LONG_MS : SILENCE_BASE_MS;
      if ((spokenFor >= 300 && silentFor >= pauseLimit) || (now - speechStartAt >= MAX_UTTERANCE_MS)) {
        try { mediaRecorder.stop(); } catch {}
      }
    }
  }

  function startRenderLoop() {
    if (rafId) cancelAnimationFrame(rafId);
    if (vadTimerId) clearInterval(vadTimerId);
    vadTimerId = setInterval(runVadTick, 50);

    const waveCanvas = $('#voiceWave');
    const pillCanvas = $('#voicePillWave');
    let t = 0;

    const frame = () => {
      if (!active) return;
      t += 0.045;

      let instantAmp = 0;
      const analyser = (phase === 'speaking' && ttsAnalyser) ? ttsAnalyser : (!muted && !paused && micAnalyser ? micAnalyser : null);
      if (analyser && timeBuf) {
        if (!freqBuf || freqBuf.length !== analyser.frequencyBinCount) freqBuf = new Uint8Array(analyser.frequencyBinCount);
        if (timeBuf.length !== analyser.fftSize) timeBuf = new Uint8Array(analyser.fftSize);
        analyser.getByteTimeDomainData(timeBuf);
        analyser.getByteFrequencyData(freqBuf);
        let sum = 0;
        for (let i = 0; i < timeBuf.length; i++) {
          const v = (timeBuf[i] - 128) / 128;
          sum += v * v;
        }
        instantAmp = Math.min(1, Math.sqrt(sum / timeBuf.length) * 5.2);
      } else if (phase === 'transcribing' || phase === 'working') {
        instantAmp = 0.22 + 0.1 * Math.sin(t * 2.2);
      } else if (phase === 'listening') {
        instantAmp = 0.08 + 0.04 * Math.sin(t * 1.4);
      }

      smoothedAmp += (instantAmp - smoothedAmp) * 0.22;
      const orbStage = $('#voiceOrbStage');
      if (orbStage) orbStage.style.setProperty('--voice-amp', smoothedAmp.toFixed(3));

      drawEqualizer(waveCanvas, freqBuf, smoothedAmp, t, phase, muted || paused);
      drawPillRibbon(pillCanvas, smoothedAmp, t, phase);
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);
  }

  function drawEqualizer(canvas, bins, amp, t, curPhase, isQuiet) {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 240;
    const h = canvas.clientHeight || 34;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const bars = 29;
    const gap = w / bars;
    const barW = Math.max(2.6, Math.min(3.8, gap * 0.48));
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0.0, 'rgba(96, 165, 250, 0.28)');
    grad.addColorStop(0.24, '#60a5fa');
    grad.addColorStop(0.5, '#8b5cf6');
    grad.addColorStop(0.76, '#ec4899');
    grad.addColorStop(1.0, 'rgba(236, 72, 153, 0.28)');
    ctx.fillStyle = grad;

    const mid = (bars - 1) / 2;
    for (let i = 0; i < bars; i++) {
      const normDist = Math.abs(i - mid) / mid;
      const env = Math.pow(Math.cos(normDist * Math.PI * 0.5), 1.45);
      let binVal = 0.14;
      if (!isQuiet && bins && bins.length) {
        const idx = Math.floor(normDist * Math.min(20, bins.length - 1));
        binVal = (bins[idx] || 0) / 255;
      }
      const wave = 0.22 + 0.16 * Math.sin(t * 2.4 - Math.abs(i - mid) * 0.55);
      const energy = isQuiet ? 0.1 : Math.min(1, 0.14 + (binVal * 0.72 + amp * 0.55 + (curPhase === 'working' || curPhase === 'transcribing' ? wave : wave * 0.35)));
      const barH = Math.max(3.5, (h - 6) * env * energy);
      const x = i * gap + (gap - barW) * 0.5;
      const y = (h - barH) * 0.5;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, barW / 2);
      ctx.fill();
    }
  }

  function drawPillRibbon(canvas, amp, t, curPhase) {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 140;
    const h = canvas.clientHeight || 32;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const isQuiet = curPhase === 'paused' || curPhase === 'muted' || curPhase === 'nokey';
    const scaleY = isQuiet ? 2.5 : (4 + amp * 10);

    for (let layer = 0; layer < 2; layer++) {
      ctx.beginPath();
      const midY = h * 0.52;
      const freq = layer === 0 ? 0.036 : 0.048;
      const speed = layer === 0 ? t * 1.45 : -t * 1.1;
      for (let x = 0; x <= w; x += 3) {
        const u = x / w;
        const env = Math.sin(u * Math.PI);
        const y = midY + Math.sin(x * freq + speed) * scaleY * env * (layer === 0 ? 1 : 0.65);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      const grad = ctx.createLinearGradient(0, 0, w, h);
      if (layer === 0) {
        grad.addColorStop(0, 'rgba(96, 165, 250, 0.04)');
        grad.addColorStop(0.5, 'rgba(139, 92, 246, 0.42)');
        grad.addColorStop(1, 'rgba(236, 72, 153, 0.04)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2;
      } else {
        grad.addColorStop(0, 'rgba(56, 189, 248, 0.02)');
        grad.addColorStop(0.5, 'rgba(56, 189, 248, 0.34)');
        grad.addColorStop(1, 'rgba(168, 85, 247, 0.02)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.4;
      }
      ctx.stroke();
    }
  }

  async function start({ greet = true } = {}) {
    onShowTab?.('reception');
    active = true;
    paused = false;
    muted = false;
    document.body.classList.add('voice-mode');
    startRenderLoop();

    if (!getKey()) {
      setStatus('nokey', 'Add ElevenLabs key in Settings', 'Paste your ElevenLabs key in Settings to activate soft Hinglish voice.');
      return;
    }

    setStatus('listening', 'Connecting mic…', '');
    const ok = await ensureMicrophone();
    if (ok && active && !paused && !muted) {
      if (greet && voiceHistory.length === 0) {
        await speakText('Namaste! Welcome to WebPilot Hospital, main aapki kya madad kar sakti hoon?');
      } else {
        beginUtteranceRecording();
      }
    }
  }

  function stop() {
    active = false;
    paused = false;
    muted = false;
    document.body.classList.remove('voice-mode');
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (vadTimerId) { clearInterval(vadTimerId); vadTimerId = null; }
    stopLiveCaptions();
    stopMic();
    cleanupTts();
    setStatus('idle', 'Ready to assist', '');
  }

  function toggleMute(forceMute) {
    muted = typeof forceMute === 'boolean' ? forceMute : !muted;
    if (muted) {
      pauseRecordingForTts();
      cleanupTts();
      setStatus('muted', 'Microphone muted');
    } else if (!paused && active) {
      if (!getKey()) { setStatus('nokey', 'Add ElevenLabs key in Settings'); return; }
      ensureMicrophone().then((ok) => {
        if (ok && active && !muted && !paused) beginUtteranceRecording();
      });
    }
    updateButtons();
  }

  function togglePause(forcePause) {
    paused = typeof forcePause === 'boolean' ? forcePause : !paused;
    if (paused) {
      pauseRecordingForTts();
      cleanupTts();
      setStatus('paused', 'Paused');
    } else if (!muted && active) {
      if (!getKey()) { setStatus('nokey', 'Add ElevenLabs key in Settings'); return; }
      ensureMicrophone().then((ok) => {
        if (ok && active && !muted && !paused) beginUtteranceRecording();
      });
    }
    updateButtons();
  }

  // Click orb directly to barge in / interrupt TTS
  $('#voiceOrbStage')?.addEventListener('click', () => {
    if (phase === 'speaking') interruptSpeech();
  });

  $('#voiceBtn')?.addEventListener('click', () => (active ? stop() : start({ greet: true })));
  $('#voiceEndBtn')?.addEventListener('click', stop);
  $('#voiceMuteBtn')?.addEventListener('click', () => toggleMute());
  $('#voicePauseBtn')?.addEventListener('click', () => togglePause());
  $('#voiceCommitBtn')?.addEventListener('click', commitCurrentUtterance);
  $('#voiceSendMirror')?.addEventListener('click', commitCurrentUtterance);
  $('#voiceGoSettingsBtn')?.addEventListener('click', () => {
    stop();
    onShowTab?.('settings');
    setTimeout(() => $('#keyElevenLabs')?.focus(), 80);
  });

  chrome.runtime.onMessage?.addListener((msg) => {
    if (msg?.cmd === 'voice:micGranted' && active) {
      ensureMicrophone().then((ok) => {
        if (ok && active && !muted && !paused) beginUtteranceRecording();
      });
    }
  });

  return {
    isActive: () => active,
    start,
    stop,
    interruptSpeech,
    onSettingsUpdated() {
      if (!active) return;
      if (getKey() && phase === 'nokey') {
        ensureMicrophone().then((ok) => {
          if (ok && active && !muted && !paused) beginUtteranceRecording();
        });
      }
    },
    notifyTaskFinished: async (_status, summaryText) => {
      if (active && summaryText && !muted && !paused && getKey()) await speakText(summaryText);
    },
    notifyNeedsUser: async (question) => {
      if (active && question && !muted && !paused && getKey()) await speakText(question);
    },
    getContextSummary: () => voiceHistory.map((h) => `${h.role}: ${h.text}`).join('\n'),
    speak: (text) => (!muted && !paused && active ? speakText(text) : Promise.resolve()),
  };
}
