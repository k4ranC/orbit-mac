// The wardrobe tab: the closet in rows by category like a shop (a grid while searching), saved outfits, trips, and the
// page for one piece. The items live in Orbit's data folder (wardrobe-store.js); deleting always asks first.
// Importing a closet saves every photo at once as a draft, lifted onto the closet's backdrop on this Mac, then a job in
// Tasks has Claude name and describe each one (the part the video did with ChatGPT).
import { bridge } from '../bridge.js';
import { h, dialog, ask, confirmDelete } from '../create/dom.js';
import { lookAt, runJob } from '../claude.js';
import { itemCard, shotUrl } from '../lens-link.js';

const CATEGORIES = ['tops', 'bottoms', 'dresses', 'outerwear', 'shoes', 'accessories', 'other'];
const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const SHELVES = ['outerwear', 'tops', 'dresses', 'bottoms', 'shoes', 'accessories', 'other']; // the closet's rows, top to bottom
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const fileUrl = (p) => 'file://' + String(p).split('/').map(encodeURIComponent).join('/');
const commas = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const wornText = (it) => { const n = it.worn?.length || 0; return n ? `Worn ${n === 1 ? 'once' : `${n} times`}, last on ${new Date(it.worn[n - 1] + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : 'Not worn yet'; };
async function call(p) { const r = await p; if (!r?.ok) throw new Error(r?.error || 'That didn’t work'); return r.result; }

const SUGGEST = `Look at the attached picture of a piece of clothing and describe the main item for a wardrobe list.
Reply with one JSON object and nothing else: {"name": "short and recognisable, colour first, e.g. Caramel corduroy jacket", "category": one of ${JSON.stringify(CATEGORIES)}, "kind": "what it is within the category, e.g. corduroy jacket, t-shirt, chelsea boots", "colour": "main colour or two", "seasons": some of ${JSON.stringify(SEASONS)} or [] for all year, "occasions": up to 4 short tags such as casual, uni, smart, formal, gym, party, "description": "one or two sentences about it as a good clothes shop would write them: fabric, cut, details, how it wears", "notes": "what it goes with, in a few words"}.
Describe only the clothing, never the person. Use British English.`;
const parse = (text) => JSON.parse(String(text).match(/\{[\s\S]*\}/)?.[0] || '');
// Claude's answer → the fields to save, only those that make sense
function described(s) {
  const out = {};
  if (s.name) out.name = String(s.name).slice(0, 80);
  if (CATEGORIES.includes(s.category)) out.category = s.category;
  for (const k of ['kind', 'colour', 'description', 'notes']) if (s[k]) out[k] = String(s[k]).slice(0, k === 'description' ? 400 : k === 'notes' ? 500 : 40);
  if (Array.isArray(s.seasons)) out.seasons = s.seasons.filter((x) => SEASONS.includes(x));
  if (Array.isArray(s.occasions)) out.occasions = s.occasions.map(String).slice(0, 4);
  return out;
}
// Claude describes saved drafts, one after another, as a job in Tasks
export function describeDrafts(ids, { toast } = {}) {
  if (!ids.length) return null;
  return runJob({
    title: `Describe ${ids.length} new wardrobe piece${ids.length > 1 ? 's' : ''}`, agent: 'Lens · Wardrobe',
    steps: ids.map((id, i) => ({
      label: `Piece ${i + 1} of ${ids.length}`,
      run: async () => {
        const file = await call(bridge.wardrobeAttach(id));
        try {
          const s = described(parse(await lookAt(file, SUGGEST)));
          if (!s.name) throw new Error('Claude\'s answer had no name in it');
          const it = await call(bridge.wardrobeUpdate(id, { ...s, draft: false }));
          return it.name;
        } finally { bridge.attachRemove?.(file.id); }
      },
    })),
  }).then((r) => { toast?.(r.cancelled ? `Stopped: ${r.done} described. The rest stay as drafts.` : `Claude described ${r.done} piece${r.done === 1 ? '' : 's'}${r.failed ? `; ${r.failed} still drafts` : ''}.`, 'Wardrobe', 4500); return r; });
}

// The form for one piece. item: what is saved already; file: an attachment with its picture (a new piece), which Claude
// can describe when the button is pressed. → { save: fields } | { act: 'worn' | 'ask' | 'delete' } | null
function pieceDialog(host, { item = {}, img, file, photos }) {
  const field = (label, el) => h('label', {}, h('span', {}, label), el);
  const name = h('input', { class: 'field', value: item.name || '', placeholder: 'Caramel corduroy jacket', maxlength: 80 });
  const kind = h('input', { class: 'field', value: item.kind || '', placeholder: 'Corduroy jacket', maxlength: 40 });
  const description = h('textarea', { class: 'field', rows: 3, value: item.description || '', placeholder: 'Soft wide-wale cord in a warm caramel, boxy cut, two chest pockets.', maxlength: 400 });
  const category = h('select', { class: 'field' }, CATEGORIES.map((c) => h('option', { value: c }, cap(c))));
  category.value = item.category || 'tops';
  const colour = h('input', { class: 'field', value: item.colour || '', placeholder: 'Black', maxlength: 40 });
  const seasons = SEASONS.map((s) => h('button', { type: 'button', class: `ln-tag${item.seasons?.includes(s) ? ' on' : ''}`, 'aria-pressed': String(!!item.seasons?.includes(s)), 'data-v': s, onclick: (e) => { const on = e.currentTarget.classList.toggle('on'); e.currentTarget.setAttribute('aria-pressed', String(on)); } }, cap(s)));
  const occasions = h('input', { class: 'field', value: (item.occasions || []).join(', '), placeholder: 'casual, uni, smart' });
  const notes = h('textarea', { class: 'field', rows: 2, value: item.notes || '', placeholder: 'Fit, fabric, what it goes with', maxlength: 500 });
  const note = h('p', { class: 'cr-dlg-text' });
  const suggest = file && h('button', { type: 'button', class: 'btn', title: 'Sends this picture to Claude', onclick: async () => {
    suggest.disabled = true; suggest.textContent = 'Claude is looking…'; note.textContent = '';
    try {
      const s = JSON.parse((await lookAt(file, SUGGEST)).match(/\{[\s\S]*\}/)?.[0] || '');
      // what has been typed already stays
      if (!name.value.trim()) name.value = String(s.name || '').slice(0, 80);
      if (CATEGORIES.includes(s.category)) category.value = s.category;
      if (!kind.value.trim()) kind.value = String(s.kind || '').slice(0, 40);
      if (!description.value.trim()) description.value = String(s.description || '').slice(0, 400);
      if (!colour.value.trim()) colour.value = String(s.colour || '').slice(0, 40);
      if (Array.isArray(s.seasons) && !seasons.some((b) => b.classList.contains('on'))) seasons.forEach((b) => { const on = s.seasons.includes(b.dataset.v); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      if (!occasions.value.trim() && Array.isArray(s.occasions)) occasions.value = s.occasions.slice(0, 4).join(', ');
      if (!notes.value.trim()) notes.value = String(s.notes || '').slice(0, 500);
      note.textContent = 'Claude’s suggestions: check them, then save.';
    } catch (e) { note.textContent = `Claude couldn’t describe it: ${e instanceof SyntaxError ? 'its answer didn’t make sense' : e.message}`; }
    suggest.disabled = false; suggest.textContent = 'Suggest with Claude';
  } }, 'Suggest with Claude');
  const act = (close, what, label, kind = '') => h('button', { type: 'button', class: `btn ${kind}`, onclick: () => close({ act: what }) }, label);
  // the pictures of a saved piece: as taken, lifted out (this Mac), redrawn steamed and flat (Gemini, on request)
  let cur = { ...item };
  const pic = img ? h('img', { src: img, alt: item.name || 'The picture of this piece' }) : h('div', { class: 'ln-noimg' }, 'No photo');
  const shots = h('div', { class: 'seg ln-shots' }), work = h('div', { class: 'ln-row' }), picNote = h('p', { class: 'cr-dlg-text' });
  const redraw = () => {
    if (!item.id || !item.photo) return;
    pic.src = shotUrl(cur, photos);
    const on = cur.shot && cur[cur.shot] ? cur.shot : 'original';
    shots.replaceChildren(...[['original', 'As taken'], ['clean', 'Clean'], ['studio', 'Studio']].filter(([k]) => k === 'original' || cur[k]).map(([k, label]) =>
      h('button', { type: 'button', class: k === on ? 'on' : '', 'aria-pressed': String(k === on), onclick: () => doing(async () => { cur = await call(bridge.wardrobeShot(item.id, k)); }) }, label)));
    shots.hidden = shots.children.length < 2;
    work.replaceChildren(
      h('button', { type: 'button', class: 'btn', title: 'Lifts the piece onto a plain backdrop, on this Mac', onclick: (e) => doing(async () => { cur = await call(bridge.wardrobeClean(item.id)); }, e.currentTarget, 'Cleaning up…') }, cur.clean ? 'Clean up again' : 'Clean up'),
      h('button', { type: 'button', class: 'btn', title: 'Sends this photo to Google: Gemini redraws it steamed and laid flat, on your free Gemini allowance', onclick: (e) => doing(async () => { cur = await call(bridge.wardrobeStudio(item.id)); picNote.textContent = 'Gemini’s redraw: check the details match the real piece.'; }, e.currentTarget, 'Gemini is drawing…') }, cur.studio ? 'New studio shot' : 'Studio shot (Gemini)'));
  };
  async function doing(f, btn, label) {
    const was = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = label; }
    picNote.textContent = '';
    try { await f(); redraw(); } catch (e) { picNote.textContent = e.message; } finally { if (btn?.isConnected) { btn.disabled = false; if (btn.textContent === label) btn.textContent = was; } }
  }
  redraw();
  return dialog(host, {
    title: item.id ? item.name : 'Add to the wardrobe', wide: true,
    body: (close) => h('div', { class: 'ln-piece' },
      h('div', { class: 'ln-piece-pic' }, pic, shots, item.id && item.photo && work, picNote),
      h('div', { class: 'ln-piece-form' },
        h('div', { class: 'cr-fields' },
          field('Name', name),
          h('div', { class: 'ln-two' }, field('Category', category), field('Kind', kind)),
          field('Description', description),
          field('Colour', colour),
          h('div', { class: 'ln-group' }, h('span', {}, 'Seasons (none: all year)'), h('div', { class: 'ln-tags' }, seasons)),
          field('Occasions', occasions), field('Notes', notes)),
        suggest, note,
        item.id && h('p', { class: 'cr-dlg-text' }, wornText(item)),
        item.id && h('div', { class: 'ln-row' }, act(close, 'worn', 'Worn today'), act(close, 'ask', 'What goes with this?'), act(close, 'delete', 'Delete…', 'danger')))),
    buttons: [{ label: 'Cancel', value: () => null }, { label: 'Save', kind: 'primary', value: () => {
      if (!name.value.trim()) { name.focus(); note.textContent = 'Give it a name.'; return undefined; }
      return { save: { name: name.value, category: category.value, kind: kind.value, description: description.value, draft: false, colour: colour.value, seasons: seasons.filter((b) => b.classList.contains('on')).map((b) => b.dataset.v), occasions: commas(occasions.value), notes: notes.value } };
    } }],
  });
}

// A new piece from an attachment (a capture or a dropped picture). The attachment's copy goes afterwards: the wardrobe
// keeps its own, smaller one.
export async function addPiece(host, file, { toast }) {
  try {
    if (file.kind !== 'image') throw new Error('Only pictures can go in the wardrobe');
    const r = await pieceDialog(host, { file, img: fileUrl(file.path) });
    if (!r?.save) return null;
    const it = await call(bridge.wardrobeAdd(r.save, file.id));
    toast(`${it.name} is in your wardrobe.`, 'Wardrobe', 2500);
    return it;
  } catch (e) { toast(e.message, 'Wardrobe', 6000); return null; } finally { bridge.attachRemove?.(file.id); }
}

// host: the tab; dialogs: the panel (for dialogs over all of it); askChat(text): ask in Lens's chat
export function mountWardrobe(host, { dialogs, toast, askChat, toCamera }) {
  let data = { items: [], outfits: [], trips: [], space: {}, photos: '' }, view = 'items', only = null, asked = 0, shown = [], busy = false, describing = false;
  const picked = new Set();
  const search = h('input', { class: 'field ln-search', placeholder: 'Search: black jacket, smart shoes…', spellcheck: 'false', 'aria-label': 'Search the wardrobe' });
  const pickList = (label, values) => h('select', { class: 'field', 'aria-label': label }, h('option', { value: '' }, label), values.map((v) => h('option', { value: v }, cap(v))));
  const category = pickList('Any category', CATEGORIES), season = pickList('Any season', SEASONS);
  const occasion = pickList('Any occasion', []), rested = h('select', { class: 'field', 'aria-label': 'Last worn' }, h('option', { value: '' }, 'Worn any time'), h('option', { value: '14' }, 'Not in 2 weeks'), h('option', { value: '60' }, 'Not in 2 months'));
  const tabs = [['items', 'Closet'], ['outfits', 'Outfits'], ['trips', 'Trips']].map(([v, label]) => h('button', { type: 'button', 'data-v': v, onclick: () => { view = v; draw(); } }, label));
  const seg = h('div', { class: 'seg' }, tabs);
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { addFiles([...file.files]); file.value = ''; } });
  const folder = h('input', { type: 'file', webkitdirectory: '', hidden: true, onchange: () => { importFiles([...folder.files]); folder.value = ''; } });
  const add = h('button', { type: 'button', class: 'btn primary', title: 'One photo opens its page; several are imported together', onclick: () => file.click() }, 'Add photos…');
  const imp = h('button', { type: 'button', class: 'btn', title: 'Every photo in a folder: saved at once, cleaned up on this Mac, then Claude names and describes each one (in Tasks)', onclick: () => folder.click() }, 'Import a folder…');
  const cam = h('button', { type: 'button', class: 'btn', onclick: toCamera }, 'Use the camera');
  const askBtn = (label, title, f) => h('button', { type: 'button', class: 'btn', title, onclick: f }, label);
  const asks = h('div', { class: 'ln-asks' },
    askBtn('Outfit ideas', 'Claude puts outfits together from what you own, for your next few days', () => askChat('Suggest three outfits from my wardrobe for the next few days. Check the weather and my calendar first. Show each one with wardrobe_show (idea: true), a short title and one sentence on why it works.')),
    askBtn('Plan a trip…', 'Claude plans what to wear each day and what to pack', () => planTrip()),
    askBtn('What’s missing?', 'Claude looks for gaps: what would make the most new outfits', () => askChat('What is missing from my wardrobe? Use wardrobe_stats and wardrobe_list, think about my calendar and the season, and suggest the three to five pieces that would make the most new outfits with what I already own, saying why for each. Also tell me which pieces I never wear.')));
  const filters = h('div', { class: 'ln-filters' }, search, category, season, occasion, rested);
  const drafts = h('div', { class: 'ln-drafts' });
  const grid = h('div', { class: 'ln-grid scroll' });
  const bar = h('div', { class: 'ln-pickbar' }), meter = h('div', { class: 'ln-meter' });
  const box = h('div', { class: 'ln-ward' }, h('div', { class: 'ln-ward-top' }, seg, h('span', { class: 'ln-gap' }), cam, imp, add, file, folder), asks, filters, drafts, grid, bar, meter, h('div', { class: 'att-drop' }, 'Drop pictures to add them'));
  host.appendChild(box);

  const photo = (it) => shotUrl(it, data.photos);
  const picture = (it) => { const c = itemCard(it, data.photos); if (!c.img) return h('i', {}, it.name[0].toUpperCase()); return h('img', { src: c.img, alt: '', loading: 'lazy', draggable: 'false' }); };
  const run = async (f) => { try { return await f(); } catch (e) { toast(e.message, 'Wardrobe', 6000); return null; } };

  async function load() {
    const r = await bridge.wardrobeLoad?.().catch((e) => ({ ok: false, error: e.message }));
    if (!r?.ok) { grid.replaceChildren(h('div', { class: 'board-empty' }, r?.error || 'The wardrobe works in the Mac app.')); add.disabled = cam.disabled = imp.disabled = true; return; }
    data = { trips: [], ...r.result };
    add.disabled = cam.disabled = imp.disabled = false;
    for (const id of picked) if (!data.items.some((x) => x.id === id)) picked.delete(id);
    const was = occasion.value, all = [...new Set(data.items.flatMap((x) => x.occasions || []))].sort();
    occasion.replaceChildren(h('option', { value: '' }, 'Any occasion'), ...all.map((v) => h('option', { value: v }, cap(v))));
    occasion.value = all.includes(was) ? was : '';
    await filter();
  }
  async function filter() {
    const turn = ++asked;
    const f = { query: search.value, category: category.value, season: season.value, occasion: occasion.value, not_worn_days: +rested.value || 0 };
    const r = await bridge.wardrobeFind(f);
    if (turn !== asked) return; // typed on meanwhile
    const by = new Map(data.items.map((x) => [x.id, x]));
    shown = (r.ok ? r.result : []).map((id) => by.get(id)).filter((x) => x && (!only || only.includes(x.id)));
    draw();
  }
  function draw() {
    tabs.forEach((b) => { b.classList.toggle('on', b.dataset.v === view); b.setAttribute('aria-pressed', String(b.dataset.v === view)); });
    filters.hidden = view !== 'items';
    grid.classList.toggle('outfits', view === 'outfits');
    grid.classList.toggle('trips', view === 'trips');
    const waiting = data.items.filter((x) => x.draft);
    drafts.hidden = !waiting.length || view !== 'items';
    drafts.replaceChildren(h('span', {}, describing ? `Claude is describing ${waiting.length} new piece${waiting.length > 1 ? 's' : ''}: follow it in Tasks.` : `${waiting.length} new piece${waiting.length > 1 ? 's' : ''} still need${waiting.length > 1 ? '' : 's'} a name and description.`),
      !describing && h('button', { type: 'button', class: 'btn primary', title: 'Sends each photo to Claude', onclick: () => describe(waiting.map((x) => x.id)) }, 'Describe with Claude'));
    if (view === 'outfits') drawOutfits(); else if (view === 'trips') drawTrips(); else drawItems();
    const n = picked.size;
    bar.hidden = !n || view !== 'items';
    if (n) bar.replaceChildren(h('span', {}, `${n} picked`), h('button', { type: 'button', class: 'btn primary', onclick: saveOutfit }, 'Save as outfit'),
      h('button', { type: 'button', class: 'btn', onclick: () => run(async () => { await call(bridge.wardrobeWorn({ items: [...picked] })); picked.clear(); toast('Noted as worn today.', 'Wardrobe', 2200); draw(); }) }, 'Worn today'),
      h('button', { type: 'button', class: 'btn', onclick: () => askChat(`Do these go together: ${[...picked].map((id) => data.items.find((x) => x.id === id)?.name).filter(Boolean).join(', ')}? Look at their photos.`) }, 'Do these go together?'),
      h('button', { type: 'button', class: 'btn', onclick: () => { picked.clear(); draw(); } }, 'Clear'));
    const s = data.space, mb = (v) => (v / 1e6 < 10 ? (v / 1e6).toFixed(1) : Math.round(v / 1e6));
    meter.classList.toggle('warn', !!s.warn);
    meter.textContent = !s.cap ? '' : s.full ? `Photos have reached their ${mb(s.cap)} MB limit: delete some pieces to add more.` : s.warn ? `Photos are using ${mb(s.used)} of ${mb(s.cap)} MB: nearly full.` : `${data.items.length} ${data.items.length === 1 ? 'piece' : 'pieces'} · ${mb(s.used)} of ${mb(s.cap)} MB, kept on this Mac`;
  }
  function drawItems() {
    const kids = [];
    if (only) kids.push(h('button', { type: 'button', class: 'btn ln-wide', onclick: () => { only = null; filter(); } }, `Showing ${shown.length} picked by Claude. Show everything`));
    if (!data.items.length) kids.push(h('div', { class: 'board-empty ln-wide' }, 'Nothing here yet. Drop photos of your clothes, or hold a piece up to the camera and press Save to wardrobe. Claude can fill in the details.'));
    else if (!shown.length) kids.push(h('div', { class: 'board-empty ln-wide' }, 'Nothing matches.'));
    const card = (it) => {
      const on = picked.has(it.id);
      return h('div', { class: `ln-item${on ? ' on' : ''}${it.draft ? ' draft' : ''}` },
        h('button', { type: 'button', class: 'cloth', title: `${it.name}: open`, onclick: () => open(it.id) }, picture(it), h('b', {}, it.draft ? 'New piece' : it.name), h('small', {}, it.draft ? 'Details to come' : [it.kind || it.colour, it.kind ? it.colour : it.category].filter(Boolean).join(' · '))),
        h('button', { type: 'button', class: 'ln-pick', 'aria-pressed': String(on), 'aria-label': `Pick ${it.name}`, title: 'Pick, to save an outfit', onclick: () => { on ? picked.delete(it.id) : picked.add(it.id); draw(); } }, '✓'));
    };
    // like a shop: a row for each category, its pieces side by side; a plain grid while searching or filtering
    const browsing = !only && !search.value.trim() && !category.value && !season.value && !occasion.value && !rested.value;
    grid.classList.toggle('rows', browsing && shown.length > 0);
    if (browsing && shown.length) {
      for (const c of SHELVES) {
        const its = shown.filter((x) => x.category === c).sort((a, b) => !!b.draft - !!a.draft || String(a.kind || '').localeCompare(String(b.kind || '')) || a.name.localeCompare(b.name));
        if (!its.length) continue;
        kids.push(h('section', { class: 'ln-shelf ln-wide' },
          h('button', { type: 'button', class: 'ln-shelf-h', title: `Only ${c}`, onclick: () => { category.value = c; filter(); } }, h('b', {}, cap(c)), h('small', {}, String(its.length)), h('span', {}, 'See all ›')),
          h('div', { class: 'ln-shelf-row' }, its.map(card))));
      }
    } else kids.push(...shown.map(card));
    grid.replaceChildren(...kids);
  }
  function drawTrips() {
    const by = new Map(data.items.map((x) => [x.id, x]));
    const strip = (ids) => h('div', { class: 'ln-strip' }, ids.map((id) => by.get(id)).filter(Boolean).map((it) => h('button', { type: 'button', title: it.name, onclick: () => open(it.id) }, picture(it))));
    const when = (t) => [t.start, t.end].filter(Boolean).map((d) => new Date(d + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })).join(' – ');
    if (!data.trips.length) return grid.replaceChildren(h('div', { class: 'board-empty ln-wide' }, 'No trips yet. Press Plan a trip…: Claude checks the weather and your calendar, picks what to wear each day from your wardrobe, and saves the packing list here.'),
      h('button', { type: 'button', class: 'btn primary', onclick: () => planTrip() }, 'Plan a trip…'));
    grid.replaceChildren(...data.trips.map((t) => h('div', { class: 'ln-trip ln-wide' },
      h('div', { class: 'ln-trip-h' }, h('b', {}, t.name), h('small', {}, [t.place, when(t)].filter(Boolean).join(' · '))),
      t.notes && h('p', { class: 'ln-trip-note' }, t.notes),
      t.days.map((d) => h('div', { class: 'ln-day' },
        h('div', { class: 'ln-day-h' }, h('b', {}, d.date ? new Date(d.date + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : 'Any day'), d.label && h('span', {}, d.label)),
        d.items.length > 0 && strip(d.items), d.note && h('small', {}, d.note))),
      h('div', { class: 'ln-day' }, h('div', { class: 'ln-day-h' }, h('b', {}, 'Pack'), h('span', {}, `${t.pack.length} piece${t.pack.length === 1 ? '' : 's'}`)), strip(t.pack), t.extras?.length > 0 && h('small', {}, `Also bring: ${t.extras.join(', ')}`)),
      h('div', { class: 'ln-row' },
        h('button', { type: 'button', class: 'btn', onclick: () => askChat(`Let's change my trip plan "${t.name}" (${t.id}). Show me it with wardrobe_trips and ask what to change.`) }, 'Change with Claude'),
        h('button', { type: 'button', class: 'btn danger', onclick: () => run(async () => { if (await confirmDelete(dialogs, { title: `Delete ${t.name}?`, text: 'Only the plan goes. The clothes stay in your wardrobe.' })) await call(bridge.wardrobeRemoveTrip(t.id)); }) }, 'Delete…')))));
  }
  const planTrip = () => run(async () => {
    const r = await ask(dialogs, { title: 'Plan a trip', ok: 'Ask Claude', fields: [
      { key: 'place', label: 'Where', placeholder: 'Lisbon', required: true },
      { key: 'start', label: 'From (YYYY-MM-DD)', placeholder: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10), required: true },
      { key: 'end', label: 'To (YYYY-MM-DD)', placeholder: new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10) },
      { key: 'plans', label: 'What you’re doing', placeholder: 'A wedding on Saturday, walking the city, one smart dinner', long: true }] });
    if (!r) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.start) || (r.end && !/^\d{4}-\d{2}-\d{2}$/.test(r.end))) throw new Error('Write the dates as YYYY-MM-DD, e.g. 2027-02-03');
    view = 'trips'; draw();
    askChat(`Plan what to wear and pack for my trip to ${r.place}, ${r.start}${r.end ? ` to ${r.end}` : ''}.${r.plans ? ` What I'm doing: ${r.plans}.` : ''} Use trip_weather for the place and dates, my calendar for those days, and wardrobe_list (wardrobe_photo when you need to see a piece). Choose an outfit for each day from what I own, re-wearing pieces sensibly to keep the bag small, with one line on why. Save it with wardrobe_save_trip, then show the pack list with wardrobe_show and tell me anything I don't own that I should bring.`);
  });
  function drawOutfits() {
    if (!data.outfits.length) return grid.replaceChildren(h('div', { class: 'board-empty ln-wide' }, 'No outfits yet. Pick pieces with the ticks under Items, then Save as outfit, or ask Claude to put one together.'));
    grid.replaceChildren(...data.outfits.map((o) => {
      const its = o.items.map((id) => data.items.find((x) => x.id === id)).filter(Boolean);
      return h('div', { class: 'ln-outfit' },
        h('div', { class: 'ln-strip' }, its.map((it) => h('button', { type: 'button', title: it.name, onclick: () => open(it.id) }, picture(it)))),
        h('b', {}, o.name), h('small', {}, [o.notes, wornText(o)].filter(Boolean).join(' · ')),
        h('div', { class: 'ln-row' },
          h('button', { type: 'button', class: 'btn', onclick: () => run(async () => { await call(bridge.wardrobeWorn({ outfit: o.id })); toast(`${o.name}: worn today.`, 'Wardrobe', 2200); }) }, 'Worn today'),
          h('button', { type: 'button', class: 'btn', onclick: () => run(async () => {
            const r = await ask(dialogs, { title: 'Change the outfit', fields: [{ key: 'name', label: 'Name', value: o.name, required: true }, { key: 'notes', label: 'Notes', value: o.notes, long: true }] });
            if (r) await call(bridge.wardrobeOutfit({ outfit: o.id, ...r }));
          }) }, 'Edit'),
          h('button', { type: 'button', class: 'btn danger', onclick: () => run(async () => {
            if (await confirmDelete(dialogs, { title: `Delete ${o.name}?`, text: 'Only the outfit goes. Its pieces stay in your wardrobe.' })) await call(bridge.wardrobeRemoveOutfit(o.id));
          }) }, 'Delete…')));
    }));
  }
  const saveOutfit = () => run(async () => {
    const r = await ask(dialogs, { title: 'Save as outfit', fields: [{ key: 'name', label: 'Name', placeholder: 'Presentation day', required: true }, { key: 'notes', label: 'Notes', long: true }] });
    if (!r) return;
    await call(bridge.wardrobeOutfit({ ...r, items: [...picked] }));
    picked.clear(); view = 'outfits'; draw();
  });
  const open = (id) => run(async () => {
    const it = data.items.find((x) => x.id === id);
    if (!it) throw new Error('That piece is no longer in your wardrobe');
    const r = await pieceDialog(dialogs, { item: it, img: photo(it), photos: data.photos });
    if (r?.save) await call(bridge.wardrobeUpdate(id, r.save));
    else if (r?.act === 'worn') { await call(bridge.wardrobeWorn({ items: [id] })); toast(`${it.name}: worn today.`, 'Wardrobe', 2200); }
    else if (r?.act === 'ask') askChat(`What goes with my ${it.name}? (wardrobe item ${it.id})`);
    else if (r?.act === 'delete' && await confirmDelete(dialogs, { title: `Delete ${it.name}?`, text: 'The piece and its photo are deleted for good, and it comes out of any outfits.' })) await call(bridge.wardrobeRemove(id));
  });

  // drafts described by Claude, one job in Tasks
  async function describe(ids) {
    if (describing || !ids.length) return;
    describing = true; draw();
    try { await describeDrafts(ids, { toast }); } finally { describing = false; load(); }
  }
  // many photos at once: each saved as a draft and cleaned up, then all described in one job
  async function importFiles(files) {
    const pics = files.filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|webp|tiff?)$/i.test(f.name || ''));
    if (!pics.length) return toast('No pictures in that folder.', 'Wardrobe', 4000);
    if (busy || !bridge.attachAdd) return;
    busy = true;
    const made = [];
    let failed = 0;
    imp.disabled = add.disabled = true;
    try {
      for (const [i, f] of pics.entries()) {
        imp.textContent = `Importing ${i + 1} of ${pics.length}…`;
        const path = bridge.pathForFile(f);
        const r = await bridge.attachAdd(path ? { path } : { name: f.name || 'picture.png', data: await f.arrayBuffer() }).catch((e) => ({ ok: false, error: e.message }));
        if (!r.ok) { failed++; continue; }
        try { const x = await call(bridge.wardrobeImport(r.id)); made.push(x.item.id); } catch (e) { failed++; if (/limit/.test(e.message)) { toast(e.message, 'Wardrobe', 8000); break; } } finally { bridge.attachRemove?.(r.id); }
      }
    } finally { busy = false; imp.textContent = 'Import a folder…'; imp.disabled = add.disabled = false; }
    toast(`${made.length} piece${made.length === 1 ? '' : 's'} saved${failed ? `, ${failed} couldn’t be read` : ''}. Claude is describing them now: see Tasks.`, 'Wardrobe', 5000);
    view = 'items'; await load();
    describe(made);
  }
  async function addFiles(files) {
    if (files.length > 1) return importFiles(files);
    if (busy || !bridge.attachAdd) return;
    busy = true;
    try {
      for (const f of files) {
        const path = bridge.pathForFile(f);
        const r = await bridge.attachAdd(path ? { path } : { name: f.name || 'picture.png', data: await f.arrayBuffer() }).catch((e) => ({ ok: false, error: e.message }));
        if (!r.ok) { toast(`${f.name}: ${r.error}`, 'Wardrobe', 6000); continue; }
        await addPiece(dialogs, r, { toast });
      }
    } finally { busy = false; }
  }
  const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
  box.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; box.classList.add('drop'); });
  box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove('drop'); });
  box.addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); box.classList.remove('drop'); addFiles([...e.dataTransfer.files]); });
  search.oninput = filter;
  [category, season, occasion, rested].forEach((s) => { s.onchange = filter; });
  const off = bridge.onWardrobeChanged?.(load);
  load();

  return {
    // from a card in a chat: one piece, or the ones Claude picked
    async show({ item, ids } = {}) {
      view = 'items'; only = ids || null;
      search.value = category.value = season.value = occasion.value = rested.value = '';
      await load();
      if (item) open(item);
    },
    focus: () => search.focus(),
    unmount: () => off?.(),
  };
}
