import * as store from './store.js';
import { TYPES, outfitKey, pickOutfit, wantedWarmth, needsLayer } from './picker.js';
import { figureImage, sampleCloset } from './drawings.js';
import { labelPhoto, outfitPrompt, pictureOutfit } from './ai.js';

const $ = (id) => document.getElementById(id);
const PLURAL = { top: 'Tops', bottom: 'Bottoms', dress: 'Dresses', outerwear: 'Jackets and cardigans', shoes: 'Shoes', accessory: 'Belts, bags and jewelry' };
const SINGULAR = { top: 'Top', bottom: 'Bottom', dress: 'Dress or jumpsuit', outerwear: 'Jacket or cardigan', shoes: 'Shoes', accessory: 'Belt, bag or jewelry' };
const WARMTH = ['Light', 'Medium', 'Warm'], DRESSY = ['Casual', 'Smart', 'Dressy'];
const TEMPS = { Cold: { high: 3, low: -3, rain: 0 }, Mild: { high: 16, low: 10, rain: 0 }, Hot: { high: 27, low: 18, rain: 0 } };

let items = [], looks = [], history = [], settings = {}, plan = null, weather = null;
let view = 'today', busyKey = null, pictureError = '';

// ---------- helpers ----------
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (['value', 'checked', 'disabled', 'multiple', 'hidden'].includes(k)) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
const saveKv = (k, v) => store.put('kv', k, v);
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 4000);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { console.error(e); toast(e.message || 'Something went wrong. Try again.'); } };
const segment = (names, value, onpick) => h('div', { class: 'seg', role: 'group' }, names.map((n, i) =>
  h('button', { type: 'button', 'aria-pressed': String(value === i), onclick: () => onpick(i) }, n)));

