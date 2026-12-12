#!/usr/bin/env node
// Draws stripes.png, the fog stripe tile, from the 2017 HTML minimap's fog style:
//
//   .map-sector.fog:before {
//     background: repeating-linear-gradient( 25deg, rgba(198, 78, 59, 0.2) 0, transparent 1px,
//       transparent calc(0.5em - 1px), rgba(198, 78, 59, 0.2) 0.5em, rgba(198, 78, 59, 0.2) 1.5em );
//   }
//   (frontend/hud/widgets/minimap/minimap-style.css, Dec 2017 and Mar 2018 builds; the HUD's base
//   font-size is 16px, frontend/hud/hud-style.css)
//
// So, along the gradient line (25deg: pointing up and 25deg to the right), every 24px (1.5em):
// a 1px line fading out, a gap, a 1px fade in at 7-8px, then a solid 16px band, all
// rgb(198,78,59) at 20% opacity.
//
// The tile is TILE_W x TILE_H HUD units, chosen so the pattern repeats exactly across both edges
// (TILE_W * sin25 and TILE_H * cos25 are each one period), so it tiles seamlessly at the original
// angle. The PNG has PIXELS_PER_UNIT pixels per unit (sharp at 1440p and above) and is sampled
// 8x8 per pixel. Colour is straight (not premultiplied) and the same in every pixel, so bilinear
// filtering doesn't darken edges.
//
//   node patches/minimap-fog-indicator/make-stripes.js          # write stripes.png
//   node patches/minimap-fog-indicator/make-stripes.js --check  # fail if stripes.png would change
'use strict';
const fs = require('fs');
const path = require('path');
const png = require(path.join(__dirname, '..', '..', 'scripts/lib/png'));

const EM = 16; // px, the HUD's base font size
const PERIOD = 1.5 * EM; // 24
const ANGLE = 25 * Math.PI / 180;
const COLOR = [198, 78, 59];
const OPACITY = 0.2;
const TILE_W = PERIOD / Math.sin(ANGLE); // 56.79 units: one period across the width
const TILE_H = PERIOD / Math.cos(ANGLE); // 26.48 units: one period across the height
const PIXELS_PER_UNIT = 2;
const SAMPLES = 8;
const OUT = path.join(__dirname, 'stripes.png');

// The gradient's colour stops as opacity (0..1) at distance t (px) into a period.
function stop(t) {
    if (t < 1) return 1 - t; // colour at 0, transparent at 1px
    if (t < 0.5 * EM - 1) return 0;
    if (t < 0.5 * EM) return t - (0.5 * EM - 1); // transparent at 0.5em - 1px, colour at 0.5em
    return 1; // colour to 1.5em
}

function draw() {
    const width = Math.round(TILE_W * PIXELS_PER_UNIT), height = Math.round(TILE_H * PIXELS_PER_UNIT);
    const data = Buffer.alloc(width * height * 4);
    for (let py = 0; py < height; py++) {
        for (let px = 0; px < width; px++) {
            let a = 0;
            for (let sy = 0; sy < SAMPLES; sy++) {
                for (let sx = 0; sx < SAMPLES; sx++) {
                    // Position in HUD units within the tile (UV scaled to the tile size).
                    const x = (px + (sx + 0.5) / SAMPLES) / width * TILE_W;
                    const y = (py + (sy + 0.5) / SAMPLES) / height * TILE_H;
                    // CSS angles: 0deg points up, positive turns clockwise; y grows downwards.
                    const t = x * Math.sin(ANGLE) - y * Math.cos(ANGLE);
                    a += stop(((t % PERIOD) + PERIOD) % PERIOD);
                }
            }
            const i = (py * width + px) * 4;
            data[i] = COLOR[0]; data[i + 1] = COLOR[1]; data[i + 2] = COLOR[2];
            data[i + 3] = Math.round(255 * OPACITY * a / (SAMPLES * SAMPLES));
        }
    }
    return png.encode({ width, height, data });
}

function main() {
    const out = draw();
    if (process.argv.includes('--check')) {
        if (!fs.existsSync(OUT) || !fs.readFileSync(OUT).equals(out)) { console.error('stale: stripes.png'); process.exit(1); }
        console.log('stripes.png up to date');
        return;
    }
    fs.writeFileSync(OUT, out);
    const img = png.decode(out);
    console.log(`wrote stripes.png (${img.width}x${img.height}, tile ${TILE_W.toFixed(3)}x${TILE_H.toFixed(3)} units)`);
}

if (require.main === module) main();
module.exports = { TILE_W, TILE_H };
