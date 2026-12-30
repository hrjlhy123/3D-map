import { metersPerDegree } from "./cities.js";
import { BuildingDrawRanges } from "./building-draw-ranges.js";
import { geometryWriter } from "./geometry-upload.js";

// The local extracts extend 15 km in every direction. Prefetch in bands so
// dragging by a few pixels never triggers a new stream for each frame.
const radius = 15000;
const safe = radius - 100;
const halfFov = Math.tan(Math.PI / 12);

// Intersect the overhead camera's four corner rays with z=0. Use the
// widest edge and keep the asymmetric north/south distances, in metres.
function groundSpan(zoom, aspect) {
    const distance = Math.max(1400, zoom);
    const height = Math.sin(1.15) * distance;
    const back = Math.cos(1.15) * distance;
    const slope = (back + 60) / (height - 60 * Math.tan(-1.15 * .35));
    const far = height / (1 - slope * halfFov);
    return {
        width: halfFov * aspect * Math.hypot(1, slope) * far,
        north: (slope + halfFov) * far - back,
        south: back - (slope - halfFov) * height / (1 + slope * halfFov),
    };
}

// Only unusually wide canvases can see past the entire 30 km extract.
// Keep the original zoom range at ordinary dashboard aspect ratios.
export function overviewZoomLimit(aspect, maximum) {
    if (groundSpan(maximum, aspect).width <= safe) return maximum;
    let low = 1400, high = maximum;
    while (high - low > 1) {
        const mid = (low + high) / 2;
        if (groundSpan(mid, aspect).width > safe) high = mid;
        else low = mid;
    }
    return Math.floor(low);
}

// Leave room for the metric-to-geodetic approximation at the extract edge.
export function overviewPan(zoom, aspect, x, y) {
    const { width, north, south } = groundSpan(zoom, aspect);
    const horizontal = Math.max(0, safe - width);
    return [Math.min(horizontal, Math.max(-horizontal, x)),
        Math.min(safe - north, Math.max(south - safe, y))];
}

export function overviewExtent(zoom, aspect, x = 0, y = 0, previous = [0, 0, 0, 0]) {
    const { width, north, south } = groundSpan(zoom, aspect);
    return grow([width - x, south - y, width + x, north + y], previous);
}

// The assistant's rotating camera sweeps a circle. Prefetch once for the
// whole revolution instead of requesting a strip at each change of heading.
export function orbitExtent([x, y], back, height, fov, aspect, previous) {
    const t = Math.tan(fov / 2);
    const far = t * Math.hypot(back, height) / (1 - t * back / height);
    const reach = far * Math.hypot(aspect, Math.hypot(back, height) / height);
    return grow([reach - x, reach - y, reach + x, reach + y], previous);
}

function grow(extent, previous) {
    return extent.map((need, axis) =>
        Math.max(previous[axis], Math.min(radius, 1000 * Math.ceil((need + 180) / 1000))));
}

export function overviewBounds([lon, lat], [west, south, east, north]) {
    const [mx, my] = metersPerDegree(lat);
    return { minLon: lon - west / mx, minLat: lat - south / my,
        maxLon: lon + east / mx, maxLat: lat + north / my };
}

