// R232 B1: the eight logo and icon files made by scripts/generate-app-icons.mjs (decoded with sharp), for both environments.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

const at = (file) => new URL(`../../apps/pwa/${file}`, import.meta.url);
const SETS = {
  dev: { icons: 'pwa/icons', logo: 'src/assets/loan-manager-logo-dev-orange.png' },
  prod: { icons: 'pwa/icons-prod', logo: 'src/assets/loan-manager-logo-prod-pink.png' },
};
const files = (env) => ({ 'icon-192': [`${SETS[env].icons}/icon-192.png`, 192], 'icon-512': [`${SETS[env].icons}/icon-512.png`, 512], 'apple-touch-icon': [`${SETS[env].icons}/apple-touch-icon.png`, 180], logo: [SETS[env].logo, 192] });
// The R231 files (the old logo): none may come back.
const R231 = new Set([
  '639acf3bc9afaebeb6106656755b960e7911c86873ecea758f02fb9c337000d9', '4609ac4072907cd24dd4922319e1e93c422f6203275cd52df7b3bd7952988f43',
  '1cb152273ba0cd3d8641d11daef6a87ef7cef565111b8748ed27243cc2646b92', 'f20d1aafd6c6c5f92ce36fee6eaf3704b53656a6761621b5956ace4599af0079',
  '088e9a8fa742fd67585a3ccec58ed90bf2cd920df838210384483b0ea628fdd5', '6438a8d44f54d5b1606dd948f723faaae8727e6944c06d625928aa02ac072b22',
  '6d6dc9f765759f83a8e1961cf5d054944ef75ead69b9da4c59d9213ee8210250', '6158622d3810766a9a386be59890ae48ad13c80aabfbe60178e8e6b212df8013',
]);
const decode = async (file) => {
  const bytes = await readFile(at(file));
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { bytes, data, w: info.width, h: info.height, alpha: (x, y) => data[(y * info.width + x) * 4 + 3] };
};
/** Hue in degrees of the mean colour of the solid, coloured pixels (white lettering left out). */
const meanHue = ({ data }) => {
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    const max = Math.max(data[i], data[i + 1], data[i + 2]), min = Math.min(data[i], data[i + 1], data[i + 2]);
    if (data[i + 3] === 255 && max - min > 60) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n++; }
  }
  [r, g, b] = [r / n, g / n, b / n];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (hue * 60 + 360) % 360;
};

for (const env of ['dev', 'prod']) {
  test(`R232 ${env}: sizes; icons and logo transparent at the corners and across the outer 1 % border; apple-touch-icon opaque`, async () => {
    for (const [name, [file, size]] of Object.entries(files(env))) {
      const image = await decode(file);
      assert.deepEqual([image.w, image.h], [size, size], `${file} size`);
      if (name === 'apple-touch-icon') {
        for (let i = 3; i < image.data.length; i += 4) assert.equal(image.data[i], 255, `${file}: every pixel opaque`);
        continue;
      }
      const border = Math.max(1, Math.ceil(size * 0.01));
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
        if (x < border || y < border || x >= size - border || y >= size - border) assert.equal(image.alpha(x, y), 0, `${file}: alpha at ${x},${y}`);
      // The body fills the middle, solid (UX-R232-LOGO-02: the glass body's alpha 240 to 254 is made 255).
      assert.equal(image.alpha(size >> 1, size >> 1), 255, `${file}: solid centre`);
      // No alpha from 240 to 254 anywhere: solid is 255, only the soft edge is below 240.
      for (let i = 3; i < image.data.length; i += 4) assert.ok(image.data[i] < 240 || image.data[i] === 255, `${file}: alpha ${image.data[i]} at pixel ${(i - 3) / 4}`);
    }
  });
}

test('R232: the in-app logos stay under 100 KB', async () => {
  for (const env of ['dev', 'prod']) assert.ok((await readFile(at(SETS[env].logo))).length < 100 * 1024, SETS[env].logo);
});

test('R232: DEV and PROD differ, DEV is orange and PROD raspberry, and no file is the R231 logo', async () => {
  for (const name of ['icon-192', 'icon-512', 'apple-touch-icon', 'logo']) {
    const dev = await decode(files('dev')[name][0]), prod = await decode(files('prod')[name][0]);
    assert.notDeepEqual(dev.bytes, prod.bytes, `${name}: DEV and PROD differ`);
    const devHue = meanHue(dev), prodHue = meanHue(prod);
    assert.ok(devHue >= 15 && devHue <= 40, `${name}: DEV hue ${devHue.toFixed(1)} is orange`);
    assert.ok(prodHue >= 320 && prodHue <= 350, `${name}: PROD hue ${prodHue.toFixed(1)} is raspberry`);
    for (const image of [dev, prod]) assert.ok(!R231.has(createHash('sha256').update(image.bytes).digest('hex')), `${name}: not an R231 file`);
  }
});
