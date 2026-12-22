import { describe, expect, it } from 'vitest';
import { PHONE } from '../../src/core/limits.ts';
import { PngWriter } from '../../src/core/png.ts';
import { applyOrientation, jpegOrientation } from '../../src/input/exif.ts';
import { inputSize, intake } from '../../src/input/intake.ts';

async function png(width: number, height: number): Promise<Uint8Array> {
  const w = new PngWriter(width, height);
  await w.addRows(new Uint8Array(width * height * 4), height);
  return new Uint8Array(await (await w.finish()).arrayBuffer());
}

/** The marker segments of a JPEG, enough for the header checks: SOI, EXIF, SOF0, SOS, EOI. */
function jpeg(width: number, height: number, orientation = 1, complete = true): Uint8Array {
  const exif = [
    0xff,
    0xe1,
    0x00,
    0x22, // APP1, length 34
    0x45,
    0x78,
    0x69,
    0x66,
    0x00,
    0x00, // "Exif\0\0"
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08, // big-endian TIFF header, IFD at 8
    0x00,
    0x01, // one entry
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    orientation,
    0x00,
    0x00, // orientation
    0x00,
    0x00,
    0x00,
    0x00, // no next IFD
  ];
  const sof = [
    0xff,
    0xc0,
    0x00,
    0x0b,
    8,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    1,
    1,
    0x11,
    0,
  ];
  const sos = [0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 63, 0];
  return new Uint8Array([
    0xff,
    0xd8,
    ...exif,
    ...sof,
    ...sos,
    0x12,
    0x34,
    0x56,
    ...(complete ? [0xff, 0xd9] : []),
  ]);
}

/** A GIF with `frames` 1x1 frames. */
function gif(frames: number): Uint8Array {
  const head = [...'GIF89a'].map((c) => c.charCodeAt(0));
  const frame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 0x01, 0];
  return new Uint8Array([...head, 1, 0, 1, 0, 0, 0, 0, ...Array(frames).fill(frame).flat(), 0x3b]);
}

const text = (s: string) => new TextEncoder().encode(s);

describe('intake', () => {
  it('takes a PNG and a JPEG', async () => {
    const p = intake(await png(30, 20), 'a.png');
    expect(p).toMatchObject({
      ok: true,
      format: 'png',
      size: { width: 30, height: 20 },
      notes: [],
    });
    const j = intake(jpeg(640, 480), 'b.jpg');
    expect(j).toMatchObject({ ok: true, format: 'jpeg', size: { width: 640, height: 480 } });
  });

  it('refuses empty files, non-pictures, vectors and PDFs', () => {
    expect(intake(new Uint8Array(0), 'x.png')).toEqual({ ok: false, problem: { code: 'empty' } });
    expect(intake(text('hello there, not a picture'), 'x.png')).toMatchObject({
      problem: { code: 'not-image' },
    });
    expect(intake(text('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'x.svg')).toMatchObject({
      problem: { code: 'unsupported', format: 'svg' },
    });
    expect(intake(text('%PDF-1.7 ...'), 'x.pdf')).toMatchObject({
      problem: { code: 'unsupported', format: 'pdf' },
    });
  });

  it('refuses files cut short', async () => {
    const whole = await png(30, 20);
    expect(intake(whole.subarray(0, 20), 'a.png')).toMatchObject({
      problem: { code: 'bad-header' },
    });
    expect(intake(whole.subarray(0, whole.length - 12), 'a.png')).toMatchObject({
      problem: { code: 'truncated' },
    });
    expect(intake(jpeg(64, 64, 1, false), 'a.jpg')).toMatchObject({
      problem: { code: 'truncated' },
    });
  });

  it('refuses huge pictures from the header alone', async () => {
    const p = await png(1, 1);
    const view = new DataView(p.buffer);
    view.setUint32(16, 40_000);
    view.setUint32(20, 40_000);
    expect(intake(p, 'huge.png')).toMatchObject({
      ok: false,
      problem: { code: 'too-large', width: 40_000, height: 40_000 },
    });
    expect(intake(jpeg(0, 10), 'z.jpg')).toMatchObject({ problem: { code: 'no-pixels' } });
  });

  it('notes an extension that does not match the content', async () => {
    const r = intake(await png(4, 4), 'photo.jpg');
    expect(r).toMatchObject({
      ok: true,
      format: 'png',
      notes: [{ code: 'extension', extension: 'jpg', format: 'png' }],
    });
    // Unknown extensions say nothing.
    expect(intake(await png(4, 4), 'photo.download')).toMatchObject({ notes: [] });
  });

  it('notes an animated picture', () => {
    expect(intake(gif(2), 'a.gif')).toMatchObject({ ok: true, notes: [{ code: 'animated' }] });
    expect(intake(gif(1), 'a.gif')).toMatchObject({ ok: true, notes: [] });
  });

  it('takes the EXIF orientation out of a JPEG, to be applied after decoding', () => {
    const bytes = jpeg(64, 48, 6);
    expect(jpegOrientation(bytes)).toBe(6);
    const r = intake(bytes, 'a.jpg');
    expect(r).toMatchObject({ ok: true, orientation: 6 });
    if (r.ok) expect(jpegOrientation(r.bytes)).toBe(1);
  });
});

describe('applyOrientation', () => {
  it('turns a picture a quarter clockwise for orientation 6', () => {
    // 2 x 1: red, blue  ->  1 x 2: red above blue
    const img = {
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]),
    };
    const out = applyOrientation(img, 6);
    expect([out.width, out.height]).toEqual([1, 2]);
    expect([...out.data]).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
    const back = applyOrientation(img, 8);
    expect([...back.data]).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
  });
});

describe('inputSize', () => {
  it('keeps small pictures and scales large ones into the limits', () => {
    expect(inputSize(768, 512, PHONE)).toEqual({ width: 768, height: 512 });
    const s = inputSize(6000, 4000, PHONE);
    expect(s.width * s.height).toBeLessThanOrEqual(PHONE.inputPixels);
    expect(s.width / s.height).toBeCloseTo(1.5, 2);
    const t = inputSize(20_000, 100, PHONE);
    expect(t.width).toBeLessThanOrEqual(PHONE.inputSide);
    expect(t.height).toBeGreaterThanOrEqual(1);
  });
});