// ---------- weather ----------
async function loadWeather() {
  if (settings.temp) return { ...TEMPS[settings.temp], label: settings.temp + ' day' };
  if (!settings.place) return { ...TEMPS.Mild, label: null };
  const saved = await store.get('kv', 'weather');
  if (saved?.date === today() && saved.place === settings.place.join()) return saved;
  const [lat, lon] = settings.place;
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=apparent_temperature_max,apparent_temperature_min,precipitation_probability_max&timezone=auto&forecast_days=1`);
    if (!r.ok) throw new Error(r.status);
    const d = (await r.json()).daily;
    const w = { date: today(), place: settings.place.join(), high: Math.round(d.apparent_temperature_max[0]), low: Math.round(d.apparent_temperature_min[0]), rain: d.precipitation_probability_max[0] ?? 0 };
    w.label = `Feels like ${w.low}° to ${w.high}°C` + (w.rain >= 50 ? `, ${w.rain}% chance of rain or snow` : '');
    await saveKv('weather', w);
    return w;
  } catch {
    return { ...TEMPS.Mild, label: "Couldn't get the weather, so this assumes a mild day" };
  }
}
const askLocation = guard(async () => {
  const pos = await new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, () => no(new Error("Your phone didn't share its location. Pick the weather in Settings instead.")), { timeout: 15000 }));
  // Rounded to about 10 km, which is all a forecast needs.
  settings.place = [pos.coords.latitude, pos.coords.longitude].map((n) => Math.round(n * 10) / 10);
  settings.temp = null;
  await saveKv('settings', settings);
  await refreshDay();
});

// ---------- today's outfit ----------
const outfit = () => plan?.ids?.map((id) => items.find((i) => i.id === id)).filter(Boolean) ?? [];
async function choose() {
  const picked = pickOutfit({ items: items.filter((i) => !i.check), looks, history, weather, dressiness: settings.dressiness, date: today() });
  plan = { date: today(), ids: picked?.map((i) => i.id) ?? null, day: dayKind(), worn: false };
  pictureError = '';
  await saveKv('plan', plan);
}
const dayKind = () => wantedWarmth(weather.high) + '/' + needsLayer(weather);
async function refreshDay() {
  weather = await loadWeather();
  const stale = !plan || plan.date !== today() || !plan.ids || outfit().length !== plan.ids.length || (!plan.worn && plan.day !== dayKind());
  if (stale) await choose();
  render();
  autoPicture();
}
const tryAnother = guard(async () => {
  history.push({ date: today(), ids: plan.ids, status: 'skipped' });
  await saveKv('history', history);
  await choose();
  render();
});
const toggleWorn = guard(async () => {
  if (plan.worn) {
    const at = history.findLastIndex((x) => x.date === plan.date && x.status === 'worn');
    if (at >= 0) history.splice(at, 1);
  } else history.push({ date: plan.date, ids: plan.ids, status: 'worn' });
  plan.worn = !plan.worn;
  await saveKv('history', history);
  await saveKv('plan', plan);
  render();
});
const startOver = guard(async () => {
  history = history.filter((x) => !(x.date === today() && x.status === 'skipped'));
  await saveKv('history', history);
  await choose();
  render();
});

// One automatic picture a day, for your own clothes. Others are made when you tap.
async function autoPicture() {
  const o = outfit();
  if (!settings.key || !o.length || o.some((i) => i.sample) || (await store.get('kv', 'autoDate')) === today()) return;
  await saveKv('autoDate', today());
  if (!(await store.get('looks', outfitKey(o)))) makePicture();
}
async function makePicture() {
  const o = outfit(), key = outfitKey(o);
  if (busyKey) return;
  busyKey = key; pictureError = ''; render();
  try {
    const look = await pictureOutfit(settings.key, o);
    await store.put('looks', key, look);
    const month = today().slice(0, 7), spend = (await store.get('kv', 'spend')) || {};
    spend[month] = (spend[month] || 0) + look.cost;
    await saveKv('spend', spend);
  } catch (e) {
    console.error(e);
    if (outfitKey(outfit()) === key) pictureError = e.message;
  }
  busyKey = null;
  render();
}

// Without an OpenAI key: hand the outfit to the ChatGPT app, then bring its picture back.
// Everything goes in one image with the instructions written on it, so nothing depends on pasting.
let sheet = { key: null, file: null };
function prepareSheet(o) {
  const key = outfitKey(o);
  if (sheet.key !== key) sheet = { key, file: drawSheet(o) };
  return sheet.file;
}
async function drawSheet(o) {
  const W = 1600, cell = W / 2, photoH = 960, bar = 72, pad = 40, line = 58;
  const pics = await Promise.all(o.map(async (i) => open(await (await fetch(i.img)).blob(), i.name)));
  const c = document.createElement('canvas'), ctx = c.getContext('2d');
  const font = '600 44px "Avenir Next", system-ui, sans-serif';
  const words = ('Create one realistic full-length photo of an adult model wearing all of these clothes together as one outfit. ' +
    'Use only the item named above each photo and ignore everything else in it. Unfold folded items. Match colour, print, fabric, neckline and length. ' +
    (o.some((i) => i.type === 'shoes') ? '' : 'Add plain simple shoes. ') + 'Plain light grey background, head to shoes visible.').split(' ');
  ctx.font = font;
  const lines = [''];
  for (const w of words) {
    const next = (lines.at(-1) + ' ' + w).trim();
    if (ctx.measureText(next).width > W - 2 * pad) lines.push(w); else lines[lines.length - 1] = next;
  }
  const top = lines.length * line + 2 * pad;
  c.width = W;
  c.height = top + Math.ceil(o.length / 2) * (photoH + bar);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#000';
  ctx.font = font;
  ctx.textBaseline = 'middle';
  lines.forEach((t, n) => ctx.fillText(t, pad, pad + line * (n + 0.5)));
  o.forEach((i, n) => {
    const x = (n % 2) * cell, y = top + Math.floor(n / 2) * (photoH + bar), p = pics[n];
    ctx.fillText(`${n + 1}. ${i.name}`, x + 16, y + bar / 2, cell - 32);
    const k = Math.min((cell - 16) / p.width, (photoH - 16) / p.height);
    ctx.drawImage(p, x + (cell - p.width * k) / 2, y + bar, p.width * k, p.height * k);
  });
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
  return new File([blob], 'outfit.jpg', { type: 'image/jpeg' });
}
const copyInstructions = () => navigator.clipboard.writeText('Create an image: ' + outfitPrompt(outfit())).then(() => true, () => false);
const sendToChatGPT = guard(async () => {
  copyInstructions();
  const files = [await prepareSheet(outfit())];
  if (!navigator.canShare?.({ files })) throw new Error("This browser can't share photos. Open the app on your phone.");
  try { await navigator.share({ files }); } catch (e) { if (e.name !== 'AbortError') throw new Error("Couldn't open the share menu. Tap the button again."); }
});
const pictureInput = () => h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: (e) => e.target.files[0] && addPicture(e.target.files[0]) });
const addPicture = guard(async (file) => {
  const key = outfitKey(outfit());
  await store.put('looks', key, { img: toJpeg(await open(file, file.name), 1536), cost: 0 });
  render();
});

async function todayView() {
  const o = outfit();
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const head = [h('h1', {}, date), weather.label
    ? h('p', { class: 'soft' }, weather.label)
    : h('button', { class: 'link', onclick: askLocation }, 'Use my location for the weather')];
  const mood = segment(DRESSY, settings.dressiness - 1, guard(async (i) => {
    settings.dressiness = i + 1;
    await saveKv('settings', settings);
    if (!plan.worn) await choose();
    render();
  }));
  if (!o.length) {
    const skipped = history.some((x) => x.date === today() && x.status === 'skipped');
    return [...head, h('div', { style: 'margin:16px 0' }, mood), h('h2', {}, skipped ? "That's every outfit for today" : 'No outfit yet'),
      h('p', { class: 'soft', style: 'margin-bottom:16px' }, skipped ? 'Go through them again, or add more clothes.' : 'Add at least a top and a bottom, or a dress.'),
      h('div', { class: 'row' }, skipped && h('button', { class: 'main', onclick: startOver }, 'Start over'), h('button', { onclick: () => go('closet') }, 'Open closet'))];
  }
  const key = outfitKey(o), look = await store.get('looks', key);
  const over = busyKey === key ? h('span', { class: 'busy', role: 'status' }, 'Creating your picture, about a minute')
    : look ? null
    : o.some((i) => i.sample) ? h('button', { onclick: () => go('closet') }, 'Add your own clothes')
    : settings.key ? h('button', { onclick: makePicture, disabled: !!busyKey }, 'Create picture')
    : null;
  const own = !settings.key && !o.some((i) => i.sample), input = own && pictureInput();
  if (own && !look) prepareSheet(o).catch((e) => { console.error(e); sheet = { key: null, file: null }; });
  const names = o.map((i) => i.name).join(', ');
  const pieces = h('div', { class: 'pieces' }, o.map(itemButton));
  // Always on screen, so load straight away instead of flashing blank.
  pieces.querySelectorAll('img').forEach((i) => { i.loading = 'eager'; i.decoding = 'sync'; });
  const choices = h('div', { class: 'row' },
    h('button', { onclick: tryAnother, disabled: plan.worn }, 'Try another'),
    h('button', { class: 'main', 'aria-pressed': String(plan.worn), onclick: toggleWorn }, plan.worn ? 'Worn today ✓' : 'Wear this'));
  return [...head,
    h('div', { class: look ? 'look' : 'look drawn' }, h('button', { class: 'pic', 'aria-label': 'Zoom in on the outfit', onclick: () => zoom(look?.img || figureImage(o), names) }, h('img', { src: look?.img || figureImage(o), alt: 'Outfit: ' + names }))),
    !look && pieces,
    over && h('div', { class: 'under' }, over),
    pictureError && h('p', { class: 'error', role: 'alert' }, pictureError),
    choices,
    input,
    look && pieces,
    h('div', { style: 'margin:12px 0' }, mood),
    own && !look && h('div', { class: 'row' }, h('button', { onclick: sendToChatGPT }, 'Send to ChatGPT'), h('button', { onclick: () => input.click() }, 'Add its picture')),
    own && !look && h('p', { class: 'soft', style: 'margin:8px 0 0' }, 'Send the picture as it is: the instructions are written on it. Save what ChatGPT makes, then add it here.'),
    own && !look && h('button', { class: 'link', onclick: async () => toast((await copyInstructions()) ? 'Copied. Paste them into ChatGPT.' : "Couldn't copy the instructions.") }, 'Copy instructions as text'),
    own && look && h('button', { class: 'link', onclick: () => input.click() }, 'Change picture')];
}

// ---------- closet ----------
const itemButton = (i) => h('div', { class: 'item' },
  h('button', { class: 'pic', 'aria-label': `Zoom in on ${i.name}`, onclick: () => zoom(i.img, i.name, i) }, h('img', { src: i.img, alt: '', loading: 'lazy', decoding: 'async' })),
  h('span', {}, i.name),
  h('button', { class: 'link', 'aria-label': `Edit ${i.name}`, onclick: () => editItem(i) }, 'Edit'));

const zoomBox = h('dialog', { id: 'zoom' });
document.body.append(zoomBox);
// Shows a picture full screen. Tapping it goes closer to that spot, and tapping again goes back.
function zoom(src, name, item) {
  const frame = h('button', { class: 'frame', 'aria-label': 'Zoom closer or back out', onclick: (e) => {
    const img = frame.firstChild, r = img.getBoundingClientRect();
    const x = e.detail ? (e.clientX - r.left) / r.width : 0.5, y = e.detail ? (e.clientY - r.top) / r.height : 0.5;
    if (!frame.classList.toggle('close')) return;
    frame.scrollTo(x * img.offsetWidth - frame.clientWidth / 2, y * img.offsetHeight - frame.clientHeight / 2);
  } }, h('img', { src, alt: name }));
  zoomBox.replaceChildren(frame, h('p', {}, name), h('div', { class: 'row' },
    item && h('button', { onclick: () => { zoomBox.close(); editItem(item); } }, 'Edit'),
    h('button', { class: 'main', onclick: () => zoomBox.close() }, 'Close')));
  zoomBox.showModal();
}

async function open(blob, name) {
  try { return await createImageBitmap(blob); } catch { throw new Error(`Couldn't open ${name}. Try a JPEG or PNG.`); }
}
// Draws part of a picture (all of it by default) as a JPEG no larger than max.
function toJpeg(bmp, max, [x, y, w, h_] = [0, 0, bmp.width, bmp.height]) {
  const k = Math.min(1, max / Math.max(w, h_));
  const c = h('canvas', { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h_ * k)) });
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, x, y, w, h_, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}
function cropArea(bmp, box) {
  const at = (v) => Math.max(0, Math.min(1000, v)) / 1000, pad = 15;
  const x = at(box.left - pad) * bmp.width, y = at(box.top - pad) * bmp.height;
  const w = at(box.right + pad) * bmp.width - x, h_ = at(box.bottom + pad) * bmp.height - y;
  return w > 20 && h_ > 20 ? [x, y, w, h_] : undefined;
}

