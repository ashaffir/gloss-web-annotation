import './palette.js';

export function colorFor(email) {
  return globalThis.GlossPalette.colorFor(email);
}

export function paintAvatar(el, user) {
  el.textContent = (user?.name || user?.email || '?').trim().charAt(0).toUpperCase();
  el.style.background = colorFor(user?.email).swatch;
  el.style.color = '#1b1e2e';
}
