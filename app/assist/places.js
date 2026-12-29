// Weather, saved places and directions. All free and keyless, as in Atlas: Open-Meteo for the weather and for
// finding a town, Nominatim (OpenStreetMap) for addresses, OSRM for routes.
// Orbit has no phone location (Atlas got it from a phone Shortcut), so "here" means the saved place marked home,
// else the city in Settings → Assistant.
const data = require('./data');
const T = require('./time');

const UA = 'Orbit personal desktop (macOS)';
const WMO = { 0: 'clear', 1: 'mostly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'fog', 51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain', 71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains', 80: 'rain showers', 81: 'rain showers', 82: 'violent rain showers', 85: 'snow showers', 86: 'snow showers', 95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with hail' };

async function getJSON(url, headers = {}) {
  const r = await fetch(url, { headers: { 'user-agent': UA, ...headers }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.json();
}
const dist = (a, b) => { const R = 6371e3, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad; const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };

// ---------------------------------------------------------------- saved places
const places = () => data.load('places', {});
function home() { const p = Object.values(places()); return p.find((x) => x.kind === 'home') || null; }
async function cityPoint(name) {
  const j = await getJSON('https://geocoding-api.open-meteo.com/v1/search?' + new URLSearchParams({ name, count: '1', language: 'en' }));
  const c = j.results?.[0];
  if (!c) throw new Error(`Couldn't find a town called "${name}"`);
  return { lat: c.latitude, lon: c.longitude, label: c.name, source: 'Open-Meteo' };
}
async function here() {
  const h = home();
  if (h) return { lat: h.lat, lon: h.lon, label: h.name, source: 'your saved home' };
  const city = data.prefs().city;
  if (!city) throw new Error('No home city is set yet: add one in Settings → Assistant, or name a place');
  return cityPoint(city);
}

const cache = new Map();
let lastCall = 0;
async function nominatim(q, near) {
  const wait = 1100 - (Date.now() - lastCall); // Nominatim asks for at most one request a second
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  const params = { q, format: 'jsonv2', limit: '6' };
  if (near) { const d = 0.75; params.viewbox = `${near.lon - d},${near.lat + d},${near.lon + d},${near.lat - d}`; }
  return getJSON('https://nominatim.openstreetmap.org/search?' + new URLSearchParams(params));
}
// a name to a point: saved places first, then "here", then OpenStreetMap (nearest of several matches)
async function resolve(name) {
  const q = String(name || '').trim(), low = q.toLowerCase();
  if (!q) return null;
  if (['here', 'me', 'my location', 'where i am', 'current location', 'home'].includes(low)) return here();
  const saved = Object.values(places()).find((p) => low === p.name.toLowerCase() || low.includes(p.name.toLowerCase()) || p.name.toLowerCase().includes(low));
  if (saved) return { lat: saved.lat, lon: saved.lon, label: saved.name, source: 'a place you saved' };
  const hit = cache.get(low);
  if (hit && Date.now() - hit.at < 864e5) return hit.p;
  let near = null; try { near = await here(); } catch {}
  const rows = await nominatim(q, near);
  if (!rows.length) return null;
  const row = near && rows.length > 1 ? rows.reduce((a, b) => (dist(near, { lat: +a.lat, lon: +a.lon }) <= dist(near, { lat: +b.lat, lon: +b.lon }) ? a : b)) : rows[0];
  const p = { lat: +row.lat, lon: +row.lon, label: String(row.display_name || q).split(',')[0], address: row.display_name, source: 'OpenStreetMap' };
  cache.set(low, { at: Date.now(), p });
  return p;
}

async function savePlace({ name, address, kind = 'other', subtext = '' }) {
  name = String(name || '').trim();
  if (!name || !address) throw new Error('A place needs a name and an address (or a well-known place name)');
  const rows = await nominatim(String(address));
  if (!rows.length) throw new Error(`Couldn't find "${address}"`);
  const p = { name, kind: ['home', 'work', 'other'].includes(kind) ? kind : 'other', lat: +rows[0].lat, lon: +rows[0].lon, address: rows[0].display_name, subtext };
  data.update('places', {}, (all) => { if (p.kind === 'home') for (const x of Object.values(all)) if (x.kind === 'home') x.kind = 'other'; data.trash('places', all[name.toLowerCase()]); all[name.toLowerCase()] = p; });
  return `Saved ${name} (${p.kind}) at ${p.address}`;
}
function listPlaces() { const l = Object.values(places()); return l.length ? l.map((p) => ({ name: p.name, kind: p.kind, subtext: p.subtext || undefined, address: p.address })) : 'No saved places. Save one with save_place (e.g. home).'; }
const forgetPlace = (name) => data.update('places', {}, (all) => { const k = String(name).toLowerCase().trim(); if (!all[k]) return 'No place by that name'; data.trash('places', all[k]); delete all[k]; return 'Forgotten'; });
const describePlace = (name, subtext) => data.update('places', {}, (all) => { const p = all[String(name).toLowerCase().trim()]; if (!p) return 'No place by that name'; p.subtext = String(subtext || ''); return 'Updated'; });

// ---------------------------------------------------------------- weather
async function weather({ hours_ahead = 12, place = '' } = {}) {
  const at = place ? await resolve(place) : await here();
  if (!at) throw new Error(`Couldn't find "${place}"`);
  const p = new URLSearchParams({ latitude: at.lat, longitude: at.lon, timezone: 'auto', current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m', hourly: 'precipitation_probability,weather_code', daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code,sunset', forecast_days: '2' });
  const d = await getJSON('https://api.open-meteo.com/v1/forecast?' + p);
  const cur = d.current, h = d.hourly, day = d.daily;
  const nowHour = (cur.time || '').slice(0, 13);
  const idx = h.time.map((t, i) => (t.slice(0, 13) >= nowHour ? i : -1)).filter((i) => i >= 0).slice(0, Math.max(1, +hours_ahead || 12));
  const probs = idx.map((i) => h.precipitation_probability[i] || 0), max = Math.max(0, ...probs);
  const rainAt = idx.filter((i) => (h.precipitation_probability[i] || 0) >= 50).map((i) => h.time[i].slice(11, 16));
  const umbrella = max >= 50 || idx.some((i) => h.weather_code[i] >= 61);
  let summary = `${at.label}: ${Math.round(cur.temperature_2m)}°C and ${WMO[cur.weather_code] || 'unknown'}, feels like ${Math.round(cur.apparent_temperature)}. High ${Math.round(day.temperature_2m_max[0])}, low ${Math.round(day.temperature_2m_min[0])}. `;
  summary += rainAt.length ? `Rain likely around ${rainAt[0]}${rainAt.length > 1 ? ` to ${rainAt[rainAt.length - 1]}` : ''} (${max}% chance). Take an umbrella.` : max >= 30 ? `Small chance of rain (${max}%).` : 'No rain expected.';
  return { place: at.label, now: { temp_c: cur.temperature_2m, feels_like_c: cur.apparent_temperature, humidity: cur.relative_humidity_2m, conditions: WMO[cur.weather_code] || 'unknown', wind_kmh: cur.wind_speed_10m }, today: { high_c: day.temperature_2m_max[0], low_c: day.temperature_2m_min[0], rain_chance_max: day.precipitation_probability_max[0], conditions: WMO[day.weather_code[0]] || 'unknown', sunset: String(day.sunset[0]).slice(11, 16) }, tomorrow: day.temperature_2m_max.length > 1 ? { high_c: day.temperature_2m_max[1], low_c: day.temperature_2m_min[1], rain_chance_max: day.precipitation_probability_max[1], conditions: WMO[day.weather_code[1]] || 'unknown' } : undefined, next_hours: { max_rain_chance: max, likely_rain_at: rainAt.slice(0, 6) }, umbrella_recommended: umbrella, summary };
}

// A trip's days (packing, Lens's wardrobe): the forecast for the days within the next 16, and for days further off what
// the same dates were like last year, said as such.
async function tripWeather({ place, start, end } = {}) {
  const at = place ? await resolve(place) : await here();
  if (!at) throw new Error(`Couldn't find "${place}"`);
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(start || '')) throw new Error('start must be a date, YYYY-MM-DD');
  if (end && !iso.test(end)) throw new Error('end must be a date, YYYY-MM-DD');
  end ||= start;
  const day = (s) => Date.parse(s + 'T12:00:00Z'), n = Math.round((day(end) - day(start)) / 864e5) + 1;
  if (n < 1) throw new Error('The trip ends before it starts');
  if (n > 31) throw new Error('One month at most');
  const dates = Array.from({ length: n }, (_, i) => new Date(day(start) + i * 864e5).toISOString().slice(0, 10));
  const today = new Date().toISOString().slice(0, 10), last = new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10);
  const fields = 'temperature_2m_max,temperature_2m_min,precipitation_sum,weather_code,wind_speed_10m_max';
  const out = new Map();
  const soon = dates.filter((d) => d >= today && d <= last);
  if (soon.length) {
    const j = await getJSON('https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({ latitude: at.lat, longitude: at.lon, timezone: 'auto', daily: fields + ',precipitation_probability_max', start_date: soon[0], end_date: soon.at(-1) }));
    j.daily.time.forEach((t, i) => out.set(t, { date: t, source: 'forecast', high_c: j.daily.temperature_2m_max[i], low_c: j.daily.temperature_2m_min[i], rain_chance: j.daily.precipitation_probability_max[i], rain_mm: j.daily.precipitation_sum[i], wind_kmh: j.daily.wind_speed_10m_max[i], conditions: WMO[j.daily.weather_code[i]] || 'unknown' }));
  }
  const later = dates.filter((d) => !out.has(d));
  if (later.length) { // the same days a year before (or two, for days in the past year's future)
    // the latest year that day has passed in, at least a week ago (the archive runs a few days behind)
    const week = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
    const back = (d) => { let y = Math.min(+d.slice(0, 4), +week.slice(0, 4)); while (`${y}${d.slice(4)}` > week) y--; return `${y}${d.slice(4).replace('-02-29', '-02-28')}`; };
    const from = back(later[0]), to = back(later.at(-1));
    const j = await getJSON('https://archive-api.open-meteo.com/v1/archive?' + new URLSearchParams({ latitude: at.lat, longitude: at.lon, timezone: 'auto', daily: fields, start_date: from <= to ? from : to, end_date: from <= to ? to : from }));
    const by = new Map(j.daily.time.map((t, i) => [t, i]));
    for (const d of later) {
      const i = by.get(back(d));
      if (i == null) continue;
      out.set(d, { date: d, source: `same day in ${back(d).slice(0, 4)}, not a forecast`, high_c: j.daily.temperature_2m_max[i], low_c: j.daily.temperature_2m_min[i], rain_mm: j.daily.precipitation_sum[i], wind_kmh: j.daily.wind_speed_10m_max[i], conditions: WMO[j.daily.weather_code[i]] || 'unknown' });
    }
  }
  const days = dates.map((d) => out.get(d) || { date: d, source: 'no data' });
  const known = days.filter((d) => d.high_c != null);
  const summary = known.length ? `${at.label}, ${start}${end !== start ? ` to ${end}` : ''}: highs ${Math.round(Math.min(...known.map((d) => d.high_c)))} to ${Math.round(Math.max(...known.map((d) => d.high_c)))}°C, lows down to ${Math.round(Math.min(...known.map((d) => d.low_c)))}°C, ${known.filter((d) => (d.rain_mm || 0) >= 1).length} of ${known.length} days with rain.${known.some((d) => d.source !== 'forecast') ? ' Days more than about two weeks off use last year\'s weather as a guide.' : ''}` : 'No weather found for those dates.';
  return { place: at.label, days, summary };
}

// ---------------------------------------------------------------- directions
const PROFILE = { drive: 'driving', driving: 'driving', car: 'driving', walk: 'foot', walking: 'foot', foot: 'foot', cycle: 'bike', cycling: 'bike', bike: 'bike' };
const SPEED = { foot: 4.8, bike: 15 }; // the public OSRM server only routes cars: walking and cycling are timed from the distance
const TURN = { left: 'Left', 'slight left': 'Slight left', 'sharp left': 'Sharp left', right: 'Right', 'slight right': 'Slight right', 'sharp right': 'Sharp right', straight: 'Straight on', uturn: 'Turn around' };
const short = (m) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`);
const sayDist = (km) => { const mi = km * 0.621371; return mi < 0.6 ? `${Math.round(km * 100) * 10} metres` : mi < 10 ? `${mi.toFixed(1)} miles` : `${Math.round(mi)} miles`; };
const sayMins = (m) => { m = Math.round(m); if (m < 60) return `${m} minutes`; const h = Math.floor(m / 60), r = m % 60; return `${h === 1 ? 'an hour' : h + ' hours'}${r ? ` and ${r} minutes` : ''}`; };
function steps(route, limit = 8) {
  const st = route.legs?.[0]?.steps || [], out = [];
  st.forEach((s, i) => {
    const man = s.maneuver || {}, road = (s.name || '').trim(), m = Math.round(s.distance || 0);
    if (man.type === 'depart') return out.push(`Set off${road ? ' along ' + road : ''}`);
    if (man.type === 'arrive') return out.push('Arrive');
    if (m < 40 && i > 0 && i < st.length - 2) return;
    const turn = TURN[man.modifier] || (man.modifier ? man.modifier[0].toUpperCase() + man.modifier.slice(1) : 'Continue');
    if (man.type === 'roundabout' || man.type === 'rotary') out.push(man.exit ? `At the roundabout, take exit ${man.exit}` : 'At the roundabout');
    else out.push(road ? `${turn} onto ${road}${m >= 150 ? ` (${short(m)})` : ''}` : turn);
  });
  return out.length > limit ? [out[0], ...out.slice(1, -1).slice(0, limit - 2), out[out.length - 1]] : out;
}
async function directions({ destination, origin = 'here', mode = 'walk', arrive_by = '' }) {
  const a = await resolve(origin || 'here'), b = await resolve(destination);
  if (!a) throw new Error(`Couldn't find "${origin}"`);
  if (!b) throw new Error(`Couldn't find "${destination}"`);
  const profile = PROFILE[String(mode || 'walk').toLowerCase()] || 'foot';
  const crow = dist(a, b) / 1000;
  const mapsLink = `https://maps.apple.com/?saddr=${a.lat},${a.lon}&daddr=${b.lat},${b.lon}&dirflg=${profile === 'driving' ? 'd' : profile === 'foot' ? 'w' : 'c'}`;
  if (crow < 0.075) return { from: a, to: b, mode: profile, distance_km: 0, minutes: 0, spoken: "you're already there", line: [] };
  let r;
  try { r = await getJSON(`https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson&steps=true`); }
  catch { return { from: a, to: b, error: 'The routing service is unavailable', straight_line_km: +crow.toFixed(1), maps: mapsLink }; }
  if (r.code !== 'Ok' || !r.routes?.length) return { from: a, to: b, error: 'No route found', maps: mapsLink };
  const leg = r.routes[0];
  let km = leg.distance / 1000, approx = false;
  if (SPEED[profile] && crow < 1.5 && km > crow * 1.4) { km = crow * 1.25; approx = true; } // one-way systems send a car round the block
  const minutes = profile === 'driving' ? leg.duration / 60 : (km / SPEED[profile]) * 60;
  const coords = leg.geometry.coordinates, every = Math.max(1, Math.ceil(coords.length / 240));
  const out = { from: a, to: b, mode: profile, distance_km: +km.toFixed(1), distance_miles: +(km * 0.621371).toFixed(1), minutes: Math.round(minutes), timing: profile === 'driving' ? 'from the route' : approx ? 'straight-line estimate: the road route detours' : 'estimated from the distance', spoken: `${sayDist(km)}, about ${sayMins(minutes)} by ${{ driving: 'car', foot: 'foot', bike: 'bike' }[profile]}`, directions: steps(leg), line: coords.filter((_, i) => i % every === 0 || i === coords.length - 1).map(([lon, lat]) => [+lat.toFixed(5), +lon.toFixed(5)]), maps: mapsLink };
  if (arrive_by) { try { const t = T.parse(arrive_by); out.leave_by = T.hm(new Date(t - minutes * 60e3)); } catch {} }
  return out;
}

module.exports = { weather, tripWeather, resolve, directions, savePlace, listPlaces, forgetPlace, describePlace, here };