async function removeSamples() {
  const gone = items.filter((i) => i.sample).map((i) => i.id);
  if (!gone.length) return;
  for (const id of gone) await store.del('items', id);
  items = items.filter((i) => !i.sample);
  history = history.filter((x) => !x.ids.some((id) => gone.includes(id)));
  await saveKv('history', history);
}

let working = '', labelError = '';
async function addPhotos(files) {
  let failed = '';
  for (const [n, file] of files.entries()) {
    working = `Adding ${n + 1} of ${files.length}`;
    render();
    try {
      const img = toJpeg(await open(file, file.name), 1600);
      const item = { id: crypto.randomUUID(), img, check: true, type: 'top', name: 'New item', color: '#888888', neutral: true, pattern: false, warmth: 2, dressiness: 1 };
      await store.put('items', item.id, item);
      await removeSamples();
      items.push(item);
    } catch (e) { console.error(e); failed = e.message; }
  }
  working = '';
  if (failed) toast(failed);
  await labelWaiting();
}

// Labels every waiting photo, three at a time. A photo of several items becomes several items.
async function labelWaiting() {
  const waiting = items.filter((i) => i.check);
  labelError = '';
  if (settings.key && waiting.length && !working) {
    let done = 0, next = 0, stop = false;
    const say = () => { working = `Labelling ${Math.min(done + 1, waiting.length)} of ${waiting.length}`; render(); };
    say();
    const worker = async () => {
      while (next < waiting.length && !stop) {
        const item = waiting[next++];
        try {
          const found = (await labelPhoto(settings.key, item.img)).slice(0, 20);
          if (!found.length) throw new Error("Couldn't find clothes in one of the photos. Tap it to label it yourself.");
          const bmp = await open(await (await fetch(item.img)).blob(), 'that photo');
          const made = found.map(({ box, ...labels }, n) => ({
            ...labels, check: false,
            id: n ? crypto.randomUUID() : item.id,
            img: toJpeg(bmp, 1024, found.length > 1 ? cropArea(bmp, box) : undefined),
          }));
          // Skip if it was labelled by hand or removed while we waited.
          if (items.find((i) => i.id === item.id)?.check) {
            for (const m of made) await store.put('items', m.id, m);
            items = items.filter((i) => i.id !== item.id).concat(made);
          }
        } catch (e) {
          console.error(e);
          labelError = e.message;
          if (/OpenAI/.test(e.message)) stop = true;
        }
        done++;
        if (done < waiting.length && !stop) say();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    working = '';
  }
  await refreshDay();
}

// Labels written elsewhere and pasted in. One line per item, matched to photos already on this device:
// first 8 characters of the id | type | name | colour | n(eutral) p(attern) | warmth | dressiness | optional crop in %
// or: id | x   to remove a repeated photo.
const CODES = { t: 'top', b: 'bottom', d: 'dress', o: 'outerwear', s: 'shoes', a: 'accessory' };
async function applyLabels(text) {
  const byId = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^([0-9a-f]{8})\|(?:(x)|([tbdosa])\|([^|]+)\|([0-9a-f]{6})\|(n?p?)\|([123])\|([123])(?:\|(\d+),(\d+),(\d+),(\d+))?)$/);
    if (m) (byId[m[1]] ||= []).push(m);
  }
  let count = 0;
  for (const item of items.filter((i) => i.check && byId[i.id.slice(0, 8)])) {
    const lines = byId[item.id.slice(0, 8)];
    let made = [];
    if (!lines[0][2]) {
      const bmp = lines[0][9] ? await open(await (await fetch(item.img)).blob(), 'a photo') : null;
      made = lines.map((m, n) => ({
        id: n ? crypto.randomUUID() : item.id, check: false,
        type: CODES[m[3]], name: m[4], color: '#' + m[5], neutral: m[6].includes('n'), pattern: m[6].includes('p'), warmth: +m[7], dressiness: +m[8],
        img: bmp && m[9] ? toJpeg(bmp, 1024, [m[9] * bmp.width / 100, m[10] * bmp.height / 100, (m[11] - m[9]) * bmp.width / 100, (m[12] - m[10]) * bmp.height / 100]) : item.img,
      }));
    }
    for (const m of made) await store.put('items', m.id, m);
    if (!made.length) await store.del('items', item.id);
    items = items.filter((i) => i.id !== item.id).concat(made);
    count += made.length;
  }
  return count;
}
// Styled outfits, one per line: look | dressiness | item name + item name
async function applyLooks(text) {
  const byName = new Map(items.filter((i) => !i.check).map((i) => [i.name.toLowerCase(), i.id]));
  const found = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^look\|([123])\|(.+)$/);
    const ids = m?.[2].split('+').map((n) => byName.get(n.trim().toLowerCase()));
    if (ids?.every(Boolean)) found.push({ ids, dressiness: +m[1] });
  }
  if (!found.length) return 0;
  looks = found;
  await saveKv('styled', looks);
  settings.dressiness = 2;
  await saveKv('settings', settings);
  if (!(plan?.worn && plan.date === today())) plan = null;
  return found.length;
}
function pasteLabels() {
  const d = $('dialog'), box = h('textarea', { rows: '8', 'aria-label': 'Text from Claude', placeholder: 'Paste the text here' });
  const apply = h('button', { class: 'main', onclick: guard(async () => {
    apply.disabled = true;
    try {
      const n = await applyLabels(box.value);
      const outfits = await applyLooks(box.value);
      if (!n && !outfits) throw new Error('Nothing matched your closet. Copy the whole text and paste it again.');
      d.close();
      await refreshDay();
      toast([n && `Labelled ${n} items.`, outfits && `Added ${outfits} outfits.`].filter(Boolean).join(' '));
    } catch (e) { d.close(); throw e; } finally { apply.disabled = false; }
  }) }, 'Apply');
  d.replaceChildren(h('h2', { style: 'margin-top:0' }, 'Paste from Claude'), box,
    h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { onclick: () => d.close() }, 'Cancel'), apply));
  d.showModal();
}

