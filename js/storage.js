const PROGRESS_KEY = 'passhunt.progress.v1';
const THEME_KEY = 'passhunt.theme';
const SOUND_KEY = 'passhunt.sound';
const APPEARANCE_KEY = 'passhunt.appearance.v1';
const MUSIC_LOOP_KEY = 'passhunt.musicLoop.v1';
const FONT_FAMILIES = new Set(['default', 'serif', 'mono', 'rounded', 'condensed']);
const DEFAULT_APPEARANCE = Object.freeze({
  color: '',
  bold: false,
  family: 'default',
  size: 100,
});

export function loadProgress() {
  try {
    const raw = window.localStorage.getItem(PROGRESS_KEY);
    if (!raw) {
      return { stages: {}, verified: false, verifiedAt: null };
    }

    const parsed = JSON.parse(raw);
    const stages = parsed?.stages;

    if (!stages || typeof stages !== 'object' || Array.isArray(stages)) {
      return { stages: {}, verified: false, verifiedAt: null };
    }

    return {
      stages,
      verified: Boolean(parsed.verified),
      verifiedAt:
        typeof parsed.verifiedAt === 'string' && !Number.isNaN(Date.parse(parsed.verifiedAt))
          ? parsed.verifiedAt
          : null,
    };
  } catch {
    return { stages: {}, verified: false, verifiedAt: null };
  }
}

export function saveProgress(progress) {
  try {
    window.localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    // Storage can be unavailable in private mode. The hunt still works for this visit.
  }
}

export function stageList(progress) {
  return Object.values(progress?.stages ?? {})
    .filter((stage) => stage && typeof stage.code === 'string' && stage.code.length > 0)
    .sort((left, right) => String(left.completedAt).localeCompare(String(right.completedAt)));
}

export function clearProgress() {
  try {
    window.localStorage.removeItem(PROGRESS_KEY);
  } catch {
    // Nothing to clean up.
  }
}

export function loadTheme() {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

export function saveTheme(theme) {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Theme still applies for this visit.
  }
}

export function loadSound() {
  try {
    const value = window.localStorage.getItem(SOUND_KEY);
    return value === null ? true : value === 'on';
  } catch {
    return true;
  }
}

export function saveSound(enabled) {
  try {
    window.localStorage.setItem(SOUND_KEY, enabled ? 'on' : 'off');
  } catch {
    // Sound still applies for this visit.
  }
}

export function normalizeAppearance(value) {
  const source = value && typeof value === 'object' ? value : {};
  const rawSize = Number(source.size);
  const size = Number.isFinite(rawSize)
    ? Math.min(125, Math.max(85, Math.round(rawSize / 5) * 5))
    : DEFAULT_APPEARANCE.size;

  return {
    color:
      typeof source.color === 'string' && /^#[0-9a-f]{6}$/i.test(source.color)
        ? source.color.toLowerCase()
        : '',
    bold: Boolean(source.bold),
    family: FONT_FAMILIES.has(source.family) ? source.family : DEFAULT_APPEARANCE.family,
    size,
  };
}

export function loadAppearance() {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_KEY);
    return raw ? normalizeAppearance(JSON.parse(raw)) : { ...DEFAULT_APPEARANCE };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function saveAppearance(appearance) {
  try {
    window.localStorage.setItem(APPEARANCE_KEY, JSON.stringify(normalizeAppearance(appearance)));
  } catch {
    // Appearance still applies for this visit.
  }
}

export function loadMusicLoop() {
  try {
    const value = window.localStorage.getItem(MUSIC_LOOP_KEY);
    return value === null ? true : value === 'on';
  } catch {
    return true;
  }
}

export function saveMusicLoop(enabled) {
  try {
    window.localStorage.setItem(MUSIC_LOOP_KEY, enabled ? 'on' : 'off');
  } catch {
    // The loop setting still applies for this visit.
  }
}
