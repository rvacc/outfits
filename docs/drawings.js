// Simple drawings: sample clothes, and the stand-in figure shown until a real picture exists.

const SHAPES = {
  top: ['M84 62Q100 72 116 62L132 68L146 120L132 124L125 98V146H75V98L68 124L54 120L68 68Z'],
  trousers: ['M76 140H124L128 200L122 274H104L100 180L96 274H78L72 200Z'],
  skirt: ['M77 140H123L138 218H62Z'],
  shorts: ['M76 140H124L129 192H103L100 172L97 192H71Z'],
  dress: ['M84 62Q100 74 116 62L130 68L134 96L122 98V135L142 226H58L78 135V98L66 96L70 68Z'],
  outerwear: ['M84 60L64 66L46 150L63 154L72 108L70 200H92L94 90Z', 'M116 60L136 66L154 150L137 154L128 108L130 200H108L106 90Z'],
  shoes: ['M80 272H96V288H68Q68 281 80 279Z', 'M120 272H104V288H132Q132 281 120 279Z'],
};
const BOX = { top: '44 52 112 104', bottom: '46 132 108 150', dress: '48 54 104 180', outerwear: '40 52 120 156', shoes: '60 256 80 46' };

const shapeOf = (item) =>
  item.type !== 'bottom' ? item.type : /skirt/i.test(item.name) ? 'skirt' : /shorts/i.test(item.name) ? 'shorts' : 'trousers';

const safeColour = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#888888');

function piece(item) {
  const c = safeColour(item.color), id = 's' + c.slice(1);
  const paths = SHAPES[shapeOf(item)];
  const draw = (fill) => paths.map((d) => `<path d="${d}" fill="${fill}" stroke="#000" stroke-opacity=".22" stroke-linejoin="round"/>`).join('');
  if (!item.pattern) return draw(c);
  return `<defs><pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="${c}"/><rect width="8" height="3" fill="#fff" fill-opacity=".75"/></pattern></defs>${draw(`url(#${id})`)}`;
}

export function garmentImage(item) {
  const [, , w, h] = BOX[item.type].split(' ').map(Number);
  return 'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 4}" height="${h * 4}" viewBox="${BOX[item.type]}">${piece(item)}</svg>`);
}

export function figureImage(outfit) {
  const order = ['shoes', 'bottom', 'top', 'dress', 'outerwear'];
  const clothes = order.flatMap((t) => outfit.filter((i) => i.type === t)).map(piece).join('');
  return 'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200" viewBox="0 0 200 300">
    <g fill="none" stroke="#b9b3bd" stroke-linecap="round" stroke-linejoin="round">
    <path stroke-width="11" d="M74 72L62 118L57 158M126 72L138 118L143 158"/><path stroke-width="15" d="M88 150L87 272M112 150L113 272"/><path stroke-width="11" d="M100 48V66"/></g>
    <g fill="#b9b3bd"><ellipse cx="100" cy="32" rx="14" ry="18"/><path d="M74 66H126L120 130L126 158H74L80 130Z"/></g>${clothes}</svg>`);
}

const s = (id, type, name, color, warmth, dressiness, neutral = true, pattern = false) => {
  const item = { id: 'sample-' + id, sample: true, type, name, color, warmth, dressiness, neutral, pattern };
  return { ...item, img: garmentImage(item) };
};

export const sampleCloset = () => [
  s(1, 'top', 'White T-shirt', '#f7f7f5', 1, 1),
  s(2, 'top', 'Striped long-sleeve', '#2c3e63', 2, 1, true, true),
  s(3, 'top', 'Silk blouse', '#d9a7b4', 1, 3, false),
  s(4, 'top', 'Green wool sweater', '#2f6b4f', 3, 2, false),
  s(5, 'top', 'Grey cashmere sweater', '#9a9da3', 3, 2),
  s(6, 'bottom', 'Blue jeans', '#4a6a94', 2, 1),
  s(7, 'bottom', 'Black trousers', '#25262b', 2, 3),
  s(8, 'bottom', 'Camel wool skirt', '#b98d5a', 3, 2),
  s(9, 'bottom', 'Linen shorts', '#d8cdb8', 1, 1),
  s(10, 'dress', 'Red summer dress', '#b8323a', 1, 2, false),
  s(11, 'dress', 'Navy knit dress', '#26324f', 3, 3),
  s(12, 'outerwear', 'Camel coat', '#b8915f', 3, 3),
  s(13, 'outerwear', 'Rain jacket', '#4f5d4c', 2, 1),
  s(14, 'shoes', 'White sneakers', '#f2f2f0', 1, 1),
  s(15, 'shoes', 'Black ankle boots', '#1f1f22', 3, 2),
  s(16, 'shoes', 'Tan heels', '#b58863', 1, 3),
];