function closetView() {
  const picker = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: (e) => { const f = [...e.target.files]; if (f.length) guard(addPhotos)(f); } });
  const check = items.filter((i) => i.check);
  return [
    h('div', { class: 'row head' }, h('h1', {}, 'Closet'), h('button', { class: 'main', disabled: !!working, onclick: () => picker.click() }, working || 'Add photos')), picker,
    items.some((i) => i.sample) && h('p', { class: 'soft' }, 'These are sample clothes. They disappear when you add your first photo.'),
    !items.length && h('p', { class: 'soft' }, 'Add photos of your clothes, one item each or a whole drawer.'),
    check.length > 0 && [h('h2', {}, 'Needs labels'),
      labelError && h('p', { class: 'error', role: 'alert' }, labelError),
      h('p', { class: 'soft' }, settings.key ? 'AI can fill these in, including photos with several items.' : 'Save a copy of your closet and send it to Claude to label. Or tap an item to label it yourself.'),
      h('div', { class: 'row', style: 'margin:8px 0 12px' }, h('button', { disabled: !!working, onclick: settings.key ? guard(labelWaiting) : backup }, settings.key ? working || 'Label with AI' : 'Save a copy'), h('button', { onclick: pasteLabels }, 'Paste from Claude')), h('div', { class: 'grid' }, check.map(itemButton))],
    TYPES.map((t) => {
      const list = items.filter((i) => i.type === t && !i.check);
      return list.length > 0 && [h('h2', {}, PLURAL[t]), h('div', { class: 'grid' }, list.map(itemButton))];
    }).flat(),
  ].flat();
}

