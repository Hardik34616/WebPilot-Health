// WebPilot Health — Staff Desk Command Center Controller
// Clean zero-demo-data workspace synced live via SSE + REST with the Chrome Extension.

import { icon } from './lucide-icons.js';
import { JOURNEY_STAGES, STAGE_INDEX, localDateIso } from './hospital-core.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = {
  baseUrl: detectBaseUrl(),
  staffToken: localStorage.getItem('wp_staff_token') || '',
  backendToken: localStorage.getItem('wp_backend_token') || '',
  currentUser: null,
  summary: null,
  evalReport: null,
  staffUsers: [],
  activePage: 'overview',
  chartRange: 'daily',
  queueDeptFilter: '',
  aptStatusFilter: 'all',
  aptDeptFilter: '',
  patStageFilter: '',
  callFilter: 'all',
  selectedPatientId: null,
  patientSubTab: 'profile',
  selectedCallId: null,
  callSubTab: 'transcript',
  searchQuery: '',
  sseConnected: false,
  prevCounts: {},
  dismissedAlertIds: new Set(JSON.parse(sessionStorage.getItem('wp_dismissed_alerts') || '[]')),
  chimePlayedIds: new Set(),
};

let eventSource = null;
let sseRetryTimer = null;

// Real-time Staff Desk <-> Extension Voice Call Controller
const voiceCall = {
  activeCallId: null,
  stream: null,
  mediaRecorder: null,
  chunks: [],
  chunkStartedAt: 0,
  startedAt: 0,
  timerId: null,
  audioCtx: null,
  analyser: null,
  rafId: null,
  muted: false,
  quickRecording: false,
  recognition: null,
  interimText: '',
  finalCaption: '',
  audioClipsByCall: new Map(), // callId -> [{ id, role, staffName, audioDataUrl, transcript, durationSec, ts }]
  draftByCall: new Map(),
};

function fmtCallTimer(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function getBestAudioMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const mt of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    if (MediaRecorder.isTypeSupported?.(mt)) return mt;
  }
  return '';
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to encode audio clip.'));
    reader.readAsDataURL(blob);
  });
}

function storeCallAudioClip(payload) {
  if (!payload?.callId || !payload?.audioDataUrl) return;
  const list = voiceCall.audioClipsByCall.get(payload.callId) || [];
  if (payload.id && list.some((x) => x.id === payload.id)) return;
  list.push(payload);
  if (list.length > 30) list.splice(0, list.length - 30);
  voiceCall.audioClipsByCall.set(payload.callId, list);
}

function findMatchingAudioClip(callId, msg) {
  const list = voiceCall.audioClipsByCall.get(callId);
  if (!list?.length || !msg?.ts) return null;
  // Match same role within 15 seconds if text starts with mic indicator or matches caption
  const isVoiceLabel = String(msg.text || '').startsWith('🎤');
  if (!isVoiceLabel) return null;
  return list.find((c) => c.role === msg.role && Math.abs((c.ts || 0) - msg.ts) < 15000) || null;
}

function startMicVisualizer(stream) {
  stopMicVisualizer();
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    src.connect(analyser);
    voiceCall.audioCtx = ctx;
    voiceCall.analyser = analyser;
    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      const bars = $$('#vcWave .vc-bar');
      if (bars.length && voiceCall.analyser) {
        voiceCall.analyser.getByteFrequencyData(data);
        bars.forEach((bar, i) => {
          const val = voiceCall.muted ? 0 : (data[(i * 2) % data.length] || 0);
          const h = Math.max(4, Math.min(20, Math.round(4 + (val / 255) * 16)));
          bar.style.height = `${h}px`;
        });
      }
      voiceCall.rafId = requestAnimationFrame(tick);
    };
    voiceCall.rafId = requestAnimationFrame(tick);
  } catch {}
}

function stopMicVisualizer() {
  if (voiceCall.rafId) {
    cancelAnimationFrame(voiceCall.rafId);
    voiceCall.rafId = null;
  }
  if (voiceCall.audioCtx) {
    voiceCall.audioCtx.close().catch(() => {});
    voiceCall.audioCtx = null;
    voiceCall.analyser = null;
  }
}

function startLiveCaptions() {
  stopLiveCaptions();
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  try {
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-IN';
    rec.onresult = (ev) => {
      let interim = '';
      let finalTxt = voiceCall.finalCaption;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const piece = ev.results[i][0]?.transcript || '';
        if (ev.results[i].isFinal) finalTxt = `${finalTxt} ${piece}`.trim();
        else interim += piece;
      }
      voiceCall.finalCaption = finalTxt.slice(-260);
      voiceCall.interimText = interim.trim();
      const capEl = $('#vcCaptionText');
      if (capEl) {
        const shown = `${voiceCall.finalCaption} ${voiceCall.interimText}`.trim();
        capEl.textContent = shown || 'Listening on your microphone… click "Send Voice" to deliver live to patient.';
      }
    };
    rec.onerror = () => {};
    rec.onend = () => {
      if (voiceCall.activeCallId && !voiceCall.muted && voiceCall.recognition === rec) {
        try { rec.start(); } catch {}
      }
    };
    rec.start();
    voiceCall.recognition = rec;
  } catch {}
}

function stopLiveCaptions() {
  const rec = voiceCall.recognition;
  voiceCall.recognition = null;
  if (rec) {
    try { rec.stop(); } catch {}
  }
}

function startVoiceChunkRecorder() {
  if (!voiceCall.stream) return;
  const mime = getBestAudioMimeType();
  const rec = mime ? new MediaRecorder(voiceCall.stream, { mimeType: mime }) : new MediaRecorder(voiceCall.stream);
  voiceCall.chunks = [];
  voiceCall.chunkStartedAt = Date.now();
  rec.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) voiceCall.chunks.push(ev.data);
  };
  rec.start(250);
  voiceCall.mediaRecorder = rec;
}

async function uploadStaffAudioBlob(callId, blob, durationSec, caption = '') {
  if (!blob || blob.size < 400) {
    showToast('Audio clip too short — please speak for at least a second.', true);
    return;
  }
  const audioDataUrl = await blobToDataUrl(blob);
  const res = await apiFetch(`/api/hospital/staff/calls/${encodeURIComponent(callId)}/audio`, {
    method: 'POST',
    body: JSON.stringify({ audioDataUrl, durationSec, transcript: caption }),
  });
  storeCallAudioClip({
    id: res.audioId,
    callId,
    role: 'staff',
    staffName: state.currentUser?.name || 'Staff',
    audioDataUrl,
    durationSec,
    transcript: caption,
    ts: Date.now(),
  });
  if (res.summary) state.summary = res.summary;
  showToast('Voice clip delivered live to patient.');
  renderCallsPage();
}

async function sendCurrentVoiceChunk(callId) {
  if (!voiceCall.mediaRecorder || voiceCall.mediaRecorder.state === 'inactive') return;
  const rec = voiceCall.mediaRecorder;
  const durationSec = Math.max(1, (Date.now() - voiceCall.chunkStartedAt) / 1000);
  const caption = `${voiceCall.finalCaption} ${voiceCall.interimText}`.trim();
  voiceCall.finalCaption = '';
  voiceCall.interimText = '';
  const mime = rec.mimeType || 'audio/webm';
  const done = new Promise((resolve) => {
    rec.addEventListener('stop', resolve, { once: true });
  });
  rec.stop();
  await done;
  const blob = new Blob(voiceCall.chunks, { type: mime });
  voiceCall.chunks = [];
  try {
    await uploadStaffAudioBlob(callId, blob, durationSec, caption);
  } catch (err) {
    showToast(err.message, true);
  }
  if (voiceCall.activeCallId === callId && voiceCall.stream) {
    startVoiceChunkRecorder();
  }
}

async function startLiveVoiceCall(callId) {
  if (!hasPerm('calls:intervene')) return showToast('Permission denied: cannot start voice call.', true);
  if (!navigator.mediaDevices?.getUserMedia) {
    return showToast('Microphone access is not available in this browser.', true);
  }
  if (voiceCall.activeCallId && voiceCall.activeCallId !== callId) {
    await endLiveVoiceCall(voiceCall.activeCallId, { silent: true });
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    voiceCall.activeCallId = callId;
    voiceCall.stream = stream;
    voiceCall.muted = false;
    voiceCall.quickRecording = false;
    voiceCall.startedAt = Date.now();
    voiceCall.finalCaption = '';
    voiceCall.interimText = '';
    startVoiceChunkRecorder();
    startMicVisualizer(stream);
    startLiveCaptions();
    clearInterval(voiceCall.timerId);
    voiceCall.timerId = setInterval(() => {
      const tEl = $('#vcTimer');
      if (tEl && voiceCall.activeCallId) tEl.textContent = fmtCallTimer(Date.now() - voiceCall.startedAt);
    }, 1000);

    const res = await apiFetch(`/api/hospital/staff/calls/${encodeURIComponent(callId)}/voice-state`, {
      method: 'POST',
      body: JSON.stringify({ active: true }),
    });
    if (res.summary) state.summary = res.summary;
    showToast('Live Voice Call started. Speak and click "Send Voice" anytime.');
    renderCallsPage();
  } catch (err) {
    cleanupVoiceStream();
    showToast(err.name === 'NotAllowedError' ? 'Microphone permission denied.' : (err.message || 'Could not start voice call.'), true);
  }
}

function cleanupVoiceStream() {
  clearInterval(voiceCall.timerId);
  voiceCall.timerId = null;
  stopLiveCaptions();
  stopMicVisualizer();
  if (voiceCall.mediaRecorder && voiceCall.mediaRecorder.state !== 'inactive') {
    try { voiceCall.mediaRecorder.stop(); } catch {}
  }
  voiceCall.mediaRecorder = null;
  if (voiceCall.stream) {
    voiceCall.stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
    voiceCall.stream = null;
  }
  voiceCall.chunks = [];
  voiceCall.activeCallId = null;
  voiceCall.quickRecording = false;
  voiceCall.muted = false;
  voiceCall.finalCaption = '';
  voiceCall.interimText = '';
}

async function endLiveVoiceCall(callId, { silent = false } = {}) {
  const sendRemainder = voiceCall.activeCallId === callId && voiceCall.chunks.length > 0 && !voiceCall.muted && !silent;
  if (sendRemainder && voiceCall.mediaRecorder && voiceCall.mediaRecorder.state !== 'inactive') {
    const rec = voiceCall.mediaRecorder;
    const durationSec = Math.max(1, (Date.now() - voiceCall.chunkStartedAt) / 1000);
    const caption = `${voiceCall.finalCaption} ${voiceCall.interimText}`.trim();
    const mime = rec.mimeType || 'audio/webm';
    const done = new Promise((resolve) => rec.addEventListener('stop', resolve, { once: true }));
    rec.stop();
    await done;
    const blob = new Blob(voiceCall.chunks, { type: mime });
    if (blob.size >= 1200 && durationSec >= 0.8) {
      await uploadStaffAudioBlob(callId, blob, durationSec, caption).catch(() => {});
    }
  }
  cleanupVoiceStream();
  try {
    const res = await apiFetch(`/api/hospital/staff/calls/${encodeURIComponent(callId)}/voice-state`, {
      method: 'POST',
      body: JSON.stringify({ active: false }),
    });
    if (res.summary) state.summary = res.summary;
    if (!silent) showToast('Live Voice Call ended.');
  } catch (err) {
    if (!silent) showToast(err.message, true);
  }
  renderCallsPage();
}

function toggleVoiceMute() {
  if (!voiceCall.stream) return;
  voiceCall.muted = !voiceCall.muted;
  voiceCall.stream.getAudioTracks().forEach((t) => { t.enabled = !voiceCall.muted; });
  if (voiceCall.muted) stopLiveCaptions();
  else startLiveCaptions();
  renderCallDetailPane();
}

async function toggleQuickMicClip(callId) {
  if (!hasPerm('calls:intervene')) return showToast('Permission denied.', true);
  if (voiceCall.activeCallId === callId && !voiceCall.quickRecording) {
    await sendCurrentVoiceChunk(callId);
    return;
  }
  if (voiceCall.quickRecording && voiceCall.mediaRecorder) {
    const rec = voiceCall.mediaRecorder;
    const durationSec = Math.max(1, (Date.now() - voiceCall.chunkStartedAt) / 1000);
    const caption = `${voiceCall.finalCaption} ${voiceCall.interimText}`.trim();
    const mime = rec.mimeType || 'audio/webm';
    const done = new Promise((resolve) => rec.addEventListener('stop', resolve, { once: true }));
    rec.stop();
    await done;
    const blob = new Blob(voiceCall.chunks, { type: mime });
    cleanupVoiceStream();
    try {
      await uploadStaffAudioBlob(callId, blob, durationSec, caption);
    } catch (err) {
      showToast(err.message, true);
    }
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    voiceCall.activeCallId = callId;
    voiceCall.stream = stream;
    voiceCall.quickRecording = true;
    voiceCall.muted = false;
    voiceCall.finalCaption = '';
    voiceCall.interimText = '';
    startVoiceChunkRecorder();
    startLiveCaptions();
    renderCallDetailPane();
    showToast('Recording quick voice reply… click mic again to send.');
  } catch (err) {
    cleanupVoiceStream();
    showToast(err.name === 'NotAllowedError' ? 'Microphone permission denied.' : 'Could not access microphone.', true);
  }
}

