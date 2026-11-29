#!/usr/bin/env node
// Regenerates the Legacy Episodes tile art for the two event episodes (379x239, the size of the
// stock views/gamemodes/images/legacy/*.png):
//
//   data/images/gamemodes/legacy/xmas-event.png
//     A crop of the Christmas 2017 loading screen UI/LoadingScreens/Textures/LoadingScreenV2_Assets/
//     FS_ChristmasEvent (1920x1080 DXT1), from 2.pak of the Dec 21 2017 build (depot 310381,
//     ManifestID 5464824359767145256; see docs/historical-paks.md for downloading/decrypting).
//   data/images/gamemodes/legacy/charon-event.png
//     No Charon artwork exists in any build we have, so: the stock legacy/solo-conquest.png,
//     darkened and tinted towards the Charon logo's green, with that logo
//     (UIResources/frontend/images/skins/usr_charon.png from 1.pak of the Oct 26 2017 build,
//     ManifestID 1264392734226822943) on top at 2x.
//   data/images/gamemodes/legacy/fog-event.png
//     The space fog episode uses only stock content and no event art exists for it: the stock
//     legacy/solo-conquest.png under a drifting blue-grey haze.
//
//   node patches/solo-event-episodes/make-tiles.js [--game <Steam Space folder>]
//
// Needs the historical key (vanilla/historical/.pak-key or FS_HISTORICAL_PAK_KEY) and the
// downloaded builds under vanilla/historical/. No image libraries: DXT and PNG are handled here.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.resolve(__dirname, '..', '..');
const { openPak, readEntry } = require(path.join(ROOT, 'scripts/lib/pak'));

const W = 379, H = 239;
const HIST = path.join(ROOT, 'vanilla/historical');
const OUT = path.join(ROOT, 'data/images/gamemodes/legacy');

function historicalKey() {
    const k = process.env.FS_HISTORICAL_PAK_KEY || fs.readFileSync(path.join(HIST, '.pak-key'), 'utf8');
    return Buffer.from(k.trim().replace(/^0x/i, ''), 'hex');
}

function fromPak(manifest, pakName, entry) {
    const pak = openPak(path.join(HIST, manifest, 'spacegame/Content/Paks', pakName), historicalKey(), { xor: true });
    const e = pak.entries.find((x) => x.name === entry);
    if (!e) throw new Error(`${entry} not in ${manifest}/${pakName}`);
    return readEntry(pak, e);
}

// ---- images: { w, h, px: Float32Array RGBA 0..1 } ---------------------------------------------
function image(w, h) { return { w, h, px: new Float32Array(w * h * 4) }; }

