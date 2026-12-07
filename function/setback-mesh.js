import earcut from "../node_modules/earcut/src/earcut.js";
import { alignStreetFrontages } from "./street-frontage.js";

const WIDTH = 2.8, CURB = .18, HEIGHT = .085, BEVEL = .025;
const CLOSE = 1.1;

// Rasterize the union of wall capsules, expanded by the closing radius.
// Each scanline cuts a rectangle and two circular caps in a single interval.
function stroke(mask, w, h, ax, ay, bx, by, r) {
    const dx = bx - ax, dy = by - ay;
    const length = Math.hypot(dx, dy);
    const offset = length ? r * dx / length : 0;
    const lo = Math.max(1, Math.ceil(Math.min(ay, by) - r));
    const hi = Math.min(h - 2, Math.floor(Math.max(ay, by) + r));
    for (let y = lo; y <= hi; y++) {
        let left = Infinity, right = -Infinity;
        const a = r * r - (y - ay) ** 2, b = r * r - (y - by) ** 2;
        if (a >= 0) {
            left = ax - Math.sqrt(a);
            right = ax + Math.sqrt(a);
        }
        if (b >= 0) {
            left = Math.min(left, bx - Math.sqrt(b));
            right = Math.max(right, bx + Math.sqrt(b));
        }
        if (dy) {
            for (let side = -1; side <= 1; side += 2) {
                const t = (y - ay - side * offset) / dy;
                if (t < 0 || t > 1) continue;
                const x = ax + dx * t - side * r * dy / length;
                left = Math.min(left, x);
                right = Math.max(right, x);
            }
        }
        const x0 = Math.max(1, Math.ceil(left)), x1 = Math.min(w - 2, Math.floor(right));
        if (x0 <= x1) mask.fill(1, y * w + x0, y * w + x1 + 1);
    }
}

// Subtract a disk only along the exterior frontier. This closes slots and
// recessed doors without widening all the sidewalks into the street.
function erode(mask, w, h, r) {
    const result = mask.slice();
    const spans = [];
    for (let y = -Math.floor(r); y <= r; y++) {
        const reach = Math.floor(Math.sqrt(r * r - y * y));
        spans.push([y * w, reach]);
    }
    for (let i = 1; i < w * h - 1; i++) {
        if (mask[i] || !(mask[i - 1] || mask[i + 1] || mask[i - w] || mask[i + w])) continue;
        const x = i % w;
        for (let j = 0; j < spans.length; j++) {
            const span = spans[j], pos = i + span[0], d = span[1];
            if (pos >= 0 && pos < mask.length) {
                result.fill(0, pos - Math.min(x, d), pos + Math.min(w - x, d + 1));
            }
        }
    }
    return result;
}

// The contour is sampled at constant grid spacing. Smooth in arc length,
// then remove redundant points while retaining the radii on curved corners.
function smoothRing(points, scale) {
    const n = points.length;
    const radius = Math.max(1, Math.round(.55 * scale));
    for (let pass = 0; pass < 3; pass++) {
        const next = [];
        for (let i = 0; i < n; i++) {
            let x = 0, y = 0;
            for (let j = -radius; j <= radius; j++) {
                const p = points[(i + n + j) % n];
                x += p[0];
                y += p[1];
            }
            next.push([x / (2 * radius + 1), y / (2 * radius + 1)]);
        }
        points = next;
    }
    const ring = [];
    function simplify(a, b) {
        const [x, y] = points[a], [x1, y1] = points[b % n];
        const dx = x1 - x, dy = y1 - y;
        let best = .045 * Math.hypot(dx, dy), split = -1;
        for (let i = a + 1; i < b; i++) {
            const d = Math.abs((points[i][0] - x) * dy - (points[i][1] - y) * dx);
            if (d > best) {
                best = d;
                split = i;
            }
        }
        if (split < 0) ring.push(x, y);
        else {
            simplify(a, split);
            simplify(split, b);
        }
    }
    simplify(0, n >> 1);
    simplify(n >> 1, n);
    return ring;
}