function detectBaseUrl() {
  if (/^https?:\/\//i.test(window.location.origin)) return window.location.origin;
  return 'http://127.0.0.1:8787';
}

function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    const name = el.dataset.icon;
    const size = Number(el.dataset.iconSize) || (el.closest('.rail-item') ? 19 : 17);
    el.innerHTML = icon(name, size);
  });
}

function effectiveTheme(t = document.documentElement.dataset.theme || localStorage.getItem('wp-staff-theme') || 'system') {
  if (t === 'dark') return 'dark';
  if (t === 'light') return 'light';
  return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
}

function syncThemeToggleIcon() {
  const eff = effectiveTheme();
  const icEl = $('#themeToggleIcon');
  if (icEl) icEl.innerHTML = icon(eff === 'dark' ? 'sun' : 'moon', 17);
}

function toggleQuickTheme() {
  const eff = effectiveTheme();
  const next = eff === 'dark' ? 'light' : 'dark';
  localStorage.setItem('wp-staff-theme', next);
  localStorage.setItem('wp-staff-theme-default-v2', '1');
  document.documentElement.dataset.theme = next;
  syncThemeToggleIcon();
  if (state.activePage === 'settings') renderSettingsPage();
}

function updateLiveClock() {
  const el = $('#liveClockText');
  if (!el) return;
  const now = new Date();
  const datePart = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const timePart = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  el.textContent = `${datePart} · ${timePart}`;
}

function flashSyncCards() {
  ['#cardSchedule', '#cardQueue', '#cardTrends', '#cardJourney'].forEach((sel) => {
    const el = $(sel);
    if (!el) return;
    el.classList.remove('flash-sync');
    void el.offsetWidth;
    el.classList.add('flash-sync');
  });
}

function setMetricWithPop(sel, val) {
  const el = $(sel);
  if (!el) return;
  const next = String(val ?? 0);
  if (el.textContent !== next) {
    el.textContent = next;
    el.classList.remove('num-pop');
    void el.offsetWidth;
    el.classList.add('num-pop');
  }
}

function showToast(msg, isError = false) {
  const stack = $('#toastStack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'error' : ''}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => { el.remove(); }, 3600);
}

function playHandoffChime(isEmergency = false) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = isEmergency ? [880, 660, 880] : [659.25, 880];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t0 = ctx.currentTime + i * 0.14;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.09, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.24);
    });
    setTimeout(() => ctx.close().catch(() => {}), 900);
  } catch {}
}

function dismissAlertPopup(ticketId) {
  state.dismissedAlertIds.add(ticketId);
  try { sessionStorage.setItem('wp_dismissed_alerts', JSON.stringify([...state.dismissedAlertIds].slice(-50))); } catch {}
  renderHumanInteractionAlerts();
}

function renderHumanInteractionAlerts() {
  const dock = $('#humanAlertDock');
  if (!dock || !state.summary || !state.currentUser) {
    if (dock) dock.innerHTML = '';
    return;
  }
  const calls = state.summary.calls || [];
  const patients = state.summary.patients || [];
  const activeAlerts = (state.summary.escalations || []).filter((t) => {
    if (t.status !== 'Open') return false;
    if (state.dismissedAlertIds.has(t.id)) return false;
    const linkedCall = calls.find((c) => c.callId === t.callId);
    if (linkedCall?.humanTakeover) return false;
    return true;
  });

  if (!activeAlerts.length) {
    dock.innerHTML = '';
    return;
  }

  for (const al of activeAlerts) {
    if (!state.chimePlayedIds.has(al.id)) {
      state.chimePlayedIds.add(al.id);
      playHandoffChime(al.urgency === 'emergency');
    }
  }

  const canIntervene = hasPerm('calls:intervene');
  const canResolve = hasPerm('escalations:resolve');

  dock.innerHTML = activeAlerts.slice(0, 3).map((t) => {
    const linkedCall = calls.find((c) => c.callId === t.callId);
    const linkedPat = patients.find((p) => p.id === (t.patientId || linkedCall?.patientId));
    const displayName = linkedPat?.fullName && linkedPat.fullName !== 'Guest Caller'
      ? linkedPat.fullName
      : (linkedCall?.patientName && linkedCall.patientName !== 'Guest Caller'
        ? linkedCall.patientName
        : (t.patientName && t.patientName !== 'Guest Caller' ? t.patientName : 'Unidentified Caller'));
    const isEmerg = t.urgency === 'emergency';
    const headline = isEmerg
      ? `${displayName} — Emergency Human Assistance`
      : `${displayName} is asking for Human Interaction`;

    return `
      <div class="human-alert-card ${isEmerg ? 'emergency' : ''}" role="alert" data-alert-id="${esc(t.id)}">
        <div class="ha-top">
          <span class="ha-badge">
            <span class="pulse-dot" style="background:${isEmerg ? 'var(--coral)' : 'var(--amber)'}"></span>
            ${isEmerg ? 'Emergency Handoff' : 'Human Interaction Request'}
          </span>
          <div style="display:flex;align-items:center;gap:6px">
            <span style="font-size:11px;color:var(--text-3)">${fmtRelTime(t.createdAt)}</span>
            <button class="ha-close" data-ha-dismiss="${esc(t.id)}" type="button" aria-label="Dismiss alert">${icon('x', 13)}</button>
          </div>
        </div>
        <div class="ha-body">
          <div class="ha-avatar">${esc(initialsOf(displayName))}</div>
          <div style="min-width:0">
            <div class="ha-title">${esc(headline)}</div>
            <div class="ha-meta">${esc(linkedPat?.id || t.patientId || 'New Caller')} · ${esc(linkedPat?.phone || t.phone || 'Voice / Chat')} · ${esc(t.id)}</div>
            <div class="ha-summary">${esc(t.summary || t.reason)}</div>
          </div>
        </div>
        <div class="ha-actions">
          <button class="btn-teal pressable" style="padding:7px 13px;font-size:12px" data-ha-takeover="${esc(t.callId)}" data-ticket="${esc(t.id)}" ${!canIntervene ? 'disabled' : ''} type="button">${icon('headphones', 14)} Take Over Now</button>
          <button class="btn-outline pressable" style="padding:7px 11px;font-size:12px" data-ha-view="${esc(t.callId)}" type="button">View Call</button>
          ${canResolve ? `<button class="btn-mini ok pressable" data-ha-resolve="${esc(t.id)}" type="button">Resolve</button>` : ''}
        </div>
      </div>`;
  }).join('');

  dock.querySelectorAll('[data-ha-dismiss]').forEach((b) => {
    b.addEventListener('click', () => dismissAlertPopup(b.dataset.haDismiss));
  });
  dock.querySelectorAll('[data-ha-takeover]').forEach((b) => {
    b.addEventListener('click', async () => {
      const cid = b.dataset.haTakeover;
      dismissAlertPopup(b.dataset.ticket);
      await triggerCallTakeover(cid, true);
      state.selectedCallId = cid;
      setActivePage('calls');
      setTimeout(() => { $('#staffCallMsgInput')?.focus(); }, 100);
    });
  });
  dock.querySelectorAll('[data-ha-view]').forEach((b) => {
    b.addEventListener('click', () => {
      state.selectedCallId = b.dataset.haView;
      setActivePage('calls');
    });
  });
  dock.querySelectorAll('[data-ha-resolve]').forEach((b) => {
    b.addEventListener('click', async () => {
      try {
        const res = await apiFetch(`/api/hospital/escalations/${encodeURIComponent(b.dataset.haResolve)}`, {
          method: 'POST',
          body: JSON.stringify({ status: 'Resolved', staffNote: 'Resolved from Alert Popup' }),
        });
        if (res.summary) state.summary = res.summary;
        showToast('Human request marked resolved.');
        renderAll();
      } catch (err) { showToast(err.message, true); }
    });
  });
}

function hasPerm(perm) {
  return Boolean(state.currentUser?.permissions?.includes(perm));
}

