// The two things OpenAI does: label a clothing photo, and picture the outfit on a person.
const IMAGE_MODEL = 'gpt-image-2.6-sunburst';
const LABEL_MODEL = 'gpt-6-luna';
// US dollars per million tokens, from OpenAI's pricing page, December 2026.
const PRICE = { text: 5, imageIn: 8, imageOut: 30 };

async function call(path, key, body) {
  const json = !(body instanceof FormData);
  let res;
  try {
    res = await fetch('https://api.openai.com/v1/' + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, ...(json && { 'Content-Type': 'application/json' }) },
      body: json ? JSON.stringify(body) : body,
    });
  } catch {
    throw new Error("Couldn't reach OpenAI. Check your connection and try again.");
  }
  if (res.ok) return res.json();
  if (res.status === 401) throw new Error("OpenAI didn't accept your key. Check it in Settings.");
  const detail = (await res.json().catch(() => null))?.error?.message;
  throw new Error(detail ? 'OpenAI said: ' + detail : `OpenAI returned an error (${res.status}). Try again.`);
}

const ITEM = {
  type: 'object',
  additionalProperties: false,
  required: ['type', 'name', 'color', 'neutral', 'pattern', 'warmth', 'dressiness', 'box'],
  properties: {
    type: { type: 'string', enum: ['top', 'bottom', 'dress', 'outerwear', 'shoes', 'accessory'] },
    name: { type: 'string' },
    color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
    neutral: { type: 'boolean' },
    pattern: { type: 'boolean' },
    warmth: { type: 'integer', enum: [1, 2, 3] },
    dressiness: { type: 'integer', enum: [1, 2, 3] },
    box: {
      type: 'object',
      additionalProperties: false,
      required: ['left', 'top', 'right', 'bottom'],
      properties: Object.fromEntries(['left', 'top', 'right', 'bottom'].map((k) => [k, { type: 'integer' }])),
    },
  },
};
const LABELS = { type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: ITEM } } };

// Returns one entry per clothing item, so a photo of a drawer or rail gives several.
export async function labelPhoto(key, img) {
  const res = await call('responses', key, {
    model: LABEL_MODEL,
    input: [{ role: 'user', content: [
      { type: 'input_text', text: 'List the clothing in this photo for a wardrobe app. If it shows one item, or a person wearing an outfit to show off one item, return just that item. If it shows several separate items, such as a drawer, shelf, pile or rail, return each one you can clearly tell apart, up to 20. A pair of shoes or earrings is one item. Belts, bags, scarves, hats and jewelry are accessories. Leave out anything else. box: the edges of the item in the photo, from 0 to 1000 across (left, right) and down (top, bottom). name: 2 to 4 plain words, such as "Navy wool sweater"; include "skirt" or "shorts" when it is one. color: the main colour as hex. neutral: true if the colour goes with almost anything (black, white, grey, navy, denim, beige, camel, brown). pattern: true if it has a visible print, stripe or check. warmth: 1 light, 2 medium, 3 warm. dressiness: 1 casual, 2 smart, 3 dressy. Jumpsuits count as dress.' },
      { type: 'input_image', image_url: img, detail: 'auto' },
    ] }],
    text: { format: { type: 'json_schema', name: 'clothing', strict: true, schema: LABELS } },
  });
  const text = res.output?.flatMap((o) => o.content || []).find((c) => c.type === 'output_text')?.text;
  if (!text) throw new Error('OpenAI sent no labels for this photo.');
  return JSON.parse(text).items;
}

export const outfitPrompt = (outfit) =>
  'A realistic full-length photo of a generic adult model wearing exactly the clothes in these photos, together as one outfit. ' +
  outfit.map((i, n) => `Photo ${n + 1}: ${i.name} (${i.type}).`).join(' ') +
  " Match each item's colour, print, fabric, neckline and length. Some items may be folded or have other clothes beside them: show the named item unfolded and worn, and ignore the rest. Use only the clothing from the photos, not any people or backgrounds in them. " +
  (outfit.some((i) => i.type === 'shoes') ? '' : 'Add plain simple shoes. ') +
  'Do not add anything else to the outfit. Plain light grey background, standing, facing the camera, head to shoes visible.';

const blob = async (url) => (await fetch(url)).blob();

export async function pictureOutfit(key, outfit) {
  const form = new FormData();
  form.append('model', IMAGE_MODEL);
  form.append('size', '1024x1536');
  form.append('quality', 'medium');
  form.append('output_format', 'jpeg');
  form.append('prompt', outfitPrompt(outfit));
  for (const [n, i] of outfit.entries()) form.append('image[]', await blob(i.img), `${n + 1}.jpg`);
  const res = await call('images/edits', key, form);
  const b64 = res.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI sent no picture. Try again.');
  const u = res.usage, inn = u?.input_tokens_details;
  const cost = u ? ((inn?.text_tokens || 0) * PRICE.text + (inn?.image_tokens || 0) * PRICE.imageIn + (u.output_tokens || 0) * PRICE.imageOut) / 1e6 : 0;
  return { img: 'data:image/jpeg;base64,' + b64, cost };
}
