// Thin wrapper over chrome.storage.local. Everything stays on this device unless synced to local Hospital Server.

// API keys are never hardcoded in source code; users enter them in Settings (stored locally in chrome.storage.local).
export const DEFAULT_KEYS = {
  elevenlabs: '',
  groq: '',
  gemini: '',
  openrouter: '',
};

const DEFAULTS = {
  profile: {},           // Legacy browser-fill vault + mirrored patient details
  askKeys: ['phone', 'dob', 'address'],
  // provider: 'groq' | 'openrouter' | 'gemini'
  settings: {
    provider: 'groq',
    keys: { ...DEFAULT_KEYS },
    models: {},
    mode: 'full',
    realInput: true,
    vision: true,
    autoOtp: true,
    theme: 'system',
    elevenLabsKey: '',
    elevenLabsVoiceId: 'zELrJnEGQSGWhiTNcUKq', // Nimmo - Clear Hinglish Customer Care
    voiceLanguage: 'hinglish',
    voiceAutoSpeak: true,
    voiceBargeIn: true,
    dubBackendUrl: 'http://127.0.0.1:8787',
    dubBackendToken: '',
  },
  hospitalState: null,   // Local fallback mirror of hospital DB + active patient session
  workflows: [],
  history: [],
};

const RETIRED_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'];

function migrateSettings(v) {
  const s = { ...structuredClone(DEFAULTS.settings), ...v };
  s.keys = {
    elevenlabs: (v.keys?.elevenlabs || '').trim() || DEFAULTS.settings.keys.elevenlabs,
    groq: (v.keys?.groq || '').trim() || DEFAULTS.settings.keys.groq,
    gemini: (v.keys?.gemini || '').trim() || DEFAULTS.settings.keys.gemini,
    openrouter: (v.keys?.openrouter || '').trim() || DEFAULTS.settings.keys.openrouter,
  };
  s.models = { ...(v.models || {}) };
  if ('apiKey' in s || 'model' in s) {
    if (s.apiKey && !s.keys.gemini) s.keys.gemini = s.apiKey;
    if (s.model && !s.models.gemini) s.models.gemini = s.model;
    delete s.apiKey;
    delete s.model;
  }
  // Keep elevenLabsKey and keys.elevenlabs synchronized cleanly
  const eKey = String(s.keys.elevenlabs || s.elevenLabsKey || '').trim();
  s.keys.elevenlabs = eKey;
  s.elevenLabsKey = eKey;
  if (!v.themeMigratedToSystem) {
    s.theme = 'system';
    s.themeMigratedToSystem = true;
  } else if (!s.theme) {
    s.theme = 'system';
  }
  if (RETIRED_MODELS.includes(s.models.gemini)) delete s.models.gemini;
  return s;
}

export const store = {
  async get(key) {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) {
      try {
        const raw = localStorage.getItem(`wph_${key}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          return key === 'settings' ? migrateSettings(parsed) : parsed;
        }
      } catch {}
      return structuredClone(DEFAULTS[key] ?? null);
    }
    const r = await chrome.storage.local.get(key);
    const v = r[key];
    if (v === undefined) return structuredClone(DEFAULTS[key] ?? null);
    if (key === 'settings') return migrateSettings(v);
    return v;
  },
  async set(key, value) {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) {
      try { localStorage.setItem(`wph_${key}`, JSON.stringify(value)); } catch {}
      return;
    }
    await chrome.storage.local.set({ [key]: value });
  },
};
