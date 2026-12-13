(() => {
  try {
    const isStaff = /supervisor/i.test(location.pathname || '');
    const key = isStaff ? 'wp-staff-theme' : 'wp-theme';
    const vKey = isStaff ? 'wp-staff-theme-default-v2' : 'wp-theme-default-v2';
    if (!localStorage.getItem(vKey)) {
      localStorage.setItem(key, 'system');
      localStorage.setItem(vKey, '1');
    }
    const t = localStorage.getItem(key) || 'system';
    document.documentElement.dataset.theme = ['light', 'dark', 'system'].includes(t) ? t : 'system';
  } catch {
    document.documentElement.dataset.theme = 'system';
  }
})();
