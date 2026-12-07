import { GLASS, STONE, METAL, TRIM, SHADE, FROSTED } from './facade-materials.js';
import { addWindow, addWindowTrim } from './facade-windows.js';
import { addEntry } from './facade-entries.js';
import { addBalcony } from './facade-balconies.js';

// Store wall spans in the map's local east/north frame, in metres. Only the
// spans near the street camera are expanded into architectural components.
const CELL = 96;
// Bits 0–3 identify the surface, 4–5 select the distance band, and 6–7
// encode reductions from full quality for both colour and picking. Bits 8–9
// select the building's glazing (clear, frosted or solar-control).
const SHELL = 0;
const FRAMES = 1 << 4;
const DETAILS = 2 << 4;
const REBUILD_STEP = 5;
const WALL = 7;
const STRIDE = 12;
const BOX_BUDGETS = [4800, 12000, 26000, 48000];
const distanceScale = quality => (quality + 1) * .25;
const cellKey = (x, y) => y * 65536 + x;

export class FacadeIndex {
    cells = new Map();
    revision = 0;

    add(a, b, height, id, seed) {
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const length = Math.hypot(dx, dy);
        // Keep short corners for the continuous pavement outline, even when
        // the segment is too narrow to hold an architectural component.
        if (length < .001) return;
        // Split very long walls so a nearby end is never missed by a midpoint query.
        const pieces = Math.ceil(length / CELL);
        for (let j = 0; j < pieces; j++) {
            const x = a[0] + dx * (j + .5) / pieces;
            const y = a[1] + dy * (j + .5) / pieces;
            const key = cellKey(Math.floor(x / CELL), Math.floor(y / CELL));
            let cell = this.cells.get(key);
            if (!cell) {
                cell = { spans: new Float32Array(32 * WALL), used: 0 };
                this.cells.set(key, cell);
            }
            if (cell.used === cell.spans.length) {
                const larger = new Float32Array(cell.used * 2);
                larger.set(cell.spans);
                cell.spans = larger;
            }
            cell.spans.set([x, y, dx / pieces, dy / pieces, height, id, seed & 0xffffff], cell.used);
            cell.used += WALL;
            this.revision++;
        }
    }

    // Query all sides, including back-facing edges. Each span is indexed by
    // its midpoint, so expand the cell search by half the longest segment.
    groundEdges(left, bottom, right, top) {
        const edges = [];
        const from = v => Math.floor(v / CELL - .5);
        const to = v => Math.floor(v / CELL + .5);
        for (let i = from(left); i <= to(right); i++) {
            for (let j = from(bottom); j <= to(top); j++) {
                const cell = this.cells.get(cellKey(i, j));
                if (!cell) continue;
                const s = cell.spans;
                for (let k = 0; k < cell.used; k += WALL) {
                    const x = s[k], y = s[k + 1], dx = s[k + 2] * .5, dy = s[k + 3] * .5;
                    if (x + Math.abs(dx) < left || x - Math.abs(dx) > right ||
                        y + Math.abs(dy) < bottom || y - Math.abs(dy) > top) continue;
                    edges.push(x - dx, y - dy, x + dx, y + dy);
                }
            }
        }
        return edges;
    }