function editItem(item) {
  const d = $('dialog'), draft = { ...item };
  const levels = (names, field) => {
    const box = h('div', { style: 'margin-top:6px' });
    const draw = () => box.replaceChildren(segment(names, draft[field] - 1, (i) => { draft[field] = i + 1; draw(); }));
    draw();
    return box;
  };
  const check = (label, field) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: draft[field], onchange: (e) => { draft[field] = e.target.checked; } }), label);
  const save = guard(async () => {
    draft.name = draft.name.trim() || 'Unnamed item';
    draft.check = false;
    await store.put('items', draft.id, draft);
    items = items.filter((i) => i.id !== draft.id).concat(draft);
    d.close();
    if (!plan.worn && draft.type !== item.type) plan = null;
    await refreshDay();
  });
  const remove = guard(async () => {
    if (!confirm(`Remove ${item.name} from your closet?`)) return;
    await store.del('items', item.id);
    items = items.filter((i) => i.id !== item.id);
    d.close();
    await refreshDay();
  });
  d.replaceChildren(
    h('img', { class: 'photo', src: item.img, alt: item.name }),
    h('label', { class: 'field' }, 'Name', h('input', { value: draft.name, oninput: (e) => { draft.name = e.target.value; } })),
    h('label', { class: 'field' }, 'Type', h('select', { onchange: (e) => { draft.type = e.target.value; } }, TYPES.map((t) => { const o = h('option', { value: t }, SINGULAR[t]); o.selected = t === draft.type; return o; }))),
    h('div', { class: 'field' }, h('strong', { class: 'soft' }, 'Warmth'), levels(WARMTH, 'warmth')),
    h('div', { class: 'field', style: 'margin-top:12px' }, h('strong', { class: 'soft' }, 'Dressiness'), levels(DRESSY, 'dressiness')),
    h('label', { class: 'field' }, 'Main colour', h('input', { type: 'color', value: draft.color, oninput: (e) => { draft.color = e.target.value; } })),
    check('Goes with any colour', 'neutral'), check('Has a print or pattern', 'pattern'),
    h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { onclick: () => d.close() }, 'Cancel'), h('button', { class: 'main', onclick: save }, 'Save')),
    h('button', { class: 'link bad', onclick: remove }, 'Remove from closet'));
  d.showModal();
}

