// Independent finite-corpus oracle, in the source longitude/latitude plane.
// The rectangle is closed. A point on the boundary of a hole belongs to the polygon.
function orientation(a, b, c) {
    const x = (b[0] - a[0]) * (c[1] - a[1]);
    const y = (b[1] - a[1]) * (c[0] - a[0]);
    const det = x - y;
    if (Math.abs(det) > 8 * Number.EPSILON * (Math.abs(x) + Math.abs(y))) return Math.sign(det);
    // Resolve near-collinearity using the exact rational values of the input doubles.
    const values = [a[0], a[1], b[0], b[1], c[0], c[1]];
    const view = new DataView(new ArrayBuffer(8));
    const parts = values.map(value => {
        view.setFloat64(0, value);
        const bits = view.getBigUint64(0);
        const exp = Number(bits >> 52n & 2047n);
        const mantissa = (bits & ((1n << 52n) - 1n)) + (exp ? 1n << 52n : 0n);
        return [value < 0 ? -mantissa : mantissa, Math.max(1, exp)];
    });
    const base = Math.min(...parts.map(p => p[1]));
    const [ax, ay, bx, by, cx, cy] = parts.map(([n, e]) => n << BigInt(e - base));
    const exact = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    return exact < 0n ? -1 : exact > 0n ? 1 : 0;
}

function within(a, b, p) {
    return p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) &&
        p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);
}

function cross(a, b, c, d) {
    if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.min(a[0], b[0]) > Math.max(c[0], d[0]) ||
        Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.min(a[1], b[1]) > Math.max(c[1], d[1])) return false;
    return orientation(a, b, c) * orientation(a, b, d) <= 0 &&
        orientation(c, d, a) * orientation(c, d, b) <= 0;
}

function inRing(ring, point) {
    let inside = false;
    for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1], b = ring[i];
        if (within(a, b, point) && orientation(a, b, point) === 0) return 0;
        if ((a[1] > point[1]) !== (b[1] > point[1]) &&
            (orientation(a, b, point) > 0) === (b[1] > a[1])) inside = !inside;
    }
    return inside ? 1 : -1;
}

function validRing(ring) {
    if (!Array.isArray(ring) || ring.length < 4 || ring.some(p => !Number.isFinite(p?.[0]) || !Number.isFinite(p?.[1]))) return false;
    const end = ring.length - 1;
    if (ring[0][0] !== ring[end][0] || ring[0][1] !== ring[end][1]) return false;
    let area = 0;
    for (let i = 1; i <= end; i++) {
        const a = ring[i - 1], b = ring[i];
        area += (a[0] - ring[0][0]) * (b[1] - ring[0][1]) - (a[1] - ring[0][1]) * (b[0] - ring[0][0]);
        for (let j = 1; j < i - 1; j++) {
            if (j === 1 && i === end) continue;
            if (cross(a, b, ring[j - 1], ring[j])) return false;
        }
    }
    return area !== 0;
}

export function exactHit(feature, bbox) {
    const g = feature.geometry;
    const polys = g?.type === "Polygon" ? [g.coordinates] : g?.type === "MultiPolygon" ? g.coordinates : null;
    if (!polys?.length) return null;
    const { minLon: l, minLat: b, maxLon: r, maxLat: t } = bbox;
    const corners = [[l, b], [r, b], [r, t], [l, t]];
    let hit = false;
    for (const poly of polys) {
        if (!poly?.length || !poly.every(validRing)) return null;
        for (const hole of poly.slice(1)) {
            if (hole.some(p => inRing(poly[0], p) < 0)) return null;
        }
        for (const ring of poly) {
            for (let i = 1; i < ring.length; i++) {
                const a = ring[i - 1], p = ring[i];
                if (p[0] >= l && p[0] <= r && p[1] >= b && p[1] <= t) hit = true;
                else if (corners.some((q, k) => cross(a, p, q, corners[(k + 1) % 4]))) hit = true;
            }
        }
        if (inRing(poly[0], corners[0]) >= 0 && poly.slice(1).every(hole => inRing(hole, corners[0]) <= 0)) hit = true;
    }
    return hit;
}
