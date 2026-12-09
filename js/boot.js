(() => {
  document.documentElement.dataset.loading = 'true';

  try {
    const saved = localStorage.getItem('passhunt.theme');
    const theme =
      saved === 'light' || saved === 'dark'
        ? saved
        : matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light';
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    document.documentElement.dataset.sound =
      localStorage.getItem('passhunt.sound') === 'off' ? 'off' : 'on';

    const rawAppearance = localStorage.getItem('passhunt.appearance.v1');
    const appearance = rawAppearance ? JSON.parse(rawAppearance) : null;
    const families = ['default', 'serif', 'mono', 'rounded', 'condensed'];
    const family = families.includes(appearance?.family) ? appearance.family : 'default';
    const rawSize = Number(appearance?.size);
    const size = Number.isFinite(rawSize)
      ? Math.min(125, Math.max(85, Math.round(rawSize / 5) * 5))
      : 100;
    document.documentElement.dataset.fontFamily = family;
    document.documentElement.dataset.fontBold = appearance?.bold ? 'on' : 'off';
    document.documentElement.style.setProperty('--text-scale', String(size / 100));
    if (/^#[0-9a-f]{6}$/i.test(appearance?.color || '')) {
      document.documentElement.dataset.fontColor = 'custom';
      document.documentElement.style.setProperty(
        '--custom-text',
        appearance.color.toLowerCase(),
      );
    }

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.content = theme === 'dark' ? '#0b0b0b' : '#f5f5f1';
    }
  } catch {
    document.documentElement.dataset.theme = 'light';
    document.documentElement.style.colorScheme = 'light';
    document.documentElement.dataset.sound = 'on';
    document.documentElement.dataset.fontFamily = 'default';
    document.documentElement.dataset.fontBold = 'off';
    document.documentElement.style.setProperty('--text-scale', '1');
  }
})();

window.setTimeout(() => {
  if (document.documentElement.dataset.loading !== 'true') {
    return;
  }

  document.documentElement.dataset.loading = 'false';
  const loader = document.getElementById('loading-screen');
  if (loader) {
    loader.hidden = true;
  }
}, 9000);