// ---------- settings ----------
async function settingsView() {
  const spend = (await store.get('kv', 'spend'))?.[today().slice(0, 7)] || 0;
  const keyBox = h('input', { type: 'password', autocomplete: 'off', placeholder: settings.key ? 'Saved' : 'Starts with sk-' });
  const saveKey = guard(async () => {
    const v = keyBox.value.trim();
    if (!v) return toast('Paste your key first.');
    settings.key = v;
    await saveKv('settings', settings);
    render(); toast('Key saved on this device.');
    await labelWaiting();
  });
  const dropKey = guard(async () => { delete settings.key; await saveKv('settings', settings); render(); toast('Key removed.'); });
  const file = h('input', { type: 'file', accept: '.txt,.json,text/plain,application/json', hidden: true, onchange: (e) => e.target.files[0] && restore(e.target.files[0]) });
  const temps = ['Local', ...Object.keys(TEMPS)];
  return [h('h1', {}, 'Settings'),
    h('h2', {}, 'OpenAI key (optional)'),
    h('p', { class: 'soft' }, 'The app works without one. With a paid key, it labels photos and creates pictures by itself. The key stays on this device and is only sent to OpenAI.'),
    h('label', { class: 'field' }, 'Key', keyBox),
    h('div', { class: 'row' }, h('button', { class: 'main', onclick: saveKey }, 'Save key'), settings.key && h('button', { onclick: dropKey }, 'Remove key')),
    settings.key && h('p', { class: 'soft', style: 'margin-top:10px' }, `Pictures this month: about $${spend.toFixed(2)} US. The first outfit each day gets a picture automatically.`),
    h('h2', {}, 'Weather'),
    segment(temps, settings.temp ? temps.indexOf(settings.temp) : settings.place ? 0 : -1, guard(async (i) => {
      if (i === 0) return askLocation();
      settings.temp = temps[i];
      await saveKv('settings', settings);
      await refreshDay();
    })),
    h('h2', {}, 'Outfits'),
    h('p', { class: 'soft', style: 'margin-bottom:10px' }, looks.length ? `${looks.length} styled outfits, picked by weather and what you wore recently.` : 'Paste outfits styled by Claude to use them for your daily picks.'),
    h('button', { onclick: pasteLabels }, 'Paste from Claude'),
    h('h2', {}, 'Backup'),
    h('p', { class: 'soft', style: 'margin-bottom:10px' }, 'Your closet lives only on this device. Save a copy to keep it safe or move it. Your key is left out.'),
    h('div', { class: 'row' }, h('button', { onclick: backup }, 'Save a copy'), h('button', { onclick: () => file.click() }, 'Load a copy')), file];
}
const backup = guard(async () => {
  // Plain text, because some phones refuse to share other kinds of data file.
  const file = new File([JSON.stringify({ app: 'outfits', items: items.filter((i) => !i.sample), history, looks })], `outfits-${today()}.txt`, { type: 'text/plain' });
  if (navigator.maxTouchPoints && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = h('a', { href: URL.createObjectURL(file), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
});
const restore = guard(async (file) => {
  let data;
  try { data = JSON.parse(await file.text()); } catch { /* handled below */ }
  const good = data?.app === 'outfits' && Array.isArray(data.history) && Array.isArray(data.items) &&
    data.items.every((i) => i.id && TYPES.includes(i.type) && /^data:image\//.test(i.img) && /^#[0-9a-f]{6}$/i.test(i.color));
  if (!good) throw new Error("That file isn't an Outfits copy.");
  if (!confirm(`Replace this closet with ${data.items.length} items from the copy?`)) return;
  for (const i of items) await store.del('items', i.id);
  for (const i of data.items) await store.put('items', i.id, i);
  items = data.items; history = data.history; plan = null;
  looks = Array.isArray(data.looks) ? data.looks : [];
  await saveKv('history', history);
  await saveKv('styled', looks);
  await refreshDay();
  toast('Closet loaded.');
});

// ---------- shell ----------
let drawing = 0;
async function render() {
  const turn = ++drawing;
  const content = await { today: todayView, closet: closetView, settings: settingsView }[view]();
  if (turn !== drawing) return;
  $('main').replaceChildren(...content.filter(Boolean));
  $('nav').replaceChildren(...['today', 'closet', 'settings'].map((v) =>
    h('button', { 'aria-current': v === view && 'page', onclick: () => go(v) }, v[0].toUpperCase() + v.slice(1))));
}
function go(v) { view = v; render(); scrollTo(0, 0); }

async function start() {
  [items, history, settings, plan, looks] = await Promise.all([store.all('items'), store.get('kv', 'history'), store.get('kv', 'settings'), store.get('kv', 'plan'), store.get('kv', 'styled')]);
  history ||= [];
  looks ||= [];
  if (!settings) {
    settings = { dressiness: 1 };
    items = sampleCloset();
    for (const i of items) await store.put('items', i.id, i);
    await saveKv('settings', settings);
  }
  navigator.storage?.persist?.();
  await refreshDay();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && plan?.date !== today()) guard(refreshDay)(); });
  navigator.serviceWorker?.register('sw.js');
}
start().catch((e) => { console.error(e); $('main').textContent = "The app couldn't open its storage. Turn off private browsing and reload."; });
