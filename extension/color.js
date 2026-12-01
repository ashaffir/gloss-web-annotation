// Must stay in sync with userHue() in content.js so a user's avatar matches their highlights.
export function userHue(email = '') {
  let h = 0;
  for (const ch of email) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

export function paintAvatar(el, user) {
  const hue = userHue(user?.email);
  el.textContent = (user?.name || user?.email || '?').trim().charAt(0).toUpperCase();
  el.style.background = `hsl(${hue} 95% 72%)`;
  el.style.color = '#1b1e2e';
}
