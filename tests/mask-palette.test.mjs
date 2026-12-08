import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32 } from 'node:zlib';
import { indexedMask, maskPalette } from '../components/app/vision/mask-palette.ts';

const prefix = 'data:image/png;base64,';
// Five grayscale pixels with IDs 0, 1, 2, 254 and 255.
const gray =
  'iVBORw0KGgoAAAANSUhEUgAAAAUAAAABCAAAAAAzlTsvAAAADklEQVR4nGNgYGT69x8AAwsCAWGaxhwAAAAASUVORK5CYII=';

for (const model of ['segments', 'highlight']) {
  test(`${model} preserves compressed IDs and emits matching native and canvas colors`, async () => {
    const result = indexedMask(prefix + gray, model);
    const png = Buffer.from(await result.arrayBuffer());
    const chunks = new Map();
    for (let offset = 8; offset < png.length; ) {
      const size = png.readUInt32BE(offset);
      const end = offset + 8 + size;
      assert.equal(crc32(png.subarray(offset + 4, end)), png.readUInt32BE(end));
      chunks.set(png.toString('ascii', offset + 4, offset + 8), png.subarray(offset + 8, end));
      offset = end + 4;
    }
    assert.deepEqual([...chunks.keys()], ['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);
    assert.equal(chunks.get('IHDR')[9], 3);
    const original = Buffer.from(gray, 'base64');
    assert.deepEqual(chunks.get('IDAT'), original.subarray(41, 41 + original.readUInt32BE(33)));
    const fallback = new Uint8Array(maskPalette(model).pixels.buffer);
    for (let id = 0; id < 256; id++) {
      const expected = [
        model === 'highlight' ? 255 : (56 + id * 67) % 256,
        (120 + id * 41) % 256,
        model === 'highlight' ? 60 : 230,
        id ? 105 : 0,
      ];
      assert.deepEqual(
        [...chunks.get('PLTE').subarray(id * 3, id * 3 + 3), chunks.get('tRNS')[id]],
        expected
      );
      assert.deepEqual([...fallback.subarray(id * 4, id * 4 + 4)], expected);
    }
  });
}

test('RGB and PNGs with metadata retain the regular canvas decoding path', () => {
  const rgb =
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAABCAIAAACZnPOkAAAAGElEQVR4nGNgYGBgZGRkYmL69+/f////ARU9BgH/PYSXAAAAAElFTkSuQmCC';
  const metadata =
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAABCAAAAAAzlTsvAAAAC3RFWHRvcmlnaW4AdGVzdCS5FCkAAAAOSURBVHicY2BgZPr3HwADCwIBYZrGHAAAAABJRU5ErkJggg==';
  for (const png of [rgb, metadata]) assert.equal(indexedMask(prefix + png, 'segments'), null);
});