    visible(eye, view, projection, quality = 3) {
        const walls = [];
        const [ex, ey, ez] = eye;
        const cx = Math.floor(ex / CELL), cy = Math.floor(ey / CELL);
        // Include wall ends, overhangs and motion between rebuilds.
        const range = 420 * distanceScale(quality) + CELL / 2 + REBUILD_STEP + 7;
        const steps = Math.ceil(range / CELL) + 1;
        for (let i = cx - steps; i <= cx + steps; i++) {
            for (let j = cy - steps; j <= cy + steps; j++) {
                const cell = this.cells.get(cellKey(i, j));
                if (!cell) continue;
                const s = cell.spans;
                for (let k = 0; k < cell.used; k += WALL) {
                    const x = s[k] - ex, y = s[k + 1] - ey, z = s[k + 4] * .5 - ez;
                    const dx = s[k + 2], dy = s[k + 3];
                    const d2 = x * x + y * y;
                    if (d2 > range * range || x * dy - y * dx > 0 || dx * dx + dy * dy < Math.fround(1.55) ** 2) continue;
                    // Project the wall bounds, with a guard band for movement between rebuilds.
                    const depth = -(x * view[2] + y * view[6] + z * view[10]);
                    const extent = .5 * Math.hypot(dx, dy) + 10 + Math.max(0, depth) * .04;
                    if (depth < -extent - Math.abs(z)) continue;
                    const side = Math.abs(x * view[0] + y * view[4]);
                    if (side > extent + (depth + extent) / projection[0]) continue;
                    const vertical = Math.abs(x * view[1] + y * view[5] + z * view[9]);
                    if (vertical > extent + s[k + 4] * .5 + (depth + extent) / projection[5]) continue;
                    walls.push({ s, k, d2 });
                }
            }
        }
        return walls.sort((a, b) => a.d2 - b.d2);
    }
}

// Each instance is an oriented box. All depths are measured outward from
// the wall, so a pane sits behind its frame and the sill projects past both.
// Different proportions for sash windows, curtain walls, French windows,
// steel loft grids and horizontal ribbon windows, respectively.
const profiles = [
    { bay: 3.15, floor: 3.32, width: .62, sill: .87 },
    { bay: 2.45, floor: 3.85, width: .90, sill: .33 },
    { bay: 3.30, floor: 3.20, width: .55, sill: .51 },
    { bay: 4.25, floor: 4.10, width: .78, sill: .74 },
    { bay: 4.70, floor: 3.12, width: .90, sill: 1.04 }
];

// A Float32 stores all 24 bits exactly. Reserve six disjoint bits for each
// family so the same building has a coherent style on every street.
export function facadeVariants(seed) {
    return { window: seed & 63, entry: (seed >>> 6) & 63, balcony: (seed >>> 12) & 63, trim: (seed >>> 18) & 63 };
}