// Cooked UTexture2D (single-file 2017 cook): FTexturePlatformData after the last "PF_DXTn"
// FString: SizeX/SizeY/NumSlices precede it; FirstMip, NumMips, then mip 0 (bCooked, bulk data
// header, inline payload).
function decodeTexture(buf) {
    let at = -1, fmt;
    for (const f of ['PF_DXT1', 'PF_DXT5']) {
        for (let i = buf.indexOf(f); i >= 0; i = buf.indexOf(f, i + 1)) if (buf.readInt32LE(i - 4) === f.length + 1 && i > at) { at = i; fmt = f; }
    }
    if (at < 0) throw new Error('no DXT platform data');
    const w = buf.readInt32LE(at - 16), h = buf.readInt32LE(at - 12);
    let o = at + fmt.length + 1 + 12; // FirstMip, NumMips, bCooked
    const flags = buf.readUInt32LE(o), size = buf.readInt32LE(o + 8); o += 20;
    if (!(flags & 0x40)) throw new Error('mip 0 is not inline');
    const data = buf.subarray(o, o + size), img = image(w, h);
    const c565 = (c) => [((c >> 11) & 31) / 31, ((c >> 5) & 63) / 63, (c & 31) / 31];
    let p = 0;
    for (let by = 0; by < Math.ceil(h / 4); by++) for (let bx = 0; bx < Math.ceil(w / 4); bx++) {
        let alpha = null;
        if (fmt === 'PF_DXT5') {
            const a0 = data[p], a1 = data[p + 1], pal = [a0, a1];
            if (a0 > a1) for (let i = 1; i < 7; i++) pal.push(((7 - i) * a0 + i * a1) / 7); else { for (let i = 1; i < 5; i++) pal.push(((5 - i) * a0 + i * a1) / 5); pal.push(0, 255); }
            let bits = 0n; for (let i = 0; i < 6; i++) bits |= BigInt(data[p + 2 + i]) << BigInt(8 * i);
            alpha = []; for (let i = 0; i < 16; i++) alpha.push(pal[Number((bits >> BigInt(3 * i)) & 7n)] / 255);
            p += 8;
        }
        const c0 = data.readUInt16LE(p), c1 = data.readUInt16LE(p + 2), idx = data.readUInt32LE(p + 4); p += 8;
        const a = c565(c0), b = c565(c1), four = c0 > c1 || fmt === 'PF_DXT5';
        const pal = [a, b, four ? a.map((v, i) => (2 * v + b[i]) / 3) : a.map((v, i) => (v + b[i]) / 2), four ? a.map((v, i) => (v + 2 * b[i]) / 3) : [0, 0, 0]];
        for (let i = 0; i < 16; i++) {
            const x = bx * 4 + (i & 3), y = by * 4 + (i >> 2); if (x >= w || y >= h) continue;
            const k = (idx >>> (2 * i)) & 3, q = (y * w + x) * 4;
            img.px.set(pal[k], q); img.px[q + 3] = alpha ? alpha[i] : (!four && k === 3 ? 0 : 1);
        }
    }
    return img;
}

function decodePng(buf) {
    let o = 8, w, h, type; const idat = [];
    while (o < buf.length) {
        const len = buf.readUInt32BE(o), t = buf.toString('latin1', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + len);
        if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); if (d[8] !== 8 || d[12]) throw new Error('only 8-bit, non-interlaced PNG'); type = d[9]; }
        if (t === 'IDAT') idat.push(d);
        o += 12 + len;
    }
    const bpp = { 2: 3, 6: 4 }[type]; if (!bpp) throw new Error(`PNG colour type ${type}`);
    const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, cur = Buffer.alloc(stride), img = image(w, h);
    let prev = Buffer.alloc(stride);
    for (let y = 0; y < h; y++) {
        const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        for (let i = 0; i < stride; i++) {
            const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
            const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
            cur[i] = (line[i] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]) & 255;
        }
        for (let x = 0; x < w; x++) for (let k = 0; k < 4; k++) img.px[(y * w + x) * 4 + k] = k < bpp ? cur[x * bpp + k] / 255 : 1;
        prev = Buffer.from(cur);
    }
    return img;
}

function encodePng(img) { // RGB, like the stock tiles
    const { w, h, px } = img, raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) {
        raw[y * (w * 3 + 1) + 1 + x * 3 + k] = Math.max(0, Math.min(255, Math.round(px[(y * w + x) * 4 + k] * 255)));
    }
    const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = (b) => { let c = 0xFFFFFFFF; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
    const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// Box-filter resample of the rectangle (sx, sy, sw, sh) of `src` to w x h.
function resample(src, sx, sy, sw, sh, w, h) {
    const out = image(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const x0 = sx + x * sw / w, x1 = sx + (x + 1) * sw / w, y0 = sy + y * sh / h, y1 = sy + (y + 1) * sh / h;
        const acc = [0, 0, 0, 0]; let n = 0;
        for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
            const wgt = (Math.min(xx + 1, x1) - Math.max(xx, x0)) * (Math.min(yy + 1, y1) - Math.max(yy, y0));
            const q = (Math.min(yy, src.h - 1) * src.w + Math.min(xx, src.w - 1)) * 4;
            for (let k = 0; k < 4; k++) acc[k] += src.px[q + k] * wgt; n += wgt;
        }
        for (let k = 0; k < 4; k++) out.px[(y * w + x) * 4 + k] = acc[k] / n;
    }
    return out;
}

