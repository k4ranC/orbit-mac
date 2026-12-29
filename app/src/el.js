// Makes an element with a class and text (always text, never HTML), shared by the panels.
export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
