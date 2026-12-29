// The Markdown the other panels show (Atlas, Codex, agent reports, the Settings preview). It is the same renderer as
// the Claude and agent chats (src/rich.js): headings, lists, quotes, tables, highlighted code, LaTeX maths through
// the locally bundled KaTeX, {color:red}…{/color} / [red]…[/red] colours and ==highlights==, without the clickable
// file paths. All text is escaped before any markup is added, so nothing in a message can run or restyle Orbit.
import { appendRich } from './rich.js';

export function renderMarkdown(parent, source, { done = true } = {}) {
  parent.classList.add('md');
  appendRich(parent, String(source || ''), { done, paths: false });
}
