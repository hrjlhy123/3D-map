const WALL = 1;
const ROOF = 2;
const STONE = 3;
const COPPER = 4;
const GLASS = 5;
const METAL = 6;
const VERTEX_SIZE = 12;
const BAY_WIDTHS = [2.7, 3.1, 3.6, 2.4, 4.2];
const WINDOW_WIDTHS = [.29, .31, .34, .27, .37];
const DETAIL_VERTEX_LIMIT = 240_000;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function seedFor(feature) {
    const key = String(feature.id?.osm ?? feature.parts[0].data.slice(0, 4).join(","));
    let hash = 2166136261;
    for (let i = 0; i < key.length; i++) {
        hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
    }
    return (hash ^ (hash >>> 16)) >>> 0;
}

function random(seed, salt) {
    let hash = Math.imul(seed ^ salt, 0x45d9f3b);
    hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
    return ((hash ^ (hash >>> 16)) >>> 0) / 0x100000000;
}

function projectedPart(part, project) {
    if (!part.data || part.data.length < 6 || part.data.length % 2 ||
        !part.indices || part.indices.length < 3 || part.indices.length % 3) return;
    const points = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < part.data.length; i += 2) {
        const [x, y] = project(part.data[i], part.data[i + 1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        points.push([x, y]);
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
    }
    if (part.indices.some(index => !Number.isInteger(index) || index < 0 || index >= points.length)) return;

    const holes = part.holes ?? [];
    const outerEnd = holes[0] ?? points.length;
    if (outerEnd < 3 || holes.some((start, i) => !Number.isInteger(start) ||
        start < (holes[i - 1] ?? 0) + 3 || start > points.length - 3)) return;
    let primaryEdge = 0, primaryLength = 0, area = 0;
    const [referenceX, referenceY] = points[0];
    for (let i = 0; i < outerEnd; i++) {
        const [x, y] = points[i];
        const [nextX, nextY] = points[(i + 1) % outerEnd];
        area += (x - referenceX) * (nextY - referenceY) - (nextX - referenceX) * (y - referenceY);
        const length = Math.hypot(nextX - x, nextY - y);
        if (length > primaryLength) {
            primaryEdge = i;
            primaryLength = length;
        }
    }
    if (Math.abs(area) < .12) return;
    return {
        points, holes, indices: part.indices, minX, minY, maxX, maxY, primaryEdge, primaryLength,
        clockwise: area < 0,
        area: Math.abs(area) * .5,
    };
}

function heightInMetres(properties) {
    const value = String(properties.height ?? properties["building:height"] ?? "").trim();
    const match = value.match(/^([\d.]+)\s*(m|meters?|ft|feet|')?$/i);
    if (!match) return 0;
    const scale = /^(ft|feet|')$/i.test(match[2] ?? "") ? .3048 : 1;
    return Number(match[1]) * scale;
}

export function prepareMysteryBuilding(feature, project) {
    if (!feature?.parts?.length) return;
    const parts = feature.parts.map(part => projectedPart(part, project)).filter(Boolean);
    if (!parts.length) return;
    const seed = seedFor(feature);
    const properties = feature.properties ?? {};
    const levelCount = Number(properties.levels ?? properties["building:levels"]);
    let mainPart = parts[0];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const part of parts) {
        minX = Math.min(minX, part.minX);
        minY = Math.min(minY, part.minY);
        maxX = Math.max(maxX, part.maxX);
        maxY = Math.max(maxY, part.maxY);
        if (part.area > mainPart.area) mainPart = part;
    }

    const use = String(properties["building:use"] ?? properties.building ?? properties.type ?? "").toLowerCase();
    const commercial = /commercial|retail|office|shop|mixed/.test(use);
    const industrial = /industrial|warehouse|garage|shed|parking|roof/.test(use);
    const residential = /house|residential|detached|apartments|terrace|duplex|bungalow/.test(use);
    let height = heightInMetres(properties);
    if (!(height > 0)) height = levelCount > 0 ? levelCount * 3.2 : 0;
    if (!(height > 0)) {
        const base = industrial ? 4 : mainPart.area < 45 ? 3.1 : mainPart.area < 135 ? 5.5 : 8.8;
        height = base + random(seed, 31) * (base > 7 ? 7 : 2.7);
    }
    height = clamp(height, 2.2, 400);
    const storefront = !industrial && mainPart.primaryLength >= 8 && height > 5 &&
        (commercial || (!residential && mainPart.area >= 125 && random(seed, 11) < .36));

    return {
        id: feature.id, properties, parts, mainPart, height, storefront, industrial, seed,
        style: seed & 1023, minX, minY, maxX, maxY,
        x: (minX + maxX) * .5,
        y: (minY + maxY) * .5,
    };
}

function makeMesh() {
    let vertices = new Float32Array(4096);
    let indices = new Uint32Array(2048);
    let vertexCount = 0, indexCount = 0;
    return {
        get vertexCount() { return vertexCount; },
        vertex(position, normal, u, v, material, style, aux, renderId) {
            const offset = vertexCount * VERTEX_SIZE;
            if (offset + VERTEX_SIZE > vertices.length) {
                const larger = new Float32Array(vertices.length * 2);
                larger.set(vertices);
                vertices = larger;
            }
            vertices[offset] = position[0];
            vertices[offset + 1] = position[1];
            vertices[offset + 2] = position[2];
            vertices[offset + 3] = normal[0];
            vertices[offset + 4] = normal[1];
            vertices[offset + 5] = normal[2];
            vertices[offset + 6] = u;
            vertices[offset + 7] = v;
            vertices[offset + 8] = material;
            vertices[offset + 9] = style;
            vertices[offset + 10] = aux;
            vertices[offset + 11] = renderId;
            return vertexCount++;
        },
        triangle(a, b, c) {
            if (indexCount + 3 > indices.length) {
                const larger = new Uint32Array(indices.length * 2);
                larger.set(indices);
                indices = larger;
            }
            indices[indexCount++] = a;
            indices[indexCount++] = b;
            indices[indexCount++] = c;
        },
        finish() {
            return {
                vertices: vertices.subarray(0, vertexCount * VERTEX_SIZE),
                indices: indices.subarray(0, indexCount),
            };
        },
    };
}

function addQuad(mesh, a, b, c, d, normal, width, height, material, building, aux = 0, centered = false) {
    const style = building.style;
    const id = building.renderId ?? 0;
    const start = centered ? -width * .5 : 0;
    const stop = start + width;
    const v0 = mesh.vertex(a, normal, start, 0, material, style, aux, id);
    const v1 = mesh.vertex(b, normal, stop, 0, material, style, aux, id);
    const v2 = mesh.vertex(c, normal, stop, height, material, style, aux, id);
    const v3 = mesh.vertex(d, normal, start, height, material, style, aux, id);
    mesh.triangle(v0, v1, v2);
    mesh.triangle(v0, v2, v3);
}

function addRoof(mesh, building, part) {
    const base = mesh.vertexCount;
    for (const [x, y] of part.points) {
        mesh.vertex([x, y, building.height], [0, 0, 1], x, y, ROOF, building.style, 0, building.renderId ?? 0);
    }
    for (let i = 0; i < part.indices.length; i += 3) {
        const a = part.indices[i], b = part.indices[i + 1], c = part.indices[i + 2];
        const [ax, ay] = part.points[a];
        const [bx, by] = part.points[b];
        const [cx, cy] = part.points[c];
        const ccw = (bx - ax) * (cy - ay) >= (by - ay) * (cx - ax);
        mesh.triangle(base + a, base + (ccw ? b : c), base + (ccw ? c : b));
    }
}

function wallEdges(part, visit) {
    let start = 0;
    for (const end of [...part.holes, part.points.length]) {
        for (let i = start; i < end; i++) {
            // WebSocket rings use exterior CCW and hole CW winding. Reverse
            // a clockwise projection so the exterior normals stay outward.
            const next = i + 1 < end ? i + 1 : start;
            const a = part.points[part.clockwise ? next : i];
            const b = part.points[part.clockwise ? i : next];
            const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (length < .025) continue;
            visit(a, b, length, start === 0, i === part.primaryEdge);
        }
        start = end;
    }
}

function addShell(mesh, building, part) {
    addRoof(mesh, building, part);
    wallEdges(part, (a, b, length, exterior, primary) => {
        const normal = [(b[1] - a[1]) / length, (a[0] - b[0]) / length, 0];
        const height = building.height;
        const storefront = exterior && primary && part === building.mainPart && building.storefront;
        addQuad(mesh, [...a, 0], [...b, 0], [...b, height], [...a, height], normal,
            length, height, WALL, building, storefront ? -height : height, true);
    });
}

function frame(a, b, length) {
    const tx = (b[0] - a[0]) / length, ty = (b[1] - a[1]) / length;
    const cx = (a[0] + b[0]) * .5, cy = (a[1] + b[1]) * .5;
    return (x, outward, z) => [cx + tx * x + ty * outward, cy + ty * x - tx * outward, z];
}

function face(mesh, a, b, c, d, material, building) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length < .00001) return;
    const width = material === GLASS ? 1 : Math.hypot(ux, uy, uz);
    const height = material === GLASS ? 1 : Math.hypot(vx, vy, vz);
    addQuad(mesh, a, b, c, d, [nx / length, ny / length, nz / length], width, height, material, building);
}

function box(mesh, building, at, l, r, back, front, bottom, top, material, slope = 0) {
    const a = at(l, back, bottom), b = at(r, back, bottom);
    const c = at(r, front, bottom + slope), d = at(l, front, bottom + slope);
    const e = at(l, back, top), f = at(r, back, top);
    const g = at(r, front, top + slope), h = at(l, front, top + slope);
    face(mesh, a, b, c, d, material, building);
    face(mesh, a, e, f, b, material, building);
    face(mesh, d, c, g, h, material, building);
    face(mesh, a, d, h, e, material, building);
    face(mesh, b, f, g, c, material, building);
    face(mesh, e, h, g, f, material, building);
}

function addParapet(mesh, building, part) {
    const ring = part.points.slice(0, part.holes[0] ?? part.points.length);
    if (part.clockwise) ring.reverse();
    const points = ring.filter(([x, y], i) => {
        const [px, py] = ring[(i + ring.length - 1) % ring.length];
        return Math.hypot(x - px, y - py) >= .025;
    });
    if (points.length < 3) return;
    const outset = points.map(([x, y], i) => {
        const [px, py] = points[(i + points.length - 1) % points.length];
        const [nx, ny] = points[(i + 1) % points.length];
        const prevLength = Math.hypot(x - px, y - py);
        const nextLength = Math.hypot(nx - x, ny - y);
        const prevX = (y - py) / prevLength, prevY = -(x - px) / prevLength;
        const nextX = (ny - y) / nextLength, nextY = -(nx - x) / nextLength;
        const scale = 1 / Math.max(.28, 1 + prevX * nextX + prevY * nextY);
        return [(prevX + nextX) * scale, (prevY + nextY) * scale];
    });
    const z = building.height + (building.industrial ? .23 : .32 + random(building.seed, 25) * .19);
    function band(inner, outer, bottom, top, material) {
        const point = (i, offset, height) => [
            points[i][0] + outset[i][0] * offset, points[i][1] + outset[i][1] * offset, height,
        ];
        for (let i = 0; i < points.length; i++) {
            const j = (i + 1) % points.length;
            const a = point(i, outer, top), b = point(j, outer, top);
            const c = point(j, inner, top), d = point(i, inner, top);
            face(mesh, a, b, c, d, material, building);
            face(mesh, point(i, outer, bottom), point(j, outer, bottom), b, a, material, building);
            face(mesh, point(j, inner, bottom), point(i, inner, bottom), d, c, material, building);
        }
    }
    // Both band layers share mitered corners to avoid coplanar overlaps.
    band(-.16, .055, building.height - .10, z, STONE);
    band(-.21, .11, z, z + .08, METAL);
}

function addShopfront(mesh, building, at, length, floor) {
    const half = Math.min(length * .5 - .16, 8.5);
    const roofHeight = floor * .88 + .2;
    // Sloped metal sheet, dark drip edge and separate projecting loading step.
    box(mesh, building, at, -half, half, .04, 1.26, roofHeight, roofHeight + .12, COPPER, -.26);
    box(mesh, building, at, -half, half, 1.20, 1.31, roofHeight - .33, roofHeight - .17, COPPER);
    const panels = Math.ceil(2 * half / 1.25);
    for (let panel = 1; panel < panels; panel++) {
        const x = -half + panel * 2 * half / panels;
        box(mesh, building, at, x - .019, x + .019, .07, 1.23, roofHeight + .103,
            roofHeight + .141, COPPER, -.256);
    }
    for (const x of [-half + .18, 0, half - .18]) {
        box(mesh, building, at, x - .09, x + .09, .04, .23, roofHeight - .68, roofHeight - .03, STONE);
    }
    box(mesh, building, at, -.97, .97, -.03, .62, .045, .19, STONE);
    box(mesh, building, at, -.69, .69, .02, .12, .17, floor * .82, METAL);
    box(mesh, building, at, -.59, .59, .115, .126, .35, floor * .75, GLASS);
    box(mesh, building, at, -.022, .022, .124, .15, .35, floor * .75, METAL);
}

function addBalcony(mesh, building, at, x, z, half) {
    const left = x - half, right = x + half;
    box(mesh, building, at, left, right, -.05, .92, z - .14, z + .02, STONE);
    box(mesh, building, at, left, right, .84, .91, z + .87, z + .929, METAL);
    for (const x of [left, right]) {
        box(mesh, building, at, x - .025, x + .025, .06, .89, z + .87, z + .929, METAL);
        box(mesh, building, at, x - .025, x + .025, .84, .90, z, z + .91, METAL);
    }
    const spacing = Math.ceil((right - left) / .36);
    for (let i = 1; i < spacing; i++) {
        const x = left + (right - left) * i / spacing;
        box(mesh, building, at, x - .015, x + .015, .86, .89, z + .05, z + .87, METAL);
    }
}

function addWallDetails(mesh, building, part, a, b, length, storefront, primary, options) {
    if (length < 1.7) return;
    const at = frame(a, b, length);
    const edge = length * .5;
    const floorCount = Math.max(1, Math.round(building.height / 3.3));
    const floors = building.height / floorCount;
    const profile = building.style % BAY_WIDTHS.length;
    const bayWidth = BAY_WIDTHS[profile];
    const windowWidth = WINDOW_WIDTHS[profile] * bayWidth;
    const [x, y] = at(0, 0, 0);
    const [eyeX, eyeY] = options.detailOrigin ?? [x, y];
    const distance = Math.max(0, Math.hypot(eyeX - x, eyeY - y) - length * .5);
    const near = distance <= (options.windowDetailDistance ?? 55);
    if (storefront) addShopfront(mesh, building, at, length, floors);
    if (building.industrial || !near) return;

    box(mesh, building, at, -edge, edge, -.025, .075, .025, .23, STONE);
    const entrance = primary && !storefront && part === building.mainPart && length > 4;
    if (entrance) {
        const high = Math.min(2.45, floors * .86);
        box(mesh, building, at, -.72, .72, .012, .10, .13, high, STONE);
        box(mesh, building, at, -.62, .62, .10, .12, .16, high - .11, METAL);
        if (profile !== 4) {
            box(mesh, building, at, -.46, .46, .12, .128, high * .44, high - .28, GLASS);
        }
        box(mesh, building, at, .38, .43, .125, .17, .91, 1.05, STONE);
        box(mesh, building, at, -.90, .90, -.02, .48, .035, .15, STONE);
    }

    const balconies = !storefront && primary && building.height > 8 && length > 7.5 && random(building.seed, 17) < .48;
    const maximumBay = Math.min(12, Math.floor((edge - windowWidth - .12) / bayWidth));
    const maximumFloor = Math.min(12, floorCount);
    for (let floor = 0; floor < maximumFloor; floor++) {
        if (mesh.vertexCount >= DETAIL_VERTEX_LIMIT) return;
        if (storefront && floor === 0) continue;
        const sill = (floor + .286) * floors;
        for (let bay = -maximumBay; bay <= maximumBay; bay++) {
            if (entrance && bay === 0 && floor === 0) continue;
            const x = bay * bayWidth;
            box(mesh, building, at, x - windowWidth - .065, x + windowWidth + .065, -.015, .15,
                sill - .065, sill + .022, STONE);
            if (balconies && bay === 0 && floor % 2 === 1 && floor < 6) {
                addBalcony(mesh, building, at, x, sill - .18, windowWidth + .32);
            }
        }
    }
}

function insidePart(part, x, y) {
    let inside = false, start = 0;
    for (const end of [...part.holes, part.points.length]) {
        for (let i = start, j = end - 1; i < end; j = i++) {
            const [xi, yi] = part.points[i];
            const [xj, yj] = part.points[j];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
        start = end;
    }
    return inside;
}

function addRoofEquipment(mesh, building, part) {
    if (part.area < 46) return;
    const n = Math.min(3, Math.floor(part.area / 68) + 1);
    const z = building.height;
    const a = part.points[part.primaryEdge];
    const next = (part.primaryEdge + 1) % (part.holes[0] ?? part.points.length);
    const b = part.points[next];
    const dx = (b[0] - a[0]) / part.primaryLength, dy = (b[1] - a[1]) / part.primaryLength;
    for (let i = 0; i < n; i++) {
        const x = part.minX + (part.maxX - part.minX) * (.22 + random(building.seed, 50 + i) * .56);
        const y = part.minY + (part.maxY - part.minY) * (.22 + random(building.seed, 70 + i) * .56);
        const width = .65 + random(building.seed, 80 + i) * .6;
        const at = (u, v, z) => [x + u * dx + v * dy, y + u * dy - v * dx, z];
        const corners = [at(-width, -.53, z), at(-width, .53, z), at(width, -.53, z), at(width, .53, z)];
        if (!corners.every(([x, y]) => insidePart(part, x, y))) continue;
        box(mesh, building, at, -width, width, -.53, .53, z, z + .42, STONE);
        box(mesh, building, at, -width - .03, width + .03, -.56, .56, z + .42, z + .49, METAL);
    }
}

export function buildMysteryBuildings(buildings, options = {}) {
    const mesh = makeMesh();
    for (const building of buildings) {
        for (const part of building.parts) {
            if (!options.propsOnly) addShell(mesh, building, part);
            if (!(options.details || options.propsOnly) || mesh.vertexCount >= DETAIL_VERTEX_LIMIT) continue;
            if (part.area > 20) addParapet(mesh, building, part);
            addRoofEquipment(mesh, building, part);
            wallEdges(part, (a, b, length, exterior, primary) => {
                if (!exterior || mesh.vertexCount >= DETAIL_VERTEX_LIMIT) return;
                const storefront = primary && part === building.mainPart && building.storefront;
                addWallDetails(mesh, building, part, a, b, length, storefront, primary, options);
            });
        }
    }
    return mesh.finish();
}