function trace(mask, w, h, ox, oy, scale) {
    // Directed pixel edges keep the slab on their left. At a diagonal
    // contact turn left first, keeping the two rings individually simple.
    const starts = [], sides = new Uint8Array(mask.length);
    function add(i, d) {
        if (!sides[i]) starts.push(i);
        sides[i] |= 1 << d;
    }
    for (let i = w; i < w * (h - 1); i++) {
        if (!mask[i]) continue;
        if (!mask[i - w]) add(i, 0);
        if (!mask[i + 1]) add(i + 1, 1);
        if (!mask[i + w]) add(i + w + 1, 2);
        if (!mask[i - 1]) add(i + w, 3);
    }
    const steps = [1, w, -1, -w], shells = [], holes = [];
    for (const start of starts) {
        while (sides[start]) {
            let i = start, direction = 0;
            const points = [];
            do {
                points.push([ox + (i % w - .5) / scale, oy + (Math.floor(i / w) - .5) / scale]);
                direction = (direction + 1) & 3;
                while (!(sides[i] & (1 << direction))) direction = (direction + 3) & 3;
                sides[i] ^= 1 << direction;
                i += steps[direction];
            } while (i !== start);
            if (points.length < 4 * scale) continue;
            const ring = smoothRing(points, scale);
            let area = 0;
            for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
                area += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
            }
            if (area > 1) {
                shells.push({ ring, area, holes: [] });
            }
            if (area < -1) holes.push(ring);
        }
    }
    // A courtyard can contain another building. Assign each hole to the
    // smallest enclosing shell, independent of input order or winding.
    shells.sort((a, b) => a.area - b.area);
    for (const hole of holes) {
        const [x, y] = hole;
        const shell = shells.find(({ ring }) => {
            let inside = false;
            for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
                const a = ring[i + 1], b = ring[j + 1];
                if ((a > y) !== (b > y) && x < ring[i] + (ring[j] - ring[i]) * (y - a) / (b - a)) inside = !inside;
            }
            return inside;
        });
        shell?.holes.push(hole);
    }
    return shells;
}

function curb(vertices, indices, ring) {
    const base = vertices.length / 7;
    const n = ring.length;
    for (let i = 0; i < n; i += 2) {
        const x = ring[i], y = ring[i + 1];
        const a = (i + n - 2) % n, b = (i + 2) % n;
        const la = Math.hypot(y - ring[a + 1], x - ring[a]);
        const lb = Math.hypot(ring[b + 1] - y, ring[b] - x);
        const vx = (y - ring[a + 1]) / la + (ring[b + 1] - y) / lb;
        const vy = (ring[a] - x) / la + (x - ring[b]) / lb;
        const len = Math.max(.001, Math.hypot(vx, vy));
        const nx = vx / len, ny = vy / len;
        const reach = CURB * Math.min(1.3, 2 / len);
        const bx = x + nx * reach, by = y + ny * reach;
        const cx = bx - BEVEL * nx, cy = by - BEVEL * ny;
        const k = Math.SQRT1_2;
        vertices.push(x, y, HEIGHT, 0, 0, 1, 1,
            cx, cy, HEIGHT, 0, 0, 1, 1,
            cx, cy, HEIGHT, k * nx, k * ny, k, 2,
            bx, by, HEIGHT - BEVEL, k * nx, k * ny, k, 2,
            bx, by, HEIGHT - BEVEL, nx, ny, 0, 2,
            bx, by, 0, nx, ny, 0, 2);
        const u = base + i * 3, v = base + b * 3;
        for (let j = 0; j < 6; j += 2) {
            indices.push(u+j, u+j+1, v+j, v+j, u+j+1, v+j+1);
        }
    }
}

// The extra context is for inferring the continuation of a street. Retain
// complete rings at the draw boundary so it never produces a false curb.
export function buildSetbackMesh(edges, left, bottom, right, top, pixelsPerMetre = 4, context = 0) {
    const vertices = [], indices = [];
    if (edges.length) {
        const s = pixelsPerMetre, pad = Math.ceil((6 + context) * s);
        const w = Math.ceil((right - left) * s) + 2 * pad + 1;
        const h = Math.ceil((top - bottom) * s) + 2 * pad + 1;
        const ox = left - pad/s, oy = bottom - pad/s;
        const mask = new Uint8Array(w * h);
        for (let k = 0; k < edges.length; k += 4) {
            stroke(mask, w, h, (edges[k] - ox) * s, (edges[k+1] - oy) * s,
                (edges[k+2] - ox) * s, (edges[k+3] - oy) * s, (WIDTH - CURB + CLOSE) * s);
        }
        const closed = erode(mask, w, h, CLOSE * s);
        const shells = trace(closed, w, h, ox, oy, s);
        alignStreetFrontages(shells, left, bottom, right, top);
        for (const { ring, holes } of shells) {
            const base = vertices.length / 7, coords = ring.slice(), offsets = [];
            for (const hole of holes) {
                offsets.push(coords.length / 2);
                coords.push(...hole);
            }
            for (let i = 0; i < coords.length; i += 2) {
                vertices.push(coords[i], coords[i+1], HEIGHT, 0, 0, 1, 0);
            }
            for (const i of earcut(coords, offsets)) indices.push(base + i);
            curb(vertices, indices, ring);
            for (const hole of holes) curb(vertices, indices, hole);
        }
    }
    return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}