// Reuse each footprint vertex at both elevations for caps and walls.
// Duplicate only the closing pair of each ring for its wall texture seam.
// Flat normals are reconstructed per face in the colour pass.
export function compactPart(part, points, height, shadowBounds, seed, addWall) {
    const starts = [0, ...(part.holes ?? []), points.length];
    const vertexCount = 2 * (points.length + starts.length - 1);
    const positions = new Float32Array(vertexCount * 4);
    const Index = vertexCount <= 65536 ? Uint16Array : Uint32Array;
    const indices = new Index(part.indices.length * 2 + points.length * 6);
    let cursor = 0;
    for (let i = 0; i < part.indices.length; i += 3) {
        const a = 2 * part.indices[i], b = 2 * part.indices[i + 1], c = 2 * part.indices[i + 2];
        indices.set([a + 1, b + 1, c + 1, a, c, b], cursor);
        cursor += 6;
    }
    for (let ring = 0; ring < starts.length - 1; ring++) {
        const start = starts[ring], end = starts[ring + 1];
        let perimeter = 0;
        for (let i = start; i < end; i++) {
            const a = points[i], b = points[i + 1 < end ? i + 1 : start];
            positions.set([a[0], a[1], 0, perimeter, a[0], a[1], height, perimeter], i * 8);
            const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (length < 1e-6) continue;
            perimeter += length;
            const p = i * 2, q = 2 * (i + 1 < end ? i + 1 : points.length + ring);
            indices.set([p, q, q + 1, p, q + 1, p + 1], cursor);
            cursor += 6;
            if (!ring) addWall(a, b);
        }
        const repeats = Math.max(1, Math.round(perimeter / 2.4));
        const scale = perimeter ? repeats / perimeter : 0;
        for (let i = start * 8 + 3; i < end * 8; i += 4) positions[i] *= scale;
        const [x, y] = points[start];
        positions.set([x, y, 0, repeats, x, y, height, repeats], (points.length + ring) * 8);
    }
    return { positions_and_normals: positions, indices: indices.subarray(0, cursor),
        meta: { vertexCount, height, shadowBounds, seed } };
}

export const compactLayout = {
    arrayStride: 16,
    attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" },
        { shaderLocation: 1, offset: 12, format: "float32" },
    ],
};

// Keep every page under WebGPU's per-buffer limit, even in Tokyo. Local
// indices let colour and ID picking draw exactly the same culled ranges.
export class CityGeometry {
    pages = [];
    constructor(createBuffer, write, pageBytes = 65536 * 16) {
        this.createBuffer = createBuffer;
        this.write = write;
        this.pageBytes = Math.min(pageBytes, 65536 * 16);
    }

    add(part, id) {
        const vertices = part.positions_and_normals;
        const indices = part.indices;
        let page = this.pages.at(-1);
        const format = indices.BYTES_PER_ELEMENT === 2 ? "uint16" : "uint32";
        if (!page || page.format !== format || page.vertexBytes + vertices.byteLength > page.vertex.size ||
            page.indexBytes + indices.byteLength > page.indices.size) {
            this.flush();
            const size = Math.max(this.pageBytes, vertices.byteLength);
            page = {
                vertex: this.createBuffer("vertex", size),
                vertexId: this.createBuffer("vertexId", size / 4),
                format, indices: this.createBuffer("indices", Math.max(this.pageBytes * .75, indices.byteLength)),
                vertexBytes: 0, indexBytes: 0, ranges: new BuildingDrawRanges(),
            };
            this.pages.push(page);
            this.writer = geometryWriter("append", (name, offset, data) => this.write(page[name], offset, data));
        }
        const base = page.vertexBytes / 16;
        for (let i = 0; i < indices.length; i++) indices[i] += base;
        this.writer.add("vertex", page.vertexBytes, vertices);
        this.writer.add("vertexId", page.vertexBytes / 4, new Uint32Array(part.meta.vertexCount).fill(id));
        this.writer.add("indices", page.indexBytes, indices);
        page.vertexBytes += vertices.byteLength;
        page.indexBytes += indices.byteLength;
        page.ranges.add(part.meta.shadowBounds, part.meta.height, indices.length);
    }

    flush() { this.writer?.flush(); }

    update(matrix) {
        for (const page of this.pages) page.ranges.update(matrix);
    }

    draw(pass) {
        for (const page of this.pages) {
            if (!page.ranges.drawCount) continue;
            pass.setVertexBuffer(0, page.vertex);
            pass.setVertexBuffer(1, page.vertexId);
            pass.setIndexBuffer(page.indices, page.format);
            page.ranges.draw(pass);
        }
    }
}
