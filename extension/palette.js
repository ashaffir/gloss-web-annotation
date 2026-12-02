// Loaded both as a classic content script and as a module import, so it attaches to globalThis instead of exporting.
// No blues/purples: those read as the browser's own text-selection color.
globalThis.GlossPalette = (() => {
  const COLORS = [
    { name: 'yellow', swatch: '#ffd60a', fill: 'rgba(255, 214, 10, 0.5)', strong: 'rgba(255, 214, 10, 0.75)' },
    { name: 'green', swatch: '#5fd068', fill: 'rgba(95, 208, 104, 0.42)', strong: 'rgba(95, 208, 104, 0.68)' },
    { name: 'pink', swatch: '#ff7eb6', fill: 'rgba(255, 126, 182, 0.42)', strong: 'rgba(255, 126, 182, 0.68)' },
    { name: 'orange', swatch: '#ffa94d', fill: 'rgba(255, 169, 77, 0.48)', strong: 'rgba(255, 169, 77, 0.74)' },
    { name: 'mint', swatch: '#3ddbb5', fill: 'rgba(61, 219, 181, 0.4)', strong: 'rgba(61, 219, 181, 0.66)' },
  ];

  function colorFor(email = '') {
    let h = 0;
    for (const ch of String(email)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return COLORS[h % COLORS.length];
  }

  return { COLORS, colorFor };
})();
