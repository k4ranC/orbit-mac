// Numbers as the Usage panel's sections show them, shared by usage.js, spend.js and gemini-spend.js.
export const fmt = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(Math.round(n)));
export const money = (n) => (n > 0 && n < 0.01 ? '<$0.01' : '$' + n.toFixed(2));
export const make = (cls, text) => { const n = document.createElement('div'); n.className = cls; if (text !== undefined) n.textContent = text; return n; };