function initialsOf(name) {
  const parts = String(name || 'WH').trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

function fmtRelTime(ts) {
  if (!ts) return 'Just now';
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (sec < 10) return 'Just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return new Date(ts).toLocaleDateString();
}

function statusBadgeHtml(status) {
  const map = {
    Confirmed: 'confirmed',
    'In Consultation': 'confirmed',
    Pending: 'pending',
    Waiting: 'pending',
    'Checked-In': 'checked-in',
    Scheduled: 'checked-in',
    Completed: 'completed',
    Cancelled: 'cancelled',
  };
  const cls = map[status] || 'pending';
  return `<span class="status-badge ${cls}">${esc(status || 'Pending')}</span>`;
}

function renderCleanEmpty(ic, title, desc, actionHtml = '') {
  return `
    <div class="empty-clean">
      <div class="empty-ic-ring">${icon(ic, 19)}</div>
      <div class="empty-title">${esc(title)}</div>
      <div class="empty-desc">${esc(desc)}</div>
      ${actionHtml ? `<div class="empty-action">${actionHtml}</div>` : ''}
    </div>`;
}

// ======================================================================
// Network, Auth & Real-Time SSE
// ======================================================================
async function apiFetch(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (state.backendToken) headers.Authorization = `Bearer ${state.backendToken}`;
  if (state.staffToken) headers['X-Staff-Token'] = state.staffToken;

  const res = await fetch(`${state.baseUrl}${path}`, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data?.code === 'STAFF_UNAUTHENTICATED') {
    state.staffToken = '';
    state.currentUser = null;
    localStorage.removeItem('wp_staff_token');
    showAuthOverlay(true);
    throw new Error(data.error || 'Staff sign-in required.');
  }
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

function showAuthOverlay(show) {
  const overlay = $('#authOverlay');
  if (overlay) overlay.hidden = !show;
}

function renderProfileHeader() {
  const u = state.currentUser;
  if (!u) return;
  $('#profileRoleLabel').textContent = u.roleLabel || 'Staff';
  $('#profileSubtitle').textContent = state.summary?.hospital?.name || u.subtitle || 'WebPilot Hospital';
  $('#pmStaffName').textContent = u.name;
  $('#pmStaffEmail').textContent = u.email;
  $('#pmRoleTag').textContent = `Role: ${u.roleLabel} (${u.permissions?.length || 0} permissions)`;
}

async function performStaffLogin(payload) {
  const errEl = $('#loginError');
  if (errEl) errEl.hidden = true;
  try {
    const res = await apiFetch('/api/staff/login', { method: 'POST', body: JSON.stringify(payload) });
    state.staffToken = res.token;
    state.currentUser = res.user;
    localStorage.setItem('wp_staff_token', res.token);
    if (res.summary) state.summary = res.summary;
    renderProfileHeader();
    showAuthOverlay(false);
    await bootstrapAuthorizedData();
    showToast(`Signed in as ${res.user.name} (${res.user.roleLabel})`);
  } catch (e) {
    if (errEl) {
      errEl.textContent = e.message;
      errEl.hidden = false;
    } else {
      showToast(e.message, true);
    }
  }
}

async function performStaffLogout() {
  try { await apiFetch('/api/staff/logout', { method: 'POST' }); } catch {}
  state.staffToken = '';
  state.currentUser = null;
  localStorage.removeItem('wp_staff_token');
  $('#profileMenu').hidden = true;
  renderHumanInteractionAlerts();
  showAuthOverlay(true);
}

async function bootstrapAuthorizedData() {
  const jobs = [loadSummary(), loadEvalReport()];
  if (hasPerm('staff:manage')) jobs.push(loadStaffUsers());
  await Promise.allSettled(jobs);
  connectSSE();
  renderAll();
}

async function loadSummary() {
  state.summary = await apiFetch('/api/hospital/state');
}

async function loadEvalReport() {
  try { state.evalReport = await apiFetch('/api/hospital/eval-report'); } catch { state.evalReport = null; }
}

async function loadStaffUsers() {
  if (!hasPerm('staff:manage')) { state.staffUsers = []; return; }
  try {
    const d = await apiFetch('/api/staff/users');
    state.staffUsers = d.users || [];
  } catch { state.staffUsers = []; }
}

function connectSSE() {
  if (eventSource) {
    try { eventSource.close(); } catch {}
    eventSource = null;
  }
  clearTimeout(sseRetryTimer);
  const qs = state.backendToken ? `?token=${encodeURIComponent(state.backendToken)}` : '';
  try {
    const es = new EventSource(`${state.baseUrl}/api/hospital/stream${qs}`);
    eventSource = es;
    es.onopen = () => { state.sseConnected = true; updateSyncIndicators(); };
    es.addEventListener('hospital', (ev) => {
      try {
        const d = JSON.parse(ev.data || '{}');
        if (d?.summary) {
          state.summary = d.summary;
          state.sseConnected = true;
          updateSyncIndicators();
          renderAll();
          if (d.reason && d.reason !== 'hello') flashSyncCards();
        }
      } catch {}
    });
    es.addEventListener('hospital_audio', (ev) => {
      try {
        const payload = JSON.parse(ev.data || '{}');
        if (!payload?.callId || !String(payload.audioDataUrl || '').startsWith('data:audio/')) return;
        storeCallAudioClip(payload);
        if (payload.role === 'user') {
          try {
            const player = new Audio(payload.audioDataUrl);
            player.play().catch(() => {});
          } catch {}
          showToast(`Incoming voice from ${payload.patientName || 'Patient'}`);
        }
        if (state.activePage === 'calls' && state.selectedCallId === payload.callId) {
          renderCallDetailPane();
        }
      } catch {}
    });
    es.onerror = () => {
      state.sseConnected = false;
      updateSyncIndicators();
      try { es.close(); } catch {}
      eventSource = null;
      sseRetryTimer = setTimeout(() => { if (state.currentUser) connectSSE(); }, 4500);
    };
  } catch {}
}

function updateSyncIndicators() {
  const escCount = state.summary?.counts?.openEscalations || 0;
  const syncRow = $('#pmSyncRow');
  const syncTxt = $('#systemStatusText');
  const pill = $('#liveSyncPill');
  const pillLbl = $('#liveSyncLabel');
  const dot = $('#notifDot');
  if (syncRow) syncRow.classList.toggle('offline', !state.sseConnected);
  if (syncTxt) syncTxt.textContent = state.sseConnected ? 'Live Sync Connected' : 'Reconnecting Sync…';
  if (pill) {
    pill.classList.toggle('offline', !state.sseConnected);
    pill.querySelector('.pulse-dot')?.classList.toggle('offline', !state.sseConnected);
  }
  if (pillLbl) pillLbl.textContent = state.sseConnected ? 'Live Sync' : 'Reconnecting';
  if (dot) {
    dot.classList.toggle('offline', !state.sseConnected);
    dot.classList.toggle('urgent', state.sseConnected && escCount > 0);
  }
}

// ======================================================================
// Navigation & Shared Filtering
// ======================================================================
function populateDepartmentSelects() {
  const docs = state.summary?.doctors || [];
  const depts = [...new Set(docs.map((d) => d.department))];
  for (const selId of ['#queueDeptFilter', '#aptDeptFilter']) {
    const sel = $(selId);
    if (!sel || sel.options.length > 1) continue;
    for (const dep of depts) {
      const opt = document.createElement('option');
      opt.value = dep;
      opt.textContent = dep;
      sel.appendChild(opt);
    }
  }
}

function setActivePage(page) {
  state.activePage = page;
  $$('#sidebarNav .rail-item').forEach((btn) => btn.classList.toggle('active', btn.dataset.page === page));
  $$('#mobileBottomNav .mbn-item').forEach((btn) => btn.classList.toggle('active', btn.dataset.page === page));
  $$('.page-view').forEach((v) => {
    const on = v.id === `view-${page}`;
    v.hidden = !on;
    v.classList.toggle('active', on);
  });
  renderActivePage();
}

function renderActivePage() {
  if (!state.summary) return;
  populateDepartmentSelects();
  updateNavBadges();
  updateSyncIndicators();
  if (state.activePage === 'overview') renderOverview();
  else if (state.activePage === 'appointments') renderAppointmentsPage();
  else if (state.activePage === 'patients') renderPatientsPage();
  else if (state.activePage === 'calls') renderCallsPage();
  else if (state.activePage === 'settings') renderSettingsPage();
}

function renderAll() {
  renderProfileHeader();
  renderActivePage();
  renderHumanInteractionAlerts();
}

function updateNavBadges() {
  const badge = $('#navCallsBadge');
  if (!badge || !state.summary) return;
  const count = state.summary.counts?.activeCalls || 0;
  badge.hidden = count === 0;
  badge.textContent = String(count);
}

// ======================================================================
// Page 1: Command Center Overview
// ======================================================================
function renderOverview() {
  const sum = state.summary;
  const c = sum.counts || {};
  const an = sum.analytics || {};
  const todayIso = sum.todayIso || localDateIso(0);

  $('#heroNewAptBtn').disabled = !hasPerm('appointments:write');

  // 1. Today's Schedule
  const allApts = [...(sum.appointments || [])].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const todayApts = allApts.filter((a) => a.dateIso === todayIso && a.status !== 'Cancelled');
  const schedList = (todayApts.length ? todayApts : allApts.filter((a) => a.status !== 'Cancelled')).slice(0, 5);
  $('#scheduleDateChip').textContent = todayApts.length ? `Today (${todayApts.length})` : (schedList.length ? 'Upcoming' : 'Today');

  const schedBody = $('#todayScheduleBody');
  if (!schedList.length) {
    schedBody.innerHTML = renderCleanEmpty(
      'calendar',
      'No appointments scheduled yet',
      'Waiting for a patient to book via the WebPilot Health Chrome extension.',
      hasPerm('appointments:write') ? `<button class="btn-mini pressable" id="emptyBookBtn" type="button">+ Schedule Manually</button>` : ''
    );
    $('#emptyBookBtn')?.addEventListener('click', openBookAppointmentModal);
  } else {
    schedBody.innerHTML = `
      <div class="timeline-list">
        ${schedList.map((a) => `
          <div class="timeline-row ${a.status === 'Checked-In' ? 'active-consult' : ''}" data-apt-id="${esc(a.id)}">
            <div class="timeline-time">${esc(a.time)}</div>
            <div class="timeline-track-cell"><span class="timeline-dot"></span></div>
            <div class="tl-pat">
              <span class="tl-avatar">${esc(initialsOf(a.patientName))}</span>
              <div style="min-width:0">
                <div class="tl-name">${esc(a.patientName)}</div>
                <div class="tl-sub">${esc(a.doctorName)} · ${esc(a.department)}${a.dateIso !== todayIso ? ` (${esc(a.date)})` : ''}</div>
              </div>
            </div>
            ${statusBadgeHtml(a.status)}
          </div>`).join('')}
      </div>`;
    schedBody.querySelectorAll('[data-apt-id]').forEach((row) => row.addEventListener('click', () => openAppointmentQuickModal(row.dataset.aptId)));
  }

  // 2. Live Patient Queue
  const queueBody = $('#liveQueueBody');
  const activeCalls = (sum.calls || [])
    .filter((call) => !state.queueDeptFilter || (call.extracted?.department || '').toLowerCase() === state.queueDeptFilter.toLowerCase())
    .sort((a, b) => (!a.endedAt === !b.endedAt ? (b.updatedAt || b.startedAt) - (a.updatedAt || a.startedAt) : (a.endedAt ? 1 : -1)))
    .slice(0, 4);
  const canIntervene = hasPerm('calls:intervene');

  if (!activeCalls.length) {
    queueBody.innerHTML = renderCleanEmpty(
      'radio',
      'Listening for caller conversations',
      'Live patient calls, AI triage intake, and human takeover requests will appear here in real time.'
    );
  } else {
    queueBody.innerHTML = `
      <div class="queue-list">
        ${activeCalls.map((call, idx) => {
          const lastText = (call.transcript || []).slice(-1)[0]?.text || '';
          const req = call.currentRequest || lastText || 'Hospital reception conversation';
          const badgeCls = call.humanTakeover ? 'staff' : call.urgency === 'emergency' ? 'escalated' : !call.endedAt ? 'live' : 'completed';
          const badgeLbl = call.humanTakeover ? 'Staff Active' : call.urgency === 'emergency' ? 'Urgent' : !call.endedAt ? 'Live' : 'Ended';
          return `
            <div class="queue-row ${idx === 0 && !call.endedAt ? 'highlighted' : ''}" data-q-call="${esc(call.callId)}">
              <div class="q-left">
                <span class="tl-avatar">${esc(initialsOf(call.patientName))}</span>
                <div class="q-meta">
                  <div class="q-name">${esc(call.patientName || 'Guest Caller')}</div>
                  <div class="q-req" title="${esc(req)}">${esc(req)}</div>
                </div>
              </div>
              <div class="q-right">
                <span class="status-badge ${badgeCls}">${badgeLbl}</span>
                <div class="q-wait"><small>${call.turnCount || 0} turns</small><strong>${fmtRelTime(call.updatedAt || call.startedAt)}</strong></div>
                ${canIntervene ? `<button class="btn-mini pressable" data-q-take="${esc(call.callId)}" type="button">${call.humanTakeover ? 'Open' : 'Intervene'}</button>` : ''}
              </div>
            </div>`;
        }).join('')}
      </div>`;

    queueBody.querySelectorAll('[data-q-call]').forEach((row) => {
      row.addEventListener('click', (e) => {
        const takeBtn = e.target.closest('[data-q-take]');
        const cid = row.dataset.qCall;
        state.selectedCallId = cid;
        if (takeBtn && canIntervene) triggerCallTakeover(cid, true).then(() => setActivePage('calls'));
        else setActivePage('calls');
      });
    });
  }

  // 3. Appointment Trends
  renderAppointmentTrendsChart();

  // 4. Patient Journey Overview
  const f = an.journeyFunnel || {};
  const hasAnyPat = (c.patients || 0) > 0;
  const stages = [
    { key: 'registration', title: 'Registration', count: f.registration || 0 },
    { key: 'verification', title: 'Verification', count: f.verification || 0 },
    { key: 'appointment', title: 'Appointment', count: f.appointment || 0 },
    { key: 'check_in', title: 'Check-In', count: f.check_in || 0 },
    { key: 'consultation', title: 'Consultation', count: f.consultation || 0 },
    { key: 'follow_up', title: 'Follow-Up', count: f.follow_up || 0 },
  ];
  const highestActiveIdx = stages.reduce((best, st, idx) => (st.count > 0 ? idx : best), -1);

  $('#overviewJourneyTrack').innerHTML = `
    <div class="jo-track">
      ${stages.map((st, idx) => {
        const cls = !hasAnyPat ? '' : st.count > 0 && idx < highestActiveIdx ? 'done' : st.count > 0 ? 'active' : '';
        const statusText = !hasAnyPat ? '0 patients' : `${st.count} patient${st.count === 1 ? '' : 's'}`;
        return `
          <div class="jo-step ${cls}" data-jo-stage="${esc(st.key)}" title="View patients at ${esc(st.title)}">
            <div class="jo-circle">${cls === 'done' ? icon('check', 14) : idx + 1}</div>
            <div class="jo-lbl">${esc(st.title)}</div>
            <span class="jo-chip">${esc(statusText)}</span>
          </div>`;
      }).join('')}
    </div>`;
  $$('#overviewJourneyTrack [data-jo-stage]').forEach((el) => {
    el.addEventListener('click', () => { state.patStageFilter = el.dataset.joStage; setActivePage('patients'); });
  });

  // 5. Floor & Wing Status (real dynamic OPD rooms)
  const queueMap = sum.opdQueue || {};
  const deptEntries = Object.entries(queueMap).slice(0, 6);
  $('#floorDeptList').innerHTML = deptEntries.map(([dept, q]) => {
    const waiting = q.waitingCount || 0;
    return `
      <div class="fs-row">
        <span class="fs-dept"><span class="fs-dot ${waiting > 0 ? 'busy' : ''}"></span>${esc(dept)}</span>
        <span class="fs-val">${waiting > 0 ? `${waiting} waiting` : 'Open'}</span>
      </div>`;
  }).join('');

  // 6. Right Rail Stat Cards with Pop Transition
  setMetricWithPop('#statPatientsVal', c.patients ?? 0);
  setMetricWithPop('#statCallsVal', c.activeCalls ?? 0);
  setMetricWithPop('#statAlertsVal', c.openEscalations ?? 0);
}

function renderAppointmentTrendsChart() {
  const host = $('#appointmentChartHost');
  const tooltip = $('#chartTooltip');
  if (!host || !state.summary) return;

  const seriesMap = state.summary.analytics?.appointmentSeries || {};
  const points = seriesMap[state.chartRange] || seriesMap.daily || [];
  const totalCount = points.reduce((s, p) => s + (p.count || 0), 0);

  $('#trendsSubtitle').textContent =
    state.chartRange === 'daily' ? 'Last 7 days activity'
      : state.chartRange === 'weekly' ? 'Last 6 weeks activity'
        : 'Last 6 months activity';

  const deltaEl = $('#trendsDeltaBadge');
  if (totalCount === 0) {
    deltaEl.textContent = 'No bookings yet';
  } else {
    const prev = points[points.length - 2]?.count || 0;
    const cur = points[points.length - 1]?.count || 0;
    const pct = prev > 0 ? Math.round(((cur - prev) / prev) * 100) : (cur > 0 ? 100 : 0);
    deltaEl.textContent = `${pct >= 0 ? '↗ +' : '↘ '}${pct}% latest`;
  }

  const W = 540;
  const H = 152;
  const padL = 30;
  const padR = 14;
  const padT = 20;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const rawMax = Math.max(...points.map((p) => p.count), 4);
  const yMax = Math.ceil(rawMax * 1.25);

  let gridHtml = '';
  for (let i = 0; i <= 4; i++) {
    const val = Math.round((yMax / 4) * i);
    const y = padT + plotH - (val / yMax) * plotH;
    gridHtml += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(16, 185, 129, 0.13)" />`;
    gridHtml += `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#809aa1" font-size="11">${val}</text>`;
  }

  const slotW = points.length > 1 ? plotW / (points.length - 1) : plotW;
  const coords = points.map((p, idx) => {
    const cx = points.length > 1 ? padL + slotW * idx : padL + plotW / 2;
    const y = padT + plotH - (p.count / yMax) * plotH;
    return { ...p, cx, y };
  });

  let linePath = '';
  let areaPath = '';
  if (coords.length > 0) {
    linePath = `M ${coords[0].cx.toFixed(1)} ${coords[0].y.toFixed(1)}`;
    for (let i = 0; i < coords.length - 1; i++) {
      const a = coords[i];
      const b = coords[i + 1];
      const mx = (a.cx + b.cx) / 2;
      linePath += ` C ${mx.toFixed(1)} ${a.y.toFixed(1)}, ${mx.toFixed(1)} ${b.y.toFixed(1)}, ${b.cx.toFixed(1)} ${b.y.toFixed(1)}`;
    }
    const baseLineY = (padT + plotH).toFixed(1);
    areaPath = `${linePath} L ${coords[coords.length - 1].cx.toFixed(1)} ${baseLineY} L ${coords[0].cx.toFixed(1)} ${baseLineY} Z`;
  }

  const labelsHtml = coords.map((c) => `
    <text x="${c.cx.toFixed(1)}" y="${(H - 6).toFixed(1)}" text-anchor="middle" fill="#6c878e" font-size="11">${esc(c.label)}</text>`).join('');

  const dotsHtml = coords.map((c, idx) => `
    <g class="trend-pt" data-idx="${idx}" style="cursor:pointer">
      <circle cx="${c.cx.toFixed(1)}" cy="${c.y.toFixed(1)}" r="14" fill="transparent" />
      <circle class="trend-dot-halo" cx="${c.cx.toFixed(1)}" cy="${c.y.toFixed(1)}" r="5" fill="#14b8a6" />
      <circle cx="${c.cx.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4.2" fill="#ffffff" stroke="#0f9d8a" stroke-width="2.2" />
    </g>`).join('');

  host.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Appointment Trends Chart">
      <defs>
        <linearGradient id="tealAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#14b8a6" stop-opacity="0.32" />
          <stop offset="100%" stop-color="#14b8a6" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      ${gridHtml}
      <line id="chartCrosshairLine" class="chart-crosshair" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" opacity="0" />
      ${areaPath ? `<path d="${areaPath}" fill="url(#tealAreaGrad)" />` : ''}
      ${linePath ? `<path class="trend-line-anim" d="${linePath}" fill="none" stroke="#0f9d8a" stroke-width="2.4" stroke-linecap="round" />` : ''}
      ${labelsHtml}
      ${dotsHtml}
    </svg>
    ${totalCount === 0 ? '<div class="chart-zero-note">Waiting for first booking from extension</div>' : ''}`;

  const crossEl = host.querySelector('#chartCrosshairLine');
  const showTip = (idx, evt) => {
    const pt = coords[idx];
    if (!pt || !tooltip) return;
    if (crossEl) {
      crossEl.setAttribute('x1', pt.cx.toFixed(1));
      crossEl.setAttribute('x2', pt.cx.toFixed(1));
      crossEl.setAttribute('opacity', '1');
    }
    tooltip.innerHTML = `<div class="ct-title">${esc(pt.fullLabel || pt.label)}</div><div>Appointments: <strong>${pt.count}</strong> · Confirmed: ${pt.confirmed ?? 0}</div>`;
    tooltip.hidden = false;
    const rect = host.getBoundingClientRect();
    const relX = evt ? evt.clientX - rect.left : (pt.cx / W) * rect.width;
    const relY = evt ? evt.clientY - rect.top : (pt.y / H) * rect.height;
    tooltip.style.left = `${Math.max(8, Math.min(rect.width - 185, relX - 75))}px`;
    tooltip.style.top = `${Math.max(0, relY - 52)}px`;
  };

  host.querySelectorAll('.trend-pt').forEach((el) => {
    el.addEventListener('mouseenter', (e) => showTip(Number(el.dataset.idx), e));
    el.addEventListener('mousemove', (e) => showTip(Number(el.dataset.idx), e));
    el.addEventListener('mouseleave', () => {
      if (tooltip) tooltip.hidden = true;
      if (crossEl) crossEl.setAttribute('opacity', '0');
    });
  });
}

// ======================================================================
// Modals: Urgent Alerts & Staff Booking/Editing
// ======================================================================
function openEscalationsModal() {
  const sum = state.summary;
  if (!sum) return;
  const openEsc = (sum.escalations || []).filter((e) => e.status === 'Open');
  const resolvedEsc = (sum.escalations || []).filter((e) => e.status !== 'Open').slice(0, 4);
  const canResolve = hasPerm('escalations:resolve');
  const canIntervene = hasPerm('calls:intervene');

  $('#modalIconWrap').className = 'card-ic coral';
  $('#modalIconWrap').innerHTML = icon('alert-triangle', 18);
  $('#modalTitle').textContent = `Urgent Alerts (${openEsc.length} Open)`;
  $('#modalSub').textContent = 'Review escalated callers, intervene directly, or mark resolved.';

  $('#modalBody').innerHTML = `
    ${openEsc.length ? openEsc.map((t) => `
      <div class="esc-item ${t.urgency === 'emergency' ? 'emergency' : ''}">
        <div class="esc-item-top">
          <div><strong>${esc(t.patientName || 'Guest Caller')}</strong> · <span style="font-size:12px;color:var(--text-3)">${esc(t.id)} (${esc(t.assignedTo)})</span></div>
          <span class="status-badge ${t.urgency === 'emergency' ? 'escalated' : 'pending'}">${esc(t.urgency.toUpperCase())}</span>
        </div>
        <div style="font-size:13px">${esc(t.reason)}</div>
        <div style="font-size:12px;color:var(--text-2)">${esc(t.summary)} · Phone: ${esc(t.phone || '—')} · ${fmtRelTime(t.createdAt)}</div>
        <div class="actions-cell" style="margin-top:4px">
          <button class="btn-mini pressable" data-esc-takeover="${esc(t.callId)}" ${!canIntervene ? 'disabled' : ''} type="button">Take Over Call</button>
          <button class="btn-mini ok pressable" data-esc-resolve="${esc(t.id)}" ${!canResolve ? 'disabled' : ''} type="button">Mark Resolved</button>
        </div>
      </div>`).join('') : renderCleanEmpty('check', 'All clear — zero open urgent alerts', 'Emergency symptoms or human handoff requests from the extension appear here immediately.')}
    ${resolvedEsc.length ? `
      <div style="margin-top:6px;font-size:12px;font-weight:600;color:var(--text-3)">Recently Resolved</div>
      ${resolvedEsc.map((t) => `
        <div class="esc-item">
          <div class="esc-item-top"><span>${esc(t.id)} · ${esc(t.patientName)}</span><span class="status-badge completed">Resolved</span></div>
          <div style="font-size:12px;color:var(--text-2)">${esc(t.reason)}</div>
        </div>`).join('')}` : ''}
  `;
  $('#modalBackdrop').hidden = false;

  $('#modalBody').querySelectorAll('[data-esc-takeover]').forEach((b) => {
    b.addEventListener('click', async () => {
      const cid = b.dataset.escTakeover;
      $('#modalBackdrop').hidden = true;
      await triggerCallTakeover(cid, true);
      state.selectedCallId = cid;
      setActivePage('calls');
    });
  });

  $('#modalBody').querySelectorAll('[data-esc-resolve]').forEach((b) => {
    b.addEventListener('click', async () => {
      try {
        const res = await apiFetch(`/api/hospital/escalations/${encodeURIComponent(b.dataset.escResolve)}`, {
          method: 'POST',
          body: JSON.stringify({ status: 'Resolved', staffNote: 'Handled via Staff Desk' }),
        });
        if (res.summary) state.summary = res.summary;
        showToast('Escalation ticket resolved.');
        openEscalationsModal();
        renderActivePage();
      } catch (e) { showToast(e.message, true); }
    });
  });
}

function openAppointmentQuickModal(aptId) {
  const apt = (state.summary?.appointments || []).find((a) => a.id === aptId);
  if (!apt) return;
  const canWrite = hasPerm('appointments:write');
  const docs = state.summary?.doctors || [];

  $('#modalIconWrap').className = 'card-ic mint';
  $('#modalIconWrap').innerHTML = icon('calendar', 18);
  $('#modalTitle').textContent = `${apt.patientName} · ${apt.id}`;
  $('#modalSub').textContent = `${apt.doctorName} (${apt.department}) · Token ${apt.tokenNumber}`;

  $('#modalBody').innerHTML = `
    <div class="info-grid">
      <div class="info-box"><div class="info-lbl">Status</div><div class="info-val">${statusBadgeHtml(apt.status)}</div></div>
      <div class="info-box"><div class="info-lbl">Schedule</div><div class="info-val">${esc(apt.date)} · ${esc(apt.time)}</div></div>
      <div class="info-box"><div class="info-lbl">Location</div><div class="info-val">${esc(apt.location)}</div></div>
    </div>
    <form id="quickAptEditForm" style="display:flex;flex-direction:column;gap:12px">
      <div class="form-2col">
        <label class="field-group"><span>Doctor</span>
          <select id="qaDoctor" ${!canWrite ? 'disabled' : ''}>
            ${docs.map((d) => `<option value="${esc(d.id)}" ${d.id === apt.doctorId ? 'selected' : ''}>${esc(d.name)} (${esc(d.department)})</option>`).join('')}
          </select>
        </label>
        <label class="field-group"><span>Status</span>
          <select id="qaStatus" ${!canWrite ? 'disabled' : ''}>
            ${['Confirmed', 'Pending', 'Checked-In', 'Completed', 'Cancelled'].map((s) => `<option ${apt.status === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="form-2col">
        <label class="field-group"><span>Date</span><input id="qaDate" type="date" value="${esc(apt.dateIso || localDateIso(0))}" ${!canWrite ? 'disabled' : ''} /></label>
        <label class="field-group"><span>Time Slot</span>
          <select id="qaTime" ${!canWrite ? 'disabled' : ''}>
            ${['09:30 AM', '10:30 AM', '11:30 AM', '02:30 PM', '04:30 PM', '06:00 PM'].concat(apt.time ? [apt.time] : []).filter((v, i, a) => a.indexOf(v) === i).map((t) => `<option ${apt.time === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="actions-cell" style="justify-content:space-between;margin-top:4px">
        <button class="btn-secondary pressable" id="qaSendReminder" type="button" ${!canWrite ? 'disabled' : ''}>${icon('bell', 15)} Send Reminder</button>
        <div class="actions-cell">
          <button class="btn-secondary pressable" id="qaOpenPat" type="button">View Patient</button>
          <button class="btn-teal pressable" type="submit" ${!canWrite ? 'disabled' : ''}>Save &amp; Sync</button>
        </div>
      </div>
    </form>`;
  $('#modalBackdrop').hidden = false;

  $('#qaOpenPat')?.addEventListener('click', () => { $('#modalBackdrop').hidden = true; state.selectedPatientId = apt.patientId; setActivePage('patients'); });
  $('#qaSendReminder')?.addEventListener('click', async () => {
    try {
      const res = await apiFetch('/api/hospital/outreach/reminder', { method: 'POST', body: JSON.stringify({ appointmentId: apt.id }) });
      if (res.summary) state.summary = res.summary;
      showToast(`Reminder dispatched for ${apt.patientName} & synced.`);
      renderActivePage();
    } catch (e) { showToast(e.message, true); }
  });
  $('#quickAptEditForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch(`/api/hospital/staff/appointments/${encodeURIComponent(apt.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ doctorId: $('#qaDoctor').value, status: $('#qaStatus').value, dateIso: $('#qaDate').value, time: $('#qaTime').value }),
      });
      if (res.summary) state.summary = res.summary;
      $('#modalBackdrop').hidden = true;
      showToast(`Updated ${apt.id} and synced with extension.`);
      renderActivePage();
    } catch (err) { showToast(err.message, true); }
  });
}

