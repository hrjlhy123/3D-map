// Consume the SHP and DBF together by record number. A single record can
// span several decompressor chunks, but neither regional file is buffered.
class Reader {
    constructor(chunks) {
        this.stream = chunks[Symbol.asyncIterator]();
        this.buffer = Buffer.alloc(0);
    }

    async read(size) {
        let chunk = this.buffer;
        if (chunk.length < size) {
            const pieces = [chunk];
            let available = chunk.length;
            while (available < size) {
                const { value, done } = await this.stream.next();
                if (done) throw new Error("Truncated shapefile");
                pieces.push(value);
                available += value.length;
            }
            chunk = Buffer.concat(pieces, available);
        }
        this.buffer = chunk.subarray(size);
        return chunk.subarray(0, size);
    }

    async finish(allowEof = false) {
        const rest = [this.buffer];
        for await (const chunk of this.stream) rest.push(chunk);
        const tail = Buffer.concat(rest);
        if (tail.length && !(allowEof && tail.length === 1 && tail[0] === 0x1a)) {
            throw new Error("Unexpected records after the declared shapefile length");
        }
    }
}

function fields(header, width) {
    const result = [];
    let offset = 1;
    for (let i = 0; i < header.length && header[i] !== 13; i += 32) {
        const name = header.toString("ascii", i, i + 11).split("\0")[0];
        const length = header[i + 16];
        result.push({ name, offset, length, numeric: header[i + 11] === 78 });
        offset += length;
    }
    if (offset !== width || !result.some(field => field.name === "osm_id")) throw new Error("Unexpected DBF schema");
    return result;
}

function attributes(row, layout) {
    const data = {};
    for (const { name, offset, length, numeric } of layout) {
        const value = row.toString("utf8", offset, offset + length).trim();
        data[name] = value ? (numeric ? Number(value) : value) : null;
    }
    return data;
}

function contains(ring, [x, y]) {
    let inside = false;
    for (let i = 1; i < ring.length; i++) {
        const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
        if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) inside = !inside;
    }
    return inside;
}

// ESRI exteriors are clockwise. Reverse every ring for GeoJSON and attach
// each hole to its smallest containing exterior, even in multipart records.
function polygon(shape) {
    const parts = shape.readUInt32LE(36);
    const count = shape.readUInt32LE(40);
    const start = 44 + 4 * parts;
    if (!parts || start + 16 * count !== shape.length) throw new Error("Invalid polygon record");
    const outer = [], holes = [];
    for (let part = 0; part < parts; part++) {
        const first = shape.readUInt32LE(44 + part * 4);
        const end = part + 1 === parts ? count : shape.readUInt32LE(48 + part * 4);
        const ring = [];
        let area = 0;
        for (let i = first; i < end; i++) {
            const pos = start + i * 16;
            const x = shape.readDoubleLE(pos), y = shape.readDoubleLE(pos + 8);
            if (ring.length) {
                const [ax, ay] = ring.at(-1);
                area += (ax - ring[0][0]) * (y - ring[0][1]) - (x - ring[0][0]) * (ay - ring[0][1]);
            }
            ring.push([x, y]);
        }
        if (ring.length < 4 || !area || ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1]) return null;
        ring.reverse();
        if (area < 0) outer.push({ rings: [ring], area: -area });
        else holes.push(ring);
    }
    outer.sort((a, b) => a.area - b.area);
    for (const hole of holes) {
        // The first vertex can coincide with the exterior at a shared corner.
        const parent = outer.find(part => hole.some(point => contains(part.rings[0], point)));
        if (!parent) return null;
        parent.rings.push(hole);
    }
    if (!outer.length) return null;
    return outer.length === 1 ? { type: "Polygon", coordinates: outer[0].rings } :
        { type: "MultiPolygon", coordinates: outer.map(part => part.rings) };
}

export async function readBuildings({ shp, dbf }, bounds, visit, stats) {
    const shapes = new Reader(shp), table = new Reader(dbf);
    const file = await shapes.read(100);
    if (file.readUInt32BE(0) !== 9994 || file.readUInt32LE(32) !== 5) throw new Error("Expected polygon SHP");
    const header = await table.read(32);
    const total = header.readUInt32LE(4), width = header.readUInt16LE(10);
    const layout = fields(await table.read(header.readUInt16LE(8) - 32), width);
    stats.sourceRecords += total;
    for (let i = 1; i <= total; i++) {
        const record = await shapes.read(8);
        if (record.readUInt32BE(0) !== i) throw new Error("SHP/DBF record mismatch");
        const shape = await shapes.read(record.readUInt32BE(4) * 2);
        const row = await table.read(width);
        if (row[0] === 42 || shape.readUInt32LE(0) === 0) continue;
        if (shape.readUInt32LE(0) !== 5) throw new Error("Unexpected shape type");
        const lon = (shape.readDoubleLE(4) + shape.readDoubleLE(20)) / 2;
        const lat = (shape.readDoubleLE(12) + shape.readDoubleLE(28)) / 2;
        if (lon < bounds.minLon || lon >= bounds.maxLon || lat < bounds.minLat || lat >= bounds.maxLat) continue;
        const geometry = polygon(shape);
        if (!geometry) {
            stats.invalid++;
            continue;
        }
        visit({ type: "Feature", properties: attributes(row, layout), geometry }, lon, lat);
    }
    await shapes.finish();
    await table.finish(true);
}