// Stable across camera positions, draw order and tile reloads.
function paneHash(seed, row, col) {
    let h = seed ^ Math.imul(row + 1, 0x9e3779b1) ^ Math.imul(col + 1, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h ^= h >>> 15;
    return h >>> 0;
}

const smooth = t => t * t * (3 - 2 * t);
const blend = (a, b, t) => a + (b - a) * t;

// Sample a smooth neighbourhood field once per wall in local metres.
// Independent lattice values keep adjacent streets related across tile edges.
function litWindowRate(x, y) {
    const gx = x / 300, gy = y / 300;
    const ix = Math.floor(gx), iy = Math.floor(gy);
    const u = smooth(gx - ix), v = smooth(gy - iy);
    const south = blend(paneHash(0xc2b2ae35, ix, iy), paneHash(0xc2b2ae35, ix + 1, iy), u);
    const north = blend(paneHash(0xc2b2ae35, ix, iy + 1), paneHash(0xc2b2ae35, ix + 1, iy + 1), u);
    return .30 + .45 * smooth(blend(south, north, v) / 0x100000000);
}

// The last instance float holds an exact 24-bit integer. Bit 23 marks a
// window, even for layout zero. Bits 0–2 still encode the facade style on
// every component. The shader chooses detail without changing room identity.
const ROOM_FLAG = 1 << 23;
function roomStyle(style, seed, hash, shop, col, sill) {
    // Alternate seating and display bays along a storefront. A material
    // palette ties the rooms together even where the furniture differs.
    const office = style === 1 || style === 3;
    const furniture = shop ? 6 + (((seed >>> 11) + col) & 1)
        : office ? 4 + ((hash >>> 8) & 1) : (hash >>> 8) & 3;
    const backdrop = (hash >>> 20) & 7;
    const palette = (seed >>> 13) & 3;
    const depth = (hash >>> 23) & 3;
    const mirror = (hash >>> 25) & 1;
    const curtains = shop ? 0 : (hash >>> 26) & 3;
    const sillCm = Math.min(127, Math.round(sill * 100));
    return ROOM_FLAG | style | (furniture << 3) | (backdrop << 6) | (sillCm << 9) |
        (palette << 16) | (depth << 18) | (mirror << 20) | (curtains << 21);
}

export function buildFacades(walls, data, quality = 3) {
    const scale = distanceScale(quality);
    const qualityBits = (3 - quality) << 6;
    const capacity = Math.min(data.length, BOX_BUDGETS[quality] * STRIDE);
    let layerLimit = quality === 0 ? FRAMES : DETAILS;
    let offset = 0;
    for (let i = 0; i < walls.length && offset < capacity;) {
        const { s, k, d2 } = walls[i];
        const x = s[k], y = s[k + 1], dx = s[k + 2], dy = s[k + 3];
        const length = Math.hypot(dx, dy), tx = dx / length, ty = dy / length;
        const h = s[k + 4], id = s[k + 5], seed = s[k + 6];
        const style = seed % profiles.length;
        const profile = profiles[style];
        const variants = facadeVariants(seed);
        const glassBits = (paneHash(seed, 0, 0) % 3) << 8;
        const windowRate = litWindowRate(x, y);
        const shopLamps = ((seed >>> 3) ^ (seed >>> 15)) & 2;
        const wallSeed = seed ^ Math.imul(Math.round(x * 10), 31) ^ Math.round(y * 10);
        const storeys = Math.max(1, Math.round(h / profile.floor));
        const floor = h / storeys;
        // Centre the same module on every wall. The leftover length goes to
        // the corners instead of stretching the windows on each facade.
        const rhythm = Math.imul(seed, 0x9e3779b1) >>> 0;
        const clearSpan = length - .44; // leave room for both corner piers
        const pitch = Math.min(clearSpan, Math.max(2.4, profile.bay * (.86 + (rhythm >>> 27) * .012)));
        const upperBays = Math.floor(clearSpan / pitch);
        // The base can match the upper floors, form a run of shop windows,
        // or spread out around a central lobby or a side entrance.
        const baseStyle = (rhythm >>> 23) & 3;
        const wideBase = baseStyle >= 2 && length >= 4.4;
        const targetPitch = wideBase ? Math.min(6, Math.max(4.2, pitch * 1.52)) : pitch;
        // A lobby gets a central door and matched pairs of windows. Allow
        // modest compression to fit the first pair on a 10.6 m frontage.
        const groundBays = baseStyle === 2 && wideBase
            ? 1 + 2 * Math.floor((clearSpan - 1.8) / (2 * targetPitch))
            : Math.max(1, Math.floor(clearSpan / targetPitch));
        const groundPitch = Math.min(targetPitch, clearSpan / groundBays);
        let entryBay = Math.floor((groundBays - 1) / 2);
        if (baseStyle === 3) entryBay = rhythm & 1 ? 0 : groundBays - 1;
        else if (baseStyle === 0) entryBay = (seed >>> 10) % groundBays;
        // A chunk may be up to 96 m long. Retire it only once its near end,
        // including projecting frames and balconies, has cleared the fade.
        const margin = length * .5 + REBUILD_STEP + 2;
        const close = layerLimit === DETAILS && d2 < (140 * scale + margin) ** 2;
        const medium = layerLimit >= FRAMES && d2 < (290 * scale + margin) ** 2;
        const start = offset;
        let layer = SHELL;
        let overflow = false;
        function box(u, z, width, height, back, front, material, tone = 0, packedStyle = style) {
            if (offset + STRIDE > capacity) {
                overflow = true;
                return;
            }
            const mid = (back + front) / 2;
            data[offset++] = x + tx * u + ty * mid;
            data[offset++] = y + ty * u - tx * mid;
            data[offset++] = z;
            data[offset++] = (front - back) / 2;
            data[offset++] = tx;
            data[offset++] = ty;
            data[offset++] = width / 2;
            data[offset++] = height / 2;
            data[offset++] = id;
            const finish = material === GLASS || material === FROSTED ? glassBits : 0;
            data[offset++] = material | layer | qualityBits | finish;
            data[offset++] = tone;
            data[offset++] = packedStyle;
        }

        box(0, h - .1, length + .12, .28, -.08, .29, STONE);
        box(0, h - .34, length, .18, 0, .15, METAL);
        box(0, .19, length, .38, 0, .16, TRIM);
        if (close) {
            layer = DETAILS;
            box(0, h + .105, length + .2, .13, -.17, .36, TRIM);
        }

        for (let row = 0; row < storeys && !overflow; row++) {
            const base = row * floor;
            const bays = row === 0 ? groundBays : upperBays;
            const spacing = row === 0 ? groundPitch : pitch;
            const step = spacing - (style === 1 && bays > 1 ? .2 : 0);
            if (row && (medium || style === 1)) {
                layer = style === 1 ? SHELL : FRAMES;
                box(0, base, length, style === 1 ? .29 : .16, 0, .21, STONE);
                layer = DETAILS;
                if (close) box(0, base - .15, length, .12, .005, .07, SHADE);
            }
            for (let col = 0; col < bays; col++) {
                const u = (col - (bays - 1) / 2) * spacing;
                const entrance = row === 0 && length >= 4.4 && col === entryBay;
                const shop = row === 0 && !entrance && length > 6 && (baseStyle === 1 || baseStyle === 3);
                const balcony = row > 0 && (style === 0 || style === 2 || style === 4) &&
                    step > 2.2 && (col + (seed >> 6)) % (style === 2 ? 2 : 3) === 0;
                const width = entrance
                    ? Math.min(step - .42, wideBase ? 2.74 : 1.65 + ((rhythm >>> 19) & 7) * .09)
                    : Math.min(step - .34, step * (shop ? .83 : profile.width));
                const bottom = base + (entrance ? .17 : balcony ? .24 : shop ? .45 : profile.sill);
                const top = base + floor - (row === storeys - 1 ? .58 : .42);
                const z = (bottom + top) / 2, height = top - bottom;
                // Draw occupancy and shade from independent halves of a second
                // hash, so a room's furniture never dictates its lighting.
                const lights = paneHash(wallSeed ^ 0x165667b1, row, col);
                const lit = (lights & 0xffff) < (entrance ? .18 : windowRate) * 65536;
                const shade = ((lights >>> 16) + .5) / 65536;
                const tone = lit ? -.12 - .88 * shade : shade;
                const pane = entrance ? style
                    : roomStyle(style, seed, paneHash(wallSeed, row, col), shop, col, bottom - base);
                // A dark reveal, a reflective pane and a separate projecting surround.
                layer = SHELL;
                box(u, z, width, height, 0, .09, GLASS, tone, pane);
                if (!medium) continue;
                layer = FRAMES;
                const surround = style === 3 ? METAL : style === 2 ? STONE : TRIM;
                box(u, bottom, width + .22, .14, 0, style === 1 ? .16 : .32, STONE);
                box(u, top, width + .16, .13, 0, style === 4 ? .51 : .2, surround);
                for (const side of [-1, 1]) {
                    box(u + side * width / 2, z, style === 3 ? .08 : .115, height, 0, .205, surround);
                }
                if (entrance) {
                    addEntry(box, u, top, width, variants.entry);
                    continue;
                }
                if (!close) continue;
                layer = DETAILS;
                addWindow(box, u, bottom, top, width, variants.window);
                const lamp = shop && shopLamps && (col + seed) % 3 === 0;
                addWindowTrim(box, u, bottom, top, width, step, variants.trim, balcony, lamp);
                if (balcony) {
                    addBalcony(box, u, base + .12, Math.min(step - .06, width + .54), variants.balcony);
                }
            }
        }
        if (medium) {
            layer = FRAMES;
            for (const side of [-1, 1]) box(side * (length / 2 - .11), h / 2, .2, h - .28, 0, .23, STONE);
            if (style === 1) {
                // Split curtain-wall piers at the first slab when shop bays
                // differ, to keep them out of the middle of the doorway.
                const split = groundBays !== upperBays || groundPitch !== pitch;
                const startZ = split ? floor : .14;
                for (let col = 1; startZ < h - .14 && col < upperBays; col++) {
                    box((col - upperBays / 2) * pitch, (h - .14 + startZ) / 2, .2, h - .14 - startZ, 0, .23, STONE);
                }
                if (split) {
                    for (let col = 1; col < groundBays; col++) {
                        box((col - groundBays / 2) * groundPitch, (floor + .14) / 2, .2, floor - .14, 0, .23, STONE);
                    }
                }
            }
        }
        // Retry the first oversized wall with fewer components. Even a wide
        // tower can keep its windows when its balconies would fill the buffer.
        if (overflow) {
            offset = start;
            if (!medium) break;
            layerLimit = close ? FRAMES : SHELL;
            continue;
        }
        i++;
    }
    return offset / STRIDE;
}

export function createFacadeRenderer(device, layout, format, module, index, colorLayout = layout) {
    const vertex = {
        module, entryPoint: 'facadeVertex',
        buffers: [{
            arrayStride: STRIDE * 4, stepMode: 'instance',
            attributes: [0, 1, 2].map(shaderLocation => ({
                shaderLocation, offset: shaderLocation * 16, format: 'float32x4'
            }))
        }]
    };
    const pipeline = (entryPoint, target, pipelineLayout, picking = false) => device.createRenderPipeline({
        layout: pipelineLayout, vertex,
        fragment: { module, entryPoint, targets: [{ format: target }] },
        primitive: { cullMode: 'back' },
        depthStencil: {
            format: 'depth24plus', depthWriteEnabled: !picking,
            depthCompare: picking ? 'less-equal' : 'less'
        }
    });
    const model = pipeline('facadeColor', format, colorLayout);
    const picking = pipeline('facadeId', 'r32uint', layout, true);
    let data, buffer, last, count = 0;
    return {
        update(eye, view, projection, quality = 3) {
            if (eye[2] > 120 * distanceScale(quality) + REBUILD_STEP + 1) {
                count = 0;
                last = null;
                return;
            }
            if (last && last.quality === quality && last.revision === index.revision &&
                Math.hypot(eye[0] - last.x, eye[1] - last.y, eye[2] - last.z) < REBUILD_STEP &&
                Math.hypot(view[2] - last.vx, view[6] - last.vy, view[10] - last.vz) < .02 &&
                Math.abs(projection[0] / last.scaleX - 1) < .02 &&
                Math.abs(projection[5] / last.scaleY - 1) < .02) return;
            last = {
                x: eye[0], y: eye[1], z: eye[2],
                vx: view[2], vy: view[6], vz: view[10],
                scaleX: projection[0], scaleY: projection[5], revision: index.revision, quality
            };
            const capacity = BOX_BUDGETS[quality] * STRIDE;
            if (!data || data.length !== capacity) {
                buffer?.destroy();
                data = new Float32Array(capacity);
                buffer = device.createBuffer({
                    label: 'Nearby facade instances', size: data.byteLength,
                    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
                });
            }
            count = buildFacades(index.visible(eye, view, projection, quality), data, quality);
            if (count) device.queue.writeBuffer(buffer, 0, data, 0, count * STRIDE);
        },
        draw(pass, pick = false) {
            if (!count) return;
            pass.setPipeline(pick ? picking : model);
            pass.setVertexBuffer(0, buffer);
            pass.draw(36, count);
        }
    };
}