function openBookAppointmentModal() {
  if (!hasPerm('appointments:write')) return showToast('Permission denied: your role cannot book appointments.', true);
  const pats = state.summary?.patients || [];
  const docs = state.summary?.doctors || [];
  $('#modalIconWrap').className = 'card-ic mint';
  $('#modalIconWrap').innerHTML = icon('calendar-plus', 18);
  $('#modalTitle').textContent = 'New Appointment';
  $('#modalSub').textContent = 'Saves to central database and pushes immediately to the patient extension.';

  $('#modalBody').innerHTML = `
    <form id="staffBookForm" style="display:flex;flex-direction:column;gap:12px">
      ${pats.length ? `
        <label class="field-group"><span>Existing Patient (or enter new patient below)</span>
          <select id="sbPatientId">
            <option value="">— Register New Patient Below —</option>
            ${pats.map((p) => `<option value="${esc(p.id)}">${esc(p.id)} · ${esc(p.fullName)} (${esc(p.phone || 'no phone')})</option>`).join('')}
          </select>
        </label>` : '<input id="sbPatientId" type="hidden" value="" />'}
      <div class="form-2col">
        <label class="field-group"><span>Patient Full Name</span><input id="sbPatientName" type="text" placeholder="e.g. Hardik Sharma" /></label>
        <label class="field-group"><span>Mobile Phone</span><input id="sbPatientPhone" type="text" placeholder="+91 98..." /></label>
      </div>
      <div class="form-2col">
        <label class="field-group"><span>Specialist Doctor</span>
          <select id="sbDoctorId">${docs.map((d) => `<option value="${esc(d.id)}">${esc(d.name)} · ${esc(d.department)}</option>`).join('')}</select>
        </label>
        <label class="field-group"><span>Status</span>
          <select id="sbStatus"><option>Confirmed</option><option>Pending</option><option>Checked-In</option></select>
        </label>
      </div>
      <div class="form-2col">
        <label class="field-group"><span>Date</span><input id="sbDate" type="date" value="${localDateIso(0)}" required /></label>
        <label class="field-group"><span>Time</span>
          <select id="sbTime">${['09:30 AM', '10:30 AM', '11:30 AM', '02:30 PM', '04:30 PM', '06:00 PM'].map((t) => `<option>${t}</option>`).join('')}</select>
        </label>
      </div>
      <label class="field-group"><span>Notes</span><input id="sbNotes" type="text" placeholder="Optional clinical or desk notes" /></label>
      <button class="btn-teal full-btn pressable" type="submit">Confirm Appointment &amp; Sync</button>
    </form>`;
  $('#modalBackdrop').hidden = false;

  $('#staffBookForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/hospital/staff/appointments', {
        method: 'POST',
        body: JSON.stringify({
          patientId: $('#sbPatientId').value || undefined,
          patientName: $('#sbPatientName').value.trim(),
          phone: $('#sbPatientPhone').value.trim(),
          doctorId: $('#sbDoctorId').value,
          status: $('#sbStatus').value,
          dateIso: $('#sbDate').value,
          time: $('#sbTime').value,
          notes: $('#sbNotes').value.trim(),
        }),
      });
      if (res.summary) state.summary = res.summary;
      $('#modalBackdrop').hidden = true;
      showToast(`Booked ${res.appointment?.id} (${res.appointment?.patientName}) — synced live!`);
      renderActivePage();
    } catch (err) { showToast(err.message, true); }
  });
}