function upscale(src, f) { // bilinear
    const w = Math.round(src.w * f), h = Math.round(src.h * f), out = image(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const fx = Math.max(0, Math.min(src.w - 1, (x + 0.5) / f - 0.5)), fy = Math.max(0, Math.min(src.h - 1, (y + 0.5) / f - 0.5));
        const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(x0 + 1, src.w - 1), y1 = Math.min(y0 + 1, src.h - 1), tx = fx - x0, ty = fy - y0;
        for (let k = 0; k < 4; k++) {
            const g = (xx, yy) => src.px[(yy * src.w + xx) * 4 + k];
            out.px[(y * w + x) * 4 + k] = (g(x0, y0) * (1 - tx) + g(x1, y0) * tx) * (1 - ty) + (g(x0, y1) * (1 - tx) + g(x1, y1) * tx) * ty;
        }
    }
    return out;
}

function xmasTile() {
    const src = decodeTexture(fromPak('5464824359767145256', '2.pak', 'LoadingScreens/Textures/LoadingScreenV2_Assets/FS_ChristmasEvent.uasset'));
    // Full height, the tile's aspect, shifted right to keep the whole ship in frame
    const sh = src.h, sw = Math.round(sh * W / H), sx = Math.min(src.w - sw, 190);
    return resample(src, sx, 0, sw, sh, W, H);
}

function charonTile(gameDir) {
    const base = decodePng(fs.readFileSync(path.join(gameDir, 'spacegame/Content/UIResources/frontend/views/gamemodes/images/legacy/solo-conquest.png')));
    if (base.w !== W || base.h !== H) throw new Error('unexpected stock tile size');
    const tint = [0.55, 0.75, 0.35]; // towards the logo's yellow-green
    for (let i = 0; i < base.px.length; i += 4) {
        const l = 0.3 * base.px[i] + 0.59 * base.px[i + 1] + 0.11 * base.px[i + 2];
        for (let k = 0; k < 3; k++) base.px[i + k] = 0.45 * (0.25 * base.px[i + k] + 0.75 * l * tint[k] * 1.6);
    }
    const logo = upscale(decodePng(fromPak('1264392734226822943', '1.pak', 'frontend/images/skins/usr_charon.png')), 2);
    const ox = Math.round((W - logo.w) / 2), oy = Math.round((H - logo.h) / 2) - 10;
    for (let y = 0; y < logo.h; y++) for (let x = 0; x < logo.w; x++) {
        const s = (y * logo.w + x) * 4, d = ((oy + y) * W + ox + x) * 4, a = logo.px[s + 3];
        for (let k = 0; k < 3; k++) base.px[d + k] = base.px[d + k] * (1 - a) + logo.px[s + k] * a;
    }
    return base;
}

function fogTile(gameDir) {
    const base = decodePng(fs.readFileSync(path.join(gameDir, 'spacegame/Content/UIResources/frontend/views/gamemodes/images/legacy/solo-conquest.png')));
    const haze = [0.62, 0.68, 0.74];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        // Bands of fog drifting diagonally, thicker towards the bottom
        const band = 0.5 + 0.5 * Math.sin((x * 0.9 + y * 1.7) / 38) * Math.sin((x - y * 0.6) / 61);
        const a = Math.min(0.85, 0.35 + 0.35 * band + 0.2 * (y / H));
        const i = (y * W + x) * 4;
        for (let k = 0; k < 3; k++) base.px[i + k] = base.px[i + k] * (1 - a) + haze[k] * a * 0.8;
    }
    return base;
}

function main() {
    const gi = process.argv.indexOf('--game');
    const gameDir = gi > 0 ? process.argv[gi + 1] : process.env.FS_GAME_ROOT || 'C:/Program Files (x86)/Steam/steamapps/common/Space';
    fs.mkdirSync(OUT, { recursive: true });
    for (const [name, img] of [['xmas-event.png', xmasTile()], ['charon-event.png', charonTile(gameDir)], ['fog-event.png', fogTile(gameDir)]]) {
        fs.writeFileSync(path.join(OUT, name), encodePng(img));
        console.log('wrote', path.relative(ROOT, path.join(OUT, name)), `${img.w}x${img.h}`);
    }
}

main();