function openRegisterPatientModal(existingPat = null) {
  if (!hasPerm('patients:write')) return showToast('Permission denied: your role cannot modify patient records.', true);
  const isEdit = Boolean(existingPat);
  $('#modalIconWrap').className = 'card-ic mint';
  $('#modalIconWrap').innerHTML = icon(isEdit ? 'edit-2' : 'user-check', 18);
  $('#modalTitle').textContent = isEdit ? `Edit Patient · ${existingPat.fullName}` : 'Register New Patient';
  $('#modalSub').textContent = 'Saves cleanly and syncs immediately to the patient extension.';

  $('#modalBody').innerHTML = `
    <form id="staffPatForm" style="display:flex;flex-direction:column;gap:12px">
      <div class="form-2col">
        <label class="field-group"><span>Full Name</span><input id="spName" type="text" value="${esc(existingPat?.fullName || '')}" required placeholder="e.g. Hardik Sharma" /></label>
        <label class="field-group"><span>Phone</span><input id="spPhone" type="text" value="${esc(existingPat?.phone || '')}" placeholder="+91 98..." /></label>
      </div>
      <div class="form-2col">
        <label class="field-group"><span>Age</span><input id="spAge" type="number" value="${esc(existingPat?.age || '')}" placeholder="24" /></label>
        <label class="field-group"><span>Gender</span>
          <select id="spGender"><option value="">Select</option>${['Male', 'Female', 'Other'].map((g) => `<option ${existingPat?.gender === g ? 'selected' : ''}>${g}</option>`).join('')}</select>
        </label>
      </div>
      <div class="form-2col">
        <label class="field-group"><span>Preferred Language</span>
          <select id="spLang">${['Hinglish', 'English', 'Hindi'].map((l) => `<option ${existingPat?.preferredLanguage === l ? 'selected' : ''}>${l}</option>`).join('')}</select>
        </label>
        <label class="field-group"><span>Journey Stage</span>
          <select id="spStage">${JOURNEY_STAGES.map((s) => `<option value="${s.key}" ${existingPat?.journeyStage === s.key ? 'selected' : ''}>${s.label}</option>`).join('')}</select>
        </label>
      </div>
      <div class="form-2col">
        <label class="field-group"><span>Chief Complaint</span><input id="spComplaint" type="text" value="${esc(existingPat?.preVisitIntake?.chiefComplaint || '')}" placeholder="Symptoms / reason" /></label>
        <label class="field-group"><span>Insurance / TPA</span><input id="spInsurance" type="text" value="${esc(existingPat?.preVisitIntake?.insuranceProvider || '')}" placeholder="Star Health / CGHS / Self-pay" /></label>
      </div>
      <button class="btn-teal full-btn pressable" type="submit">${isEdit ? 'Save Patient Changes' : 'Register Patient & Sync'}</button>
    </form>`;
  $('#modalBackdrop').hidden = false;

  $('#staffPatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const payload = {
        fullName: $('#spName').value.trim(),
        phone: $('#spPhone').value.trim(),
        age: $('#spAge').value ? Number($('#spAge').value) : null,
        gender: $('#spGender').value,
        preferredLanguage: $('#spLang').value,
        journeyStage: $('#spStage').value,
        preVisitIntake: { chiefComplaint: $('#spComplaint').value.trim(), insuranceProvider: $('#spInsurance').value.trim() },
        chiefComplaint: $('#spComplaint').value.trim(),
        insuranceProvider: $('#spInsurance').value.trim(),
      };
      const res = isEdit
        ? await apiFetch(`/api/hospital/staff/patients/${encodeURIComponent(existingPat.id)}`, { method: 'PATCH', body: JSON.stringify(payload) })
        : await apiFetch('/api/hospital/staff/patients', { method: 'POST', body: JSON.stringify(payload) });
      if (res.summary) state.summary = res.summary;
      if (res.patient?.id) state.selectedPatientId = res.patient.id;
      $('#modalBackdrop').hidden = true;
      showToast(`${isEdit ? 'Updated' : 'Registered'} ${res.patient?.fullName} — synced live!`);
      renderActivePage();
    } catch (err) { showToast(err.message, true); }
  });
}

// ======================================================================
// Page 2: Appointments
// ======================================================================
function renderAppointmentsPage() {
  const sum = state.summary;
  const canWrite = hasPerm('appointments:write');
  const q = state.searchQuery.toLowerCase();
  const todayIso = sum.todayIso || localDateIso(0);

  if ($('#aptDeptFilter')) $('#aptDeptFilter').value = state.aptDeptFilter;

  const list = (sum.appointments || []).filter((a) => {
    if (state.aptStatusFilter === 'today' && a.dateIso !== todayIso) return false;
    else if (state.aptStatusFilter !== 'all' && state.aptStatusFilter !== 'today' && a.status !== state.aptStatusFilter) return false;
    if (state.aptDeptFilter && a.department !== state.aptDeptFilter) return false;
    if (q) {
      const hay = `${a.id} ${a.patientName} ${a.doctorName} ${a.department} ${a.tokenNumber}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  $('#newAppointmentBtn').disabled = !canWrite;
  const host = $('#appointmentsTableHost');
  if (!list.length) {
    host.innerHTML = renderCleanEmpty(
      'calendar',
      sum.appointments?.length ? 'No appointments match this filter' : 'No appointments recorded yet',
      sum.appointments?.length
        ? 'Clear your status, department, or search filter.'
        : 'Book a consultation from the Chrome extension or click "New Appointment" above.'
    );
    return;
  }

  host.innerHTML = `
    <div class="table-wrap">
      <table class="clean-table">
        <thead><tr><th>ID / Token</th><th>Patient</th><th>Doctor &amp; Dept</th><th>Schedule</th><th>Status</th><th>Staff Actions</th></tr></thead>
        <tbody id="fullAptsBody">
          ${list.map((a) => `
            <tr data-apt-row="${esc(a.id)}">
              <td><div style="font-weight:600;color:var(--text)">${esc(a.id)}</div><div style="font-size:11.5px;color:var(--teal-dark)">Token ${esc(a.tokenNumber)}</div></td>
              <td><div class="pat-cell"><span class="avatar-circle">${esc(initialsOf(a.patientName))}</span><div><div>${esc(a.patientName)}</div><div style="font-size:11.5px;color:var(--text-3)">${esc(a.patientId)}</div></div></div></td>
              <td><div style="color:var(--text);font-weight:500">${esc(a.doctorName)}</div><div style="font-size:11.5px;color:var(--text-3)">${esc(a.department)} · ${esc(a.location)}</div></td>
              <td>${esc(a.date)} · ${esc(a.time)}</td>
              <td>${statusBadgeHtml(a.status)}</td>
              <td onclick="event.stopPropagation()">
                <div class="actions-cell">
                  ${a.status !== 'Checked-In' && a.status !== 'Completed' && a.status !== 'Cancelled' ? `<button class="btn-mini ok pressable" data-apt-quick="Checked-In" data-id="${esc(a.id)}" ${!canWrite ? 'disabled' : ''} type="button">Check-In</button>` : ''}
                  ${a.status === 'Pending' ? `<button class="btn-mini pressable" data-apt-quick="Confirmed" data-id="${esc(a.id)}" ${!canWrite ? 'disabled' : ''} type="button">Confirm</button>` : ''}
                  <button class="btn-mini pressable" data-apt-edit="${esc(a.id)}" type="button">Manage</button>
                  ${a.status !== 'Cancelled' && a.status !== 'Completed' ? `<button class="btn-mini danger pressable" data-apt-quick="Cancelled" data-id="${esc(a.id)}" ${!canWrite ? 'disabled' : ''} type="button">Cancel</button>` : ''}
                </div>
              </td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;

  host.querySelectorAll('[data-apt-row]').forEach((tr) => tr.addEventListener('click', () => openAppointmentQuickModal(tr.dataset.aptRow)));
  host.querySelectorAll('[data-apt-edit]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); openAppointmentQuickModal(b.dataset.aptEdit); }));
  host.querySelectorAll('[data-apt-quick]').forEach((b) => {
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        const res = await apiFetch(`/api/hospital/staff/appointments/${encodeURIComponent(b.dataset.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: b.dataset.aptQuick }),
        });
        if (res.summary) state.summary = res.summary;
        showToast(`Updated ${b.dataset.id} -> ${b.dataset.aptQuick}`);
        renderAppointmentsPage();
      } catch (err) { showToast(err.message, true); }
    });
  });
}

// ======================================================================
// Page 3: Patients (with Accessible Audit History)
// ======================================================================
function renderPatientsPage() {
  const sum = state.summary;
  const q = state.searchQuery.toLowerCase();
  const canWrite = hasPerm('patients:write');

  $('#newPatientBtn').disabled = !canWrite;
  $('#patStageFilter').value = state.patStageFilter;

  const list = (sum.patients || []).filter((p) => {
    if (state.patStageFilter && p.journeyStage !== state.patStageFilter) return false;
    if (q) {
      const hay = `${p.id} ${p.fullName} ${p.phone} ${p.preVisitIntake?.chiefComplaint || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  $('#patCountBadge').textContent = String(list.length);
  if (!state.selectedPatientId || !list.some((x) => x.id === state.selectedPatientId)) {
    state.selectedPatientId = list[0]?.id || null;
  }

  $('#patientsDirectoryList').innerHTML = list.length ? list.map((p) => `
    <button class="entity-item ${p.id === state.selectedPatientId ? 'active' : ''}" data-pat-id="${esc(p.id)}" type="button">
      <div style="display:flex;align-items:center;gap:10px;min-width:0">
        <span class="avatar-circle">${esc(initialsOf(p.fullName))}</span>
        <div style="min-width:0">
          <div class="ei-name">${esc(p.fullName)}</div>
          <div class="ei-meta">${esc(p.id)} · ${p.age ? `${p.age}y` : 'Age —'} · ${esc(p.phone || 'Unverified')}</div>
        </div>
      </div>
      <span class="status-badge ${p.verified ? 'confirmed' : 'pending'}">${esc(JOURNEY_STAGES.find((s) => s.key === p.journeyStage)?.label || 'Reg')}</span>
    </button>`).join('')
    : renderCleanEmpty('users', 'No patients yet', 'Patients register live as soon as they speak or chat in WebPilot Health.');

  $$('#patientsDirectoryList [data-pat-id]').forEach((b) => {
    b.addEventListener('click', () => { state.selectedPatientId = b.dataset.patId; renderPatientsPage(); });
  });

  renderPatientDetailPane(canWrite);
}

function renderPatientDetailPane(canWrite) {
  const pane = $('#patientDetailPane');
  const sum = state.summary;
  const p = (sum.patients || []).find((x) => x.id === state.selectedPatientId);
  if (!p) {
    pane.innerHTML = renderCleanEmpty('user', 'No patient selected', 'Once a patient speaks with the extension or is registered here, their intake, visits, reports, and audit history appear here.');
    return;
  }

  const patApts = (sum.appointments || []).filter((a) => a.patientId === p.id);
  const patAudit = (sum.auditLog || []).filter((a) => a.patientId === p.id);
  const curStageOrder = STAGE_INDEX[p.journeyStage] || 1;

  pane.innerHTML = `
    <div class="detail-header">
      <div style="display:flex;align-items:center;gap:13px">
        <span class="avatar-circle" style="width:44px;height:44px;font-size:14px">${esc(initialsOf(p.fullName))}</span>
        <div>
          <h2 style="margin:0;font-size:18px;font-weight:600">${esc(p.fullName)} <span class="status-badge ${p.verified ? 'confirmed' : 'pending'}">${p.verified ? 'Verified' : 'Unverified'}</span></h2>
          <div style="font-size:12px;color:var(--text-2);margin-top:2px">${esc(p.id)} · ${p.age ? `${p.age} yrs` : 'Age —'} · ${esc(p.gender || '—')} · ${esc(p.preferredLanguage || 'Hinglish')} · ${esc(p.phone || 'No phone')}</div>
        </div>
      </div>
      <div class="actions-cell">
        <button class="btn-secondary pressable" id="toggleVerifyPatBtn" ${!canWrite ? 'disabled' : ''} type="button">${p.verified ? 'Verified' : 'Verify'}</button>
        <button class="btn-teal pressable" id="editPatDetailBtn" ${!canWrite ? 'disabled' : ''} type="button">${icon('edit-2', 14)} Edit</button>
      </div>
    </div>

    <div style="font-size:11.5px;color:var(--text-3);margin-bottom:6px;font-weight:500">Journey Stage (Click step to update &amp; sync)</div>
    <div class="stage-bar">
      ${JOURNEY_STAGES.map((st) => {
        const cls = st.order === curStageOrder ? 'active' : st.order < curStageOrder ? 'done' : '';
        return `<button class="stage-pill-btn pressable ${cls}" data-set-stage="${st.key}" ${!canWrite ? 'disabled' : ''} type="button">${esc(st.label)}</button>`;
      }).join('')}
    </div>

    <div class="detail-sub-tabs">
      <button class="fpill ${state.patientSubTab === 'profile' ? 'active' : ''}" data-psub="profile" type="button">Profile &amp; Intake</button>
      <button class="fpill ${state.patientSubTab === 'visits' ? 'active' : ''}" data-psub="visits" type="button">Appointments (${patApts.length}) &amp; Billing</button>
      <button class="fpill ${state.patientSubTab === 'audit' ? 'active' : ''}" data-psub="audit" type="button">Audit History (${patAudit.length})</button>
    </div>
    <div id="patientSubBody"></div>`;

  const subBody = $('#patientSubBody');
  if (state.patientSubTab === 'profile') {
    const intake = p.preVisitIntake || {};
    subBody.innerHTML = `
      <div class="info-grid">
        <div class="info-box"><div class="info-lbl">Chief Complaint</div><div class="info-val">${esc(intake.chiefComplaint || 'Not captured yet')}</div></div>
        <div class="info-box"><div class="info-lbl">Allergies</div><div class="info-val">${esc(intake.allergies || 'None reported')}</div></div>
        <div class="info-box"><div class="info-lbl">Medications</div><div class="info-val">${esc(intake.currentMedications || 'None')}</div></div>
        <div class="info-box"><div class="info-lbl">Insurance / TPA</div><div class="info-val">${esc(intake.insuranceProvider || 'Self-pay')}</div></div>
      </div>
      <h3 style="margin:10px 0 8px;font-size:14px;font-weight:600">Diagnostic Reports (${p.reports?.length || 0})</h3>
      ${(p.reports || []).length ? p.reports.map((r) => `
        <div class="audit-row" style="margin-bottom:6px">
          <div><div class="audit-act">${esc(r.testName)}</div><div class="audit-det">${esc(r.summary)} · ${esc(r.location)}</div></div>
          <span class="status-badge ${r.status === 'Ready' ? 'confirmed' : 'pending'}">${esc(r.status)}</span>
        </div>`).join('') : '<p style="color:var(--text-3)">No lab reports uploaded yet.</p>'}`;
  } else if (state.patientSubTab === 'visits') {
    subBody.innerHTML = `
      <h3 style="margin:0 0 8px;font-size:14px;font-weight:600">Scheduled Visits</h3>
      ${patApts.length ? patApts.map((a) => `
        <div class="audit-row" style="margin-bottom:6px;cursor:pointer" data-pat-apt="${esc(a.id)}">
          <div><div class="audit-act">${esc(a.doctorName)} (${esc(a.department)})</div><div class="audit-det">${esc(a.date)} · ${esc(a.time)} · Token ${esc(a.tokenNumber)}</div></div>
          ${statusBadgeHtml(a.status)}
        </div>`).join('') : '<p style="color:var(--text-3)">No appointments scheduled yet.</p>'}
      <h3 style="margin:14px 0 8px;font-size:14px;font-weight:600">Billing &amp; Invoices (${p.bills?.length || 0})</h3>
      ${(p.bills || []).length ? p.bills.map((b) => `
        <div class="audit-row" style="margin-bottom:6px">
          <div><div class="audit-act">${esc(b.description)} · ₹${b.amountInr}</div><div class="audit-det">${esc(b.id)} · ${esc(b.date)} · ${esc(b.insuranceNote || b.paymentMethod || '')}</div></div>
          <span class="status-badge ${b.status === 'Paid' ? 'confirmed' : 'pending'}">${esc(b.status)}</span>
        </div>`).join('') : '<p style="color:var(--text-3)">No invoices recorded yet.</p>'}`;
    subBody.querySelectorAll('[data-pat-apt]').forEach((el) => el.addEventListener('click', () => openAppointmentQuickModal(el.dataset.patApt)));
  } else {
    subBody.innerHTML = patAudit.length ? `<div class="audit-list">${patAudit.map((a) => `
      <div class="audit-row">
        <div><div class="audit-act">${esc(a.action)} · <span style="color:var(--teal-dark)">${esc(a.actor)}</span></div><div class="audit-det">${esc(a.details)}</div></div>
        <span class="audit-ts">${fmtRelTime(a.ts)}</span>
      </div>`).join('')}</div>` : '<p style="color:var(--text-3)">No patient audit history yet.</p>';
  }

  pane.querySelectorAll('[data-psub]').forEach((b) => b.addEventListener('click', () => { state.patientSubTab = b.dataset.psub; renderPatientDetailPane(canWrite); }));
  pane.querySelectorAll('[data-set-stage]').forEach((b) => {
    b.addEventListener('click', async () => {
      try {
        const res = await apiFetch(`/api/hospital/staff/patients/${encodeURIComponent(p.id)}`, { method: 'PATCH', body: JSON.stringify({ journeyStage: b.dataset.setStage }) });
        if (res.summary) state.summary = res.summary;
        showToast(`${p.fullName} -> ${b.textContent}`);
        renderPatientsPage();
      } catch (err) { showToast(err.message, true); }
    });
  });
  $('#toggleVerifyPatBtn')?.addEventListener('click', async () => {
    try {
      const res = await apiFetch(`/api/hospital/staff/patients/${encodeURIComponent(p.id)}`, { method: 'PATCH', body: JSON.stringify({ verified: !p.verified }) });
      if (res.summary) state.summary = res.summary;
      renderPatientsPage();
    } catch (err) { showToast(err.message, true); }
  });
  $('#editPatDetailBtn')?.addEventListener('click', () => openRegisterPatientModal(p));
}

// ======================================================================
// Page 4: Live Calls
// ======================================================================
async function triggerCallTakeover(callId, active) {
  try {
    const res = await apiFetch(`/api/hospital/staff/calls/${encodeURIComponent(callId)}/takeover`, {
      method: 'POST',
      body: JSON.stringify({ active }),
    });
    if (res.summary) state.summary = res.summary;
    showToast(active ? 'Staff takeover enabled. Extension AI paused.' : 'Conversation returned to AI.');
    renderActivePage();
  } catch (err) { showToast(err.message, true); }
}

function renderCallsPage() {
  const sum = state.summary;
  const q = state.searchQuery.toLowerCase();
  const calls = (sum.calls || []).filter((c) => {
    if (state.callFilter === 'live' && c.endedAt) return false;
    if (state.callFilter === 'escalated' && c.urgency !== 'emergency' && c.state !== 'escalated' && c.state !== 'handed_off') return false;
    if (q) {
      const hay = `${c.callId} ${c.patientName} ${c.currentRequest || ''} ${JSON.stringify(c.extracted || {})}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  $('#callsCountBadge').textContent = String(calls.length);
  if (!state.selectedCallId || !calls.some((x) => x.callId === state.selectedCallId)) {
    state.selectedCallId = calls[0]?.callId || null;
  }

  $('#callsDirectoryList').innerHTML = calls.length ? calls.map((c) => {
    const cls = c.humanTakeover ? 'staff' : c.urgency === 'emergency' ? 'escalated' : !c.endedAt ? 'live' : 'completed';
    const lbl = c.humanTakeover ? 'Staff Active' : c.urgency === 'emergency' ? 'Urgent' : !c.endedAt ? 'Live' : 'Ended';
    return `
      <button class="entity-item ${c.callId === state.selectedCallId ? 'active' : ''}" data-call-item="${esc(c.callId)}" type="button">
        <div style="display:flex;align-items:center;gap:10px;min-width:0">
          <span class="avatar-circle">${esc(initialsOf(c.patientName))}</span>
          <div style="min-width:0">
            <div class="ei-name">${esc(c.patientName || 'Guest Caller')}</div>
            <div class="ei-meta">${esc(c.currentRequest || c.channel || 'Voice')} · ${fmtRelTime(c.updatedAt || c.startedAt)}</div>
          </div>
        </div>
        <span class="status-badge ${cls}">${lbl}</span>
      </button>`;
  }).join('')
    : renderCleanEmpty('phone-call', 'No active conversations yet', 'Voice and text turns from WebPilot Health stream here automatically.');

  $$('#callsDirectoryList [data-call-item]').forEach((b) => {
    b.addEventListener('click', () => { state.selectedCallId = b.dataset.callItem; renderCallsPage(); });
  });

  renderCallDetailPane();
}

function renderCallDetailPane() {
  const pane = $('#callDetailPane');
  const sum = state.summary;
  const call = (sum.calls || []).find((c) => c.callId === state.selectedCallId);
  if (!call) {
    pane.innerHTML = renderCleanEmpty('headphones', 'Waiting for live caller activity', 'Live transcripts, extracted slots, tool execution traces, and human takeover controls appear once a conversation starts.');
    return;
  }

  // Preserve in-progress text draft & focus across SSE refreshes
  const prevInp = $('#staffCallMsgInput');
  const wasFocused = prevInp && document.activeElement === prevInp;
  if (prevInp) voiceCall.draftByCall.set(prevInp.dataset.callId || call.callId, prevInp.value);

  const canIntervene = hasPerm('calls:intervene');
  const isVoiceOn = Boolean(call.voiceCallActive) || (voiceCall.activeCallId === call.callId && !voiceCall.quickRecording);
  const isLocalLiveCall = voiceCall.activeCallId === call.callId && !voiceCall.quickRecording && Boolean(voiceCall.stream);
  const isQuickRec = voiceCall.activeCallId === call.callId && voiceCall.quickRecording;
  const extEntries = Object.entries(call.extracted || {}).filter(([, v]) => v != null && String(v).trim() !== '');
  const callAudits = (sum.auditLog || []).filter((a) => a.callId === call.callId || (call.patientId && a.patientId === call.patientId));
  const openTicket = (sum.escalations || []).find((e) => e.callId === call.callId && e.status === 'Open');

  pane.innerHTML = `
    <div class="detail-header">
      <div>
        <h2 style="margin:0;font-size:18px;font-weight:600">${esc(call.patientName || 'Guest Caller')} <span class="status-badge ${call.humanTakeover ? 'staff' : call.urgency === 'emergency' ? 'escalated' : 'live'}">${call.humanTakeover ? `Staff: ${esc(call.takenOverBy)}` : esc((call.urgency || 'routine').toUpperCase())}</span> ${isVoiceOn ? `<span class="status-badge live">${icon('volume-2', 11)} Live Call</span>` : ''}</h2>
        <div style="font-size:12px;color:var(--text-2);margin-top:2px">${esc(call.callId)} · ${esc(call.language || 'Hinglish')} · ${esc(call.channel || 'Voice')} · ${call.turnCount || 0} turns</div>
      </div>
      <div class="actions-cell">
        ${isVoiceOn
          ? `<button class="btn-call-end pressable" id="endVoiceCallBtn" ${!canIntervene ? 'disabled' : ''} type="button">${icon('phone-off', 14)} End Voice Call</button>`
          : `<button class="btn-call-start pressable" id="startVoiceCallBtn" ${!canIntervene ? 'disabled' : ''} type="button">${icon('phone-call', 14)} Start Live Call</button>`}
        ${call.humanTakeover
          ? `<button class="btn-outline pressable" id="releaseTakeoverBtn" ${!canIntervene ? 'disabled' : ''} type="button">Hand Back to AI</button>`
          : `<button class="btn-teal pressable" id="startTakeoverBtn" ${!canIntervene ? 'disabled' : ''} type="button">Take Over Conversation</button>`}
      </div>
    </div>

    ${isVoiceOn ? `
      <div class="voice-call-bar ${voiceCall.muted ? 'muted' : ''}">
        <div class="vc-top">
          <div class="vc-status">
            <span class="pulse-dot" style="background:${voiceCall.muted ? 'var(--amber)' : 'var(--mint)'}"></span>
            <span class="vc-title">${isLocalLiveCall ? (voiceCall.muted ? 'Microphone Muted' : 'Live Voice Call Active') : 'Live Voice Call (Remote)'}</span>
            <span class="vc-timer" id="vcTimer">${fmtCallTimer(Date.now() - (voiceCall.startedAt || call.voiceCallStartedAt || Date.now()))}</span>
            <div class="vc-wave" id="vcWave" aria-hidden="true">
              <span class="vc-bar"></span><span class="vc-bar"></span><span class="vc-bar"></span><span class="vc-bar"></span><span class="vc-bar"></span><span class="vc-bar"></span><span class="vc-bar"></span>
            </div>
          </div>
          <div class="vc-controls">
            ${isLocalLiveCall ? `
              <button class="vc-ctrl-btn ${voiceCall.muted ? 'active' : ''} pressable" id="vcMuteBtn" type="button">${icon(voiceCall.muted ? 'mic-off' : 'mic', 14)} ${voiceCall.muted ? 'Unmute' : 'Mute'}</button>
              <button class="vc-ctrl-btn send pressable" id="vcSendChunkBtn" type="button">${icon('send', 13)} Send Voice</button>
            ` : `<button class="vc-ctrl-btn send pressable" id="vcJoinMicBtn" ${!canIntervene ? 'disabled' : ''} type="button">${icon('mic', 13)} Connect Mic</button>`}
            <button class="vc-ctrl-btn end pressable" id="vcEndBarBtn" ${!canIntervene ? 'disabled' : ''} type="button">${icon('phone-off', 13)} End</button>
          </div>
        </div>
        <div class="vc-caption" id="vcCaptionText">${esc(`${voiceCall.finalCaption} ${voiceCall.interimText}`.trim() || (isLocalLiveCall ? 'Listening on your microphone… click "Send Voice" to deliver live to patient.' : 'Click "Connect Mic" to speak directly to the patient Chrome extension.'))}</div>
      </div>` : ''}

    ${openTicket ? `
      <div class="takeover-banner">
        <div><strong>Escalation ${esc(openTicket.id)}:</strong> ${esc(openTicket.reason)}</div>
        ${hasPerm('escalations:resolve') ? `<button class="btn-mini ok pressable" id="resolveInlineEscBtn" type="button">Resolve</button>` : ''}
      </div>` : ''}

    <div class="perm-tags" style="margin-bottom:14px">
      ${extEntries.length ? extEntries.map(([k, v]) => `<span class="perm-chip">${esc(k)}: ${esc(v)}</span>`).join('') : '<span class="perm-chip">No extracted fields yet</span>'}
    </div>

    <div class="detail-sub-tabs">
      <button class="fpill ${state.callSubTab === 'transcript' ? 'active' : ''}" data-csub="transcript" type="button">Live Transcript (${call.transcript?.length || 0})</button>
      <button class="fpill ${state.callSubTab === 'tools' ? 'active' : ''}" data-csub="tools" type="button">Tool Executions (${call.toolCalls?.length || 0})</button>
      <button class="fpill ${state.callSubTab === 'audit' ? 'active' : ''}" data-csub="audit" type="button">Audit History (${callAudits.length})</button>
    </div>
    <div id="callSubBody"></div>`;

  const sub = $('#callSubBody');
  if (state.callSubTab === 'transcript') {
    const savedDraft = voiceCall.draftByCall.get(call.callId) || '';
    sub.innerHTML = `
      <div class="transcript-box" id="callTranscriptBox">
        ${(call.transcript || []).length ? call.transcript.map((m) => {
          const clip = findMatchingAudioClip(call.callId, m);
          return `
          <div class="t-msg ${esc(m.role || 'assistant')} ${clip ? 'has-audio' : ''}">
            <div>${esc(m.text)}</div>
            ${clip ? `<div class="t-audio-wrap"><audio controls preload="metadata" src="${esc(clip.audioDataUrl)}"></audio></div>` : ''}
            <div class="t-meta">${m.role === 'user' ? 'Patient' : m.role === 'staff' ? `${esc(m.staffName || 'Staff')} (Human)` : m.role === 'system' ? 'System' : 'WebPilot AI'} · ${fmtRelTime(m.ts)}</div>
          </div>`;
        }).join('') : '<p style="color:var(--text-3);text-align:center">No transcript turns yet.</p>'}
      </div>
      <form class="composer-row" id="staffCallReplyForm">
        <button class="vc-mic-btn ${isQuickRec ? 'recording' : ''} pressable" id="staffMicClipBtn" type="button" title="${isQuickRec ? 'Stop & send voice reply' : 'Record quick voice reply'}" aria-label="Record voice reply" ${!canIntervene ? 'disabled' : ''}>${icon(isQuickRec ? 'send' : 'mic', 17)}</button>
        <input id="staffCallMsgInput" data-call-id="${esc(call.callId)}" type="text" value="${esc(savedDraft)}" placeholder="${canIntervene ? (isQuickRec ? 'Recording voice reply… click mic to send' : 'Type message or click mic to speak live to patient...') : 'Read-only role: cannot intervene'}" ${!canIntervene ? 'disabled' : ''} />
        <button class="btn-teal pressable" type="submit" ${!canIntervene ? 'disabled' : ''}>${icon('send', 15)} Send Live</button>
      </form>`;
    const box = $('#callTranscriptBox');
    if (box) box.scrollTop = box.scrollHeight;
    if (wasFocused) $('#staffCallMsgInput')?.focus();
  } else if (state.callSubTab === 'tools') {
    sub.innerHTML = (call.toolCalls || []).length ? `<div class="audit-list">${call.toolCalls.map((tc) => `
      <div class="audit-row">
        <div>
          <div class="audit-act">${esc(tc.name)} <span class="status-badge ${tc.ok ? 'confirmed' : 'escalated'}">${tc.ok ? 'OK' : 'Error'} · ${tc.latencyMs}ms</span></div>
          <div class="audit-det">${esc(tc.summary)}<br/><span style="font-family:var(--mono);font-size:11px;color:var(--text-3)">${esc(JSON.stringify(tc.args || {}))}</span></div>
        </div>
        <span class="audit-ts">${fmtRelTime(tc.ts)}</span>
      </div>`).join('')}</div>` : '<p style="color:var(--text-3)">No autonomous hospital tool calls executed yet.</p>';
  } else {
    sub.innerHTML = callAudits.length ? `<div class="audit-list">${callAudits.map((a) => `
      <div class="audit-row">
        <div><div class="audit-act">${esc(a.action)} · <span style="color:var(--teal-dark)">${esc(a.actor)}</span></div><div class="audit-det">${esc(a.details)}</div></div>
        <span class="audit-ts">${fmtRelTime(a.ts)}</span>
      </div>`).join('')}</div>` : '<p style="color:var(--text-3)">No conversation audit entries yet.</p>';
  }

  pane.querySelectorAll('[data-csub]').forEach((b) => b.addEventListener('click', () => { state.callSubTab = b.dataset.csub; renderCallDetailPane(); }));
  $('#startVoiceCallBtn')?.addEventListener('click', () => startLiveVoiceCall(call.callId));
  $('#vcJoinMicBtn')?.addEventListener('click', () => startLiveVoiceCall(call.callId));
  $('#endVoiceCallBtn')?.addEventListener('click', () => endLiveVoiceCall(call.callId));
  $('#vcEndBarBtn')?.addEventListener('click', () => endLiveVoiceCall(call.callId));
  $('#vcMuteBtn')?.addEventListener('click', toggleVoiceMute);
  $('#vcSendChunkBtn')?.addEventListener('click', () => sendCurrentVoiceChunk(call.callId));
  $('#staffMicClipBtn')?.addEventListener('click', () => toggleQuickMicClip(call.callId));
  $('#startTakeoverBtn')?.addEventListener('click', () => triggerCallTakeover(call.callId, true));
  $('#releaseTakeoverBtn')?.addEventListener('click', () => triggerCallTakeover(call.callId, false));
  $('#resolveInlineEscBtn')?.addEventListener('click', async () => {
    try {
      const res = await apiFetch(`/api/hospital/escalations/${encodeURIComponent(openTicket.id)}`, { method: 'POST', body: JSON.stringify({ status: 'Resolved', staffNote: 'Resolved from Live Calls' }) });
      if (res.summary) state.summary = res.summary;
      showToast(`Resolved ${openTicket.id}.`);
      renderCallsPage();
    } catch (err) { showToast(err.message, true); }
  });
  $('#staffCallMsgInput')?.addEventListener('input', (e) => {
    voiceCall.draftByCall.set(call.callId, e.target.value);
  });
  $('#staffCallReplyForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = $('#staffCallMsgInput');
    const text = inp?.value.trim();
    if (!text) return;
    inp.value = '';
    voiceCall.draftByCall.delete(call.callId);
    try {
      const res = await apiFetch(`/api/hospital/staff/calls/${encodeURIComponent(call.callId)}/message`, { method: 'POST', body: JSON.stringify({ text }) });
      if (res.summary) state.summary = res.summary;
      showToast('Delivered live to patient extension.');
      renderCallsPage();
    } catch (err) { showToast(err.message, true); }
  });
}

// ======================================================================
// Page 5: Settings
// ======================================================================
function renderSettingsPage() {
  const u = state.currentUser;
  const sum = state.summary;
  const isAdmin = hasPerm('staff:manage');
  const curTheme = localStorage.getItem('wp-staff-theme') || 'system';

  $('#settingsGrid').innerHTML = `
    <section class="surface-card settings-card">
      <div class="card-head">
        <div class="card-head-left">
          <span class="card-ic mint">${icon('shield', 18)}</span>
          <div><h2 class="card-title">Active Staff Profile &amp; RBAC</h2><p class="card-sub">Enforced on UI controls and backend routes.</p></div>
        </div>
      </div>
      <div class="info-grid">
        <div class="info-box"><div class="info-lbl">Signed-In Staff</div><div class="info-val">${esc(u?.name)}</div></div>
        <div class="info-box"><div class="info-lbl">Role</div><div class="info-val">${esc(u?.roleLabel)}</div></div>
        <div class="info-box"><div class="info-lbl">Department</div><div class="info-val">${esc(u?.subtitle)}</div></div>
      </div>
      <div style="font-size:12px;color:var(--text-3);margin-top:4px">Permissions</div>
      <div class="perm-tags">${(u?.permissions || []).map((p) => `<span class="perm-chip">${esc(p)}</span>`).join('')}</div>
      <div class="actions-cell" style="margin-top:16px">
        <button class="btn-outline pressable" id="stSwitchAccountBtn" type="button">Switch Account</button>
        <button class="btn-danger pressable" id="stLogoutBtn" type="button">Sign Out</button>
      </div>
    </section>

    <section class="surface-card settings-card">
      <div class="card-head">
        <div class="card-head-left">
          <span class="card-ic mint">${icon('users', 18)}</span>
          <div><h2 class="card-title">Staff Directory &amp; Role Access</h2><p class="card-sub">${isAdmin ? 'Admin: create accounts or suspend access.' : 'Restricted: Hospital Admin role required.'}</p></div>
        </div>
      </div>
      ${isAdmin ? `
        <div class="audit-list" style="margin-bottom:14px">
          ${state.staffUsers.map((su) => `
            <div class="audit-row">
              <div><div class="audit-act">${esc(su.name)} <span class="perm-chip">${esc(su.roleLabel)}</span></div><div class="audit-det">${esc(su.email)} · ${esc(su.subtitle)}</div></div>
              <button class="btn-mini pressable ${su.active ? 'ok' : 'danger'}" data-toggle-staff="${esc(su.id)}" data-active="${su.active ? '1' : '0'}" type="button">${su.active ? 'Active' : 'Suspended'}</button>
            </div>`).join('')}
        </div>
        <form id="addStaffForm" style="display:flex;flex-direction:column;gap:9px">
          <div class="form-2col">
            <input id="nsName" type="text" placeholder="Full Name" required style="padding:8px 12px;border-radius:10px;border:1px solid var(--line);background:var(--surface)" />
            <input id="nsEmail" type="email" placeholder="email@webpilot.health" required style="padding:8px 12px;border-radius:10px;border:1px solid var(--line);background:var(--surface)" />
          </div>
          <div class="form-2col">
            <select id="nsRole" class="clean-select"><option value="receptionist">Receptionist</option><option value="triage_nurse">Triage Nurse</option><option value="auditor">Auditor (View-Only)</option><option value="admin">Admin</option></select>
            <button class="btn-teal pressable" type="submit">Add Staff Account</button>
          </div>
        </form>` : `
        <div class="audit-row">
          <div><div class="audit-act">${icon('lock', 14)} Admin-Only Section</div><div class="audit-det">Sign in as Hospital Admin to manage staff accounts.</div></div>
        </div>`}
    </section>

    <section class="surface-card settings-card">
      <div class="card-head">
        <div class="card-head-left">
          <span class="card-ic mint">${icon('settings', 18)}</span>
          <div><h2 class="card-title">Appearance &amp; Workspace Sync</h2><p class="card-sub">Shared extension ↔ command center state.</p></div>
        </div>
      </div>
      <div class="info-grid">
        <div class="info-box"><div class="info-lbl">DB Revision</div><div class="info-val">#${sum?.revision || 1} (${esc(sum?.lastModifiedBy || 'system')})</div></div>
        <div class="info-box"><div class="info-lbl">Hospital</div><div class="info-val">${esc(sum?.hospital?.name || 'WebPilot Hospital')}</div></div>
        <div class="info-box"><div class="info-lbl">Eval Suite</div><div class="info-val">${state.evalReport?.totalScenarios ? `${state.evalReport.passed}/${state.evalReport.totalScenarios} (${state.evalReport.passRatePct}%)` : 'Ready'}</div></div>
      </div>
      <label class="field-group" style="margin-bottom:14px">
        <span>Staff Desk Theme</span>
        <select id="staffThemeSelect" class="clean-select">
          <option value="system" ${curTheme === 'system' ? 'selected' : ''}>System Default (Auto)</option>
          <option value="light" ${curTheme === 'light' ? 'selected' : ''}>Clinical Mint-Teal Light</option>
          <option value="dark" ${curTheme === 'dark' ? 'selected' : ''}>Clinical Dark</option>
        </select>
      </label>
      <div class="actions-cell">
        <button class="btn-outline pressable" id="stRefreshSyncBtn" type="button">Force Refresh</button>
        <button class="btn-danger pressable" id="stResetDbBtn" ${!hasPerm('settings:write') ? 'disabled' : ''} type="button">Empty / Clear Workspace</button>
      </div>
    </section>`;

  $('#stSwitchAccountBtn')?.addEventListener('click', () => showAuthOverlay(true));
  $('#stLogoutBtn')?.addEventListener('click', performStaffLogout);
  $('#staffThemeSelect')?.addEventListener('change', (e) => {
    const val = e.target.value;
    localStorage.setItem('wp-staff-theme', val);
    localStorage.setItem('wp-staff-theme-default-v2', '1');
    document.documentElement.dataset.theme = val;
    syncThemeToggleIcon();
  });
  $('#stRefreshSyncBtn')?.addEventListener('click', async () => { await loadSummary(); renderAll(); showToast('Synchronized latest hospital state.'); });
  $('#stResetDbBtn')?.addEventListener('click', async () => {
    if (!hasPerm('settings:write')) return showToast('Admin role required.', true);
    try {
      const res = await apiFetch('/api/hospital/session/new', { method: 'POST', body: JSON.stringify({ fullReset: true }) });
      if (res.summary) state.summary = res.summary;
      showToast('Workspace emptied cleanly and synced to extension.');
      renderAll();
    } catch (err) { showToast(err.message, true); }
  });

  $$('[data-toggle-staff]').forEach((b) => {
    b.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/staff/users/${encodeURIComponent(b.dataset.toggleStaff)}`, { method: 'PATCH', body: JSON.stringify({ active: b.dataset.active !== '1' }) });
        await loadStaffUsers();
        renderSettingsPage();
      } catch (err) { showToast(err.message, true); }
    });
  });

  $('#addStaffForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/api/staff/users', { method: 'POST', body: JSON.stringify({ name: $('#nsName').value.trim(), email: $('#nsEmail').value.trim(), role: $('#nsRole').value }) });
      await loadStaffUsers();
      showToast('Staff account added.');
      renderSettingsPage();
    } catch (err) { showToast(err.message, true); }
  });
}

// ======================================================================
// Global Search & Event Wiring
// ======================================================================
function renderGlobalSearchDropdown(q) {
  const drop = $('#globalSearchResults');
  if (!drop || !state.summary) return;
  const term = String(q || '').trim().toLowerCase();
  if (!term) { drop.hidden = true; return; }

  const pats = (state.summary.patients || []).filter((p) => `${p.id} ${p.fullName} ${p.phone}`.toLowerCase().includes(term)).slice(0, 4);
  const apts = (state.summary.appointments || []).filter((a) => `${a.id} ${a.patientName} ${a.department} ${a.doctorName}`.toLowerCase().includes(term)).slice(0, 4);
  const calls = (state.summary.calls || []).filter((c) => `${c.callId} ${c.patientName} ${c.currentRequest || ''}`.toLowerCase().includes(term)).slice(0, 3);

  if (!pats.length && !apts.length && !calls.length) {
    drop.innerHTML = '<div style="padding:12px;color:var(--text-3);font-size:12.5px">No matching records yet — start by booking or chatting in the extension.</div>';
    drop.hidden = false;
    return;
  }

  drop.innerHTML = `
    ${pats.length ? `<div class="sd-group-title">Patients</div>${pats.map((p) => `<button class="sd-item" data-jump-pat="${esc(p.id)}" type="button"><span>${esc(p.fullName)}</span><span class="sd-sub">${esc(p.id)}</span></button>`).join('')}` : ''}
    ${apts.length ? `<div class="sd-group-title">Appointments</div>${apts.map((a) => `<button class="sd-item" data-jump-apt="${esc(a.id)}" type="button"><span>${esc(a.patientName)} · ${esc(a.department)}</span><span class="sd-sub">${esc(a.date)} ${esc(a.time)}</span></button>`).join('')}` : ''}
    ${calls.length ? `<div class="sd-group-title">Conversations</div>${calls.map((c) => `<button class="sd-item" data-jump-call="${esc(c.callId)}" type="button"><span>${esc(c.patientName)}</span><span class="sd-sub">${esc(c.currentRequest || 'Call')}</span></button>`).join('')}` : ''}
  `;
  drop.hidden = false;

  drop.querySelectorAll('[data-jump-pat]').forEach((b) => b.addEventListener('click', () => { drop.hidden = true; state.selectedPatientId = b.dataset.jumpPat; setActivePage('patients'); }));
  drop.querySelectorAll('[data-jump-apt]').forEach((b) => b.addEventListener('click', () => { drop.hidden = true; openAppointmentQuickModal(b.dataset.jumpApt); }));
  drop.querySelectorAll('[data-jump-call]').forEach((b) => b.addEventListener('click', () => { drop.hidden = true; state.selectedCallId = b.dataset.jumpCall; setActivePage('calls'); }));
}

function wireEvents() {
  hydrateIcons();
  syncThemeToggleIcon();
  updateLiveClock();
  setInterval(updateLiveClock, 30_000);
  $('#closeModalBtn').innerHTML = icon('x', 18);

  // Nav rails (desktop + mobile bottom bar)
  $$('#sidebarNav .rail-item, #mobileBottomNav .mbn-item').forEach((btn) => {
    btn.addEventListener('click', () => setActivePage(btn.dataset.page));
  });
  $('#brandHomeLink')?.addEventListener('click', (e) => { e.preventDefault(); setActivePage('overview'); });
  $('#themeToggleBtn')?.addEventListener('click', toggleQuickTheme);
  window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change', syncThemeToggleIcon);

  // Hero & Right Rail & Interactive Floor Map
  $('#heroNewAptBtn')?.addEventListener('click', openBookAppointmentModal);
  $('#heroOpenCallsBtn')?.addEventListener('click', () => setActivePage('calls'));
  $('#scheduleDateChip')?.addEventListener('click', () => { state.aptStatusFilter = 'today'; setActivePage('appointments'); });
  $('#statPatientsCard')?.addEventListener('click', () => setActivePage('patients'));
  $('#statCallsCard')?.addEventListener('click', () => setActivePage('calls'));
  $('#statAlertsCard')?.addEventListener('click', openEscalationsModal);
  $('#notifBellBtn')?.addEventListener('click', openEscalationsModal);
  $('#statAlertsCard')?.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openEscalationsModal(); } });

  $$('[data-wing-dept]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.aptStatusFilter = 'all';
      state.aptDeptFilter = btn.dataset.wingDept || '';
      setActivePage('appointments');
    });
  });

  $('#queueDeptFilter')?.addEventListener('change', (e) => { state.queueDeptFilter = e.target.value; renderOverview(); });
  $('#chartRangeSelect')?.addEventListener('change', (e) => { state.chartRange = e.target.value; renderAppointmentTrendsChart(); });

  // Appointments filters
  $$('#aptStatusFilters .fpill').forEach((b) => {
    b.addEventListener('click', () => {
      $$('#aptStatusFilters .fpill').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.aptStatusFilter = b.dataset.status;
      renderAppointmentsPage();
    });
  });
  $('#aptDeptFilter')?.addEventListener('change', (e) => { state.aptDeptFilter = e.target.value; renderAppointmentsPage(); });
  $('#newAppointmentBtn')?.addEventListener('click', openBookAppointmentModal);

  // Patients filters
  $('#patStageFilter')?.addEventListener('change', (e) => { state.patStageFilter = e.target.value; renderPatientsPage(); });
  $('#newPatientBtn')?.addEventListener('click', () => openRegisterPatientModal(null));

  // Calls filters
  $$('#callsFilterTabs .fpill').forEach((b) => {
    b.addEventListener('click', () => {
      $$('#callsFilterTabs .fpill').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.callFilter = b.dataset.callfilter;
      renderCallsPage();
    });
  });

  // Search & Keyboard Shortcuts (Cmd/Ctrl+K and Esc)
  const searchEl = $('#globalSearch');
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      searchEl?.focus();
    } else if (e.key === 'Escape') {
      $('#modalBackdrop').hidden = true;
      $('#globalSearchResults').hidden = true;
      $('#profileMenu').hidden = true;
    }
  });
  searchEl?.addEventListener('input', () => {
    state.searchQuery = searchEl.value.trim();
    renderGlobalSearchDropdown(state.searchQuery);
    if (state.activePage !== 'overview') renderActivePage();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#globalSearchWrap')) $('#globalSearchResults').hidden = true;
    if (!e.target.closest('.profile-wrap')) {
      $('#profileMenu').hidden = true;
      $('#profileMenuBtn')?.setAttribute('aria-expanded', 'false');
    }
  });

  $('#profileMenuBtn')?.addEventListener('click', () => {
    const m = $('#profileMenu');
    m.hidden = !m.hidden;
    $('#profileMenuBtn')?.setAttribute('aria-expanded', String(!m.hidden));
  });
  $('#pmGoSettings')?.addEventListener('click', () => { $('#profileMenu').hidden = true; setActivePage('settings'); });
  $('#pmSwitchRole')?.addEventListener('click', () => { $('#profileMenu').hidden = true; showAuthOverlay(true); });
  $('#pmSignOut')?.addEventListener('click', performStaffLogout);

  $('#closeModalBtn')?.addEventListener('click', () => { $('#modalBackdrop').hidden = true; });
  $('#modalBackdrop')?.addEventListener('click', (e) => { if (e.target.id === 'modalBackdrop') $('#modalBackdrop').hidden = true; });

  $('#staffLoginForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    performStaffLogin({ email: $('#loginEmail').value, password: $('#loginPassword').value });
  });
  $$('[data-quick-role]').forEach((b) => {
    b.addEventListener('click', () => performStaffLogin({ quickRole: b.dataset.quickRole }));
  });
}

async function init() {
  wireEvents();
  if (state.staffToken) {
    try {
      const me = await apiFetch('/api/staff/me');
      state.currentUser = me.user;
      renderProfileHeader();
      showAuthOverlay(false);
      await bootstrapAuthorizedData();
      return;
    } catch { /* fallback to login screen */ }
  }
  showAuthOverlay(true);
}

init();
