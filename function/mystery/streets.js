import { buildSetbackMesh } from "../setback-mesh.js";

const CONCRETE = 3;
const GLASS = 5;
const METAL = 6;
const LEAVES = 7;
const BARK = 8;
const VEHICLE = 9;
const PAINT = 10;
const SOIL = 11;
const RUBBER = 12;
const PAVING_Z = .085;
const UP = [0, 0, 1];
const TAU = Math.PI * 2;

function random(seed, offset) {
    let n = seed ^ Math.imul(offset + 1, 0x9e3779b1);
    n = Math.imul(n ^ (n >>> 16), 0x21f0aaad);
    n = Math.imul(n ^ (n >>> 15), 0x735a2d97);
    return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
}

function seedAt(x, y) {
    return Math.imul(Math.round(x * .5), 1610612741) ^ Math.imul(Math.round(y * .5), 805306457);
}

function point(segment, along, outward, z = 0) {
    return [
        segment.x + segment.dx * along + segment.nx * outward,
        segment.y + segment.dy * along + segment.ny * outward,
        z,
    ];
}

function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function difference(a, b) {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function normalize(v) {
    const length = Math.hypot(...v) || 1;
    return [v[0] / length, v[1] / length, v[2] / length];
}

function addVertex(vertices, p, n, material, style, aux = 0, uv = p) {
    const i = vertices.length / 12;
    vertices.push(...p, ...n, uv[0], uv[1], material, style, aux, 0);
    return i;
}

function quad(mesh, a, b, c, d, material, style = 0, aux = 0) {
    const normal = normalize(cross(difference(b, a), difference(c, a)));
    const i = addVertex(mesh.vertices, a, normal, material, style, aux, [0, 0]);
    addVertex(mesh.vertices, b, normal, material, style, aux, [1, 0]);
    addVertex(mesh.vertices, c, normal, material, style, aux, [1, 1]);
    addVertex(mesh.vertices, d, normal, material, style, aux, [0, 1]);
    mesh.indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
}

// "Outward" points to the right of the oriented tangent.
function plate(mesh, frame, u, v, width, depth, z, material, style = 0, aux = 0) {
    const a = point(frame, u - width / 2, v + depth / 2, z);
    const b = point(frame, u + width / 2, v + depth / 2, z);
    const c = point(frame, u + width / 2, v - depth / 2, z);
    const d = point(frame, u - width / 2, v - depth / 2, z);
    quad(mesh, a, b, c, d, material, style, aux);
}

function box(mesh, frame, u, v, width, depth, z, height, material, style = 0, taper = 0) {
    const ring = (inset, elevation) => [
        point(frame, u - width / 2 + inset, v + depth / 2 - inset, elevation),
        point(frame, u + width / 2 - inset, v + depth / 2 - inset, elevation),
        point(frame, u + width / 2 - inset, v - depth / 2 + inset, elevation),
        point(frame, u - width / 2 + inset, v - depth / 2 + inset, elevation),
    ];
    const bottom = ring(0, z);
    const top = ring(taper, z + height);
    quad(mesh, ...top, material, style);
    for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        quad(mesh, bottom[i], bottom[j], top[j], top[i], material, style);
    }
}

function tube(mesh, a, b, startRadius, endRadius, material, style = 0, sides = 6) {
    const axis = normalize(difference(b, a));
    const u = normalize(cross(Math.abs(axis[2]) > .95 ? [1, 0, 0] : UP, axis));
    const v = cross(axis, u);
    const base = mesh.vertices.length / 12;
    for (let i = 0; i < sides; i++) {
        const angle = i * TAU / sides;
        const n = u.map((value, j) => value * Math.cos(angle) + v[j] * Math.sin(angle));
        addVertex(mesh.vertices, a.map((value, j) => value + startRadius * n[j]), n, material, style);
        addVertex(mesh.vertices, b.map((value, j) => value + endRadius * n[j]), n, material, style);
    }
    for (let i = 0; i < sides; i++) {
        const bottom = base + 2 * i;
        const next = base + 2 * ((i + 1) % sides);
        mesh.indices.push(bottom, next, bottom + 1, bottom + 1, next, next + 1);
    }
}

// The crown has overlapping, irregular ellipsoids. Smooth vertex normals give
// each cluster a rounded envelope while the lobed outline catches the sun.
function leafyCluster(mesh, center, radii, seed, style) {
    const slices = 9;
    const rings = 4;
    const first = mesh.vertices.length / 12;
    for (let j = 0; j <= rings; j++) {
        const latitude = (.02 + .96 * j / rings) * Math.PI;
        for (let i = 0; i < slices; i++) {
            const angle = TAU * (i + j * .43) / slices;
            const n = [
                Math.sin(latitude) * Math.cos(angle),
                Math.sin(latitude) * Math.sin(angle),
                -Math.cos(latitude),
            ];
            const lobes = .79 + .36 * random(seed, j * slices + i);
            const vertex = center.map((value, k) => value + radii[k] * lobes * n[k]);
            addVertex(mesh.vertices, vertex, n, LEAVES, style);
        }
    }
    for (let j = 0; j < rings; j++) {
        for (let i = 0; i < slices; i++) {
            const a = first + j * slices + i;
            const b = first + j * slices + (i + 1) % slices;
            mesh.indices.push(a, b, a + slices, b, b + slices, a + slices);
        }
    }
}

function leaf(mesh, center, heading, rise, roll, size, width, style, ground = false) {
    const forward = normalize([Math.cos(heading), Math.sin(heading), rise]);
    const tangent = normalize(cross(UP, forward));
    const normal = cross(forward, tangent);
    const across = tangent.map((value, i) => value * Math.cos(roll) + normal[i] * Math.sin(roll));
    const face = cross(forward, across);
    const first = mesh.vertices.length / 12;
    const vertices = [
        [-.53, 0, 0, .5, 0],
        [-.08, -.49, 0, .01, .43],
        [.52, 0, -.09, .5, 1],
        [.05, .49, -.05, .99, .57],
        [0, 0, .12, .5, .5],
    ];
    for (const [a, b, c, u, v] of vertices) {
        const p = center.map((world, axis) => world + forward[axis] * size * a +
            across[axis] * width * b + face[axis] * size * c);
        addVertex(mesh.vertices, p, face, LEAVES, style, ground ? 2 : 1, [u, v]);
    }
    for (let i = 0; i < 4; i++) {
        const next = (i + 1) % 4;
        mesh.indices.push(first + i, first + next, first + 4);
        if (!ground) mesh.indices.push(first + next, first + i, first + 4);
    }
}

function canopySpray(mesh, center, radius, reach, direction, seed, style) {
    const goldenAngle = 2.399963229728653;
    for (let i = 0; i < 66; i++) {
        const yaw = i * goldenAngle + direction;
        const z = 2 * random(seed, i * 6 + 1) - 1;
        // A broad occupation of the spray's volume keeps genuine gaps among leaves.
        const radial = Math.sqrt(1 - z * z) * (.24 + .76 * Math.sqrt(random(seed, i * 6 + 2)));
        const spread = [
            center[0] + Math.cos(yaw) * radius * radial,
            center[1] + Math.sin(yaw) * radius * radial,
            center[2] + z * reach,
        ];
        const size = .134 + .210 * random(seed, i * 6 + 3);
        const tilt = 2.12 * (random(seed, i * 6 + 4) - .47);
        leaf(mesh, spread, yaw, tilt, 2.34 * (random(seed, i * 6 + 5) - .5), size,
            size * (.58 + .35 * random(seed, i * 6 + 6)), style);
    }
}

function tree(mesh, frame, along, seed, detailed) {
    const offset = -.82;
    const origin = point(frame, along, offset, PAVING_Z);
    const height = 3.8 + 2.5 * random(seed, 0);
    const style = Math.floor(random(seed, 1) * 8);
    plate(mesh, frame, along, offset, 1.28, 1.18, PAVING_Z + .006, SOIL, style);
    for (let side = -1; side <= 1; side += 2) {
        plate(mesh, frame, along + side * .66, offset, .09, 1.3, PAVING_Z + .018, CONCRETE, 2);
        plate(mesh, frame, along, offset + side * .62, 1.26, .09, PAVING_Z + .018, CONCRETE, 2);
    }
    const lean = .24 * (random(seed, 41) - .35);
    const breadth = .85 + .32 * random(seed, 43);
    const trunkAt = z => point(frame, along + Math.sin(z * 3.9) * lean, offset + .30 * z,
        PAVING_Z + height * z);
    const radii = [.033, .021, .014, .008, .003];
    const steps = [0, .19, .43, .65, .93];
    for (let i = 1; i < steps.length; i++) {
        tube(mesh, trunkAt(steps[i - 1]), trunkAt(steps[i]), height * radii[i - 1],
            height * radii[i], BARK, style, detailed ? 11 : 7);
    }
    if (detailed) {
        for (let i = 0; i < 4; i++) {
            const a = i * TAU / 4 + random(seed, i + 48) * .6;
            const root = [origin[0] + Math.cos(a) * .32, origin[1] + Math.sin(a) * .32, origin[2] + .007];
            tube(mesh, trunkAt(.13), root, height * .015, .012, BARK, style, 6);
        }
    }
    const boughs = 7;
    for (let i = 0; i < boughs; i++) {
        const angle = i * 2.399963 + TAU * random(seed, 41) + random(seed, 2 + i) * .54;
        const radialX = Math.cos(angle);
        const radialY = Math.sin(angle);
        const roomToGrow = .66 + .34 * Math.max(0, radialX * frame.nx + radialY * frame.ny);
        const attachment = .34 + i * .059 + random(seed, 11 + i) * .075;
        const branch = trunkAt(attachment);
        const reach = Math.min(1.84, height * (.25 + .08 * random(seed, 20 + i))) * roomToGrow * breadth;
        const rising = height * (.16 + .11 * random(seed, 29 + i));
        const bend = [branch[0] + radialX * reach * .54, branch[1] + radialY * reach * .54,
            branch[2] + rising * .49];
        const tip = [branch[0] + radialX * reach, branch[1] + radialY * reach, branch[2] + rising];
        const girth = height * (.0145 - i * .00115);
        tube(mesh, branch, bend, girth, girth * .61, BARK, style, 7);
        tube(mesh, bend, tip, girth * .66, .009, BARK, style, 6);
        if (detailed) {
            for (let j = 0; j < 3; j++) {
                const twigAngle = angle + (j - 1) * (.88 + .5 * random(seed, 70 + i * 5 + j));
                const scale = .22 + random(seed, 91 + i * 3 + j) * .22;
                const stem = j === 1 ? tip : bend;
                const bud = [stem[0] + Math.cos(twigAngle) * height * scale * .34,
                    stem[1] + Math.sin(twigAngle) * height * scale * .34,
                    stem[2] + height * scale * .25];
                tube(mesh, stem, bud, .013, .004, BARK, style, 5);
                canopySpray(mesh, bud, height * (.106 + .036 * random(seed, 141 + i * 3 + j)),
                    height * .105, twigAngle, seed ^ Math.imul(i * 3 + j + 1, 15137), style);
            }
            if (i > 0 && i % 2 === 0) {
                const inner = [bend[0], bend[1], bend[2] + height * .087];
                canopySpray(mesh, inner, height * .135, height * .11, angle, seed ^ Math.imul(i, 812531), style);
            }
        } else {
            const spread = height * .151;
            leafyCluster(mesh, tip, [spread, spread * .86, spread * .95], seed ^ (i * 16127), style);
        }
    }
    const crown = trunkAt(.907);
    if (detailed) {
        canopySpray(mesh, crown, height * .17, height * .12, lean, seed ^ 198023, style);
    } else {
        leafyCluster(mesh, crown, [height * .161, height * .165, height * .163], seed ^ 198023, style);
    }
    const scatter = detailed ? 31 : 13;
    for (let i = 0; i < scatter; i++) {
        const leafAlong = along + 3.4 * (random(seed, 55 + i * 2) - .5);
        const leafAcross = -.27 - 1.65 * random(seed, 56 + i * 2);
        const [x, y] = point(frame, leafAlong, leafAcross);
        const angle = TAU * random(seed, 87 + i);
        leaf(mesh, [x, y, PAVING_Z + .011], angle, 0, .03,
            .043 + random(seed, 100 + i) * .072, .038, style, true);
    }
}

function lamp(mesh, frame, along) {
    const top = 3.55;
    box(mesh, frame, along, -.55, .3, .3, PAVING_Z, .11, CONCRETE, 2, .03);
    tube(mesh, point(frame, along, -.55, PAVING_Z), point(frame, along, -.55, top),
        .075, .038, METAL, 0, 8);
    const start = point(frame, along, -.55, top);
    const arch = point(frame, along, -.24, top + .32);
    const end = point(frame, along, .19, top + .25);
    tube(mesh, start, arch, .037, .03, METAL);
    tube(mesh, arch, end, .03, .027, METAL);
    box(mesh, frame, along, .19, .32, .32, top + .13, .13, METAL, 0, .045);
    plate(mesh, frame, along, .19, .24, .25, top + .132, PAINT, 2);
}

function racks(mesh, frame, along) {
    for (let i = -1; i <= 1; i++) {
        const u = along + i * .7;
        const a = point(frame, u, -.53, PAVING_Z);
        const b = point(frame, u, -.53, .65);
        const c = point(frame, u, -.67, .82);
        const d = point(frame, u, -1.08, .82);
        const e = point(frame, u, -1.22, .65);
        const f = point(frame, u, -1.22, PAVING_Z);
        for (const [p, q] of [[a, b], [b, c], [c, d], [d, e], [e, f]]) {
            tube(mesh, p, q, .033, .033, METAL, 0, 5);
        }
    }
}

function stormDrain(mesh, frame, along) {
    plate(mesh, frame, along, .28, .69, .43, .013, METAL, 0);
    for (let i = -3; i <= 3; i++) {
        plate(mesh, frame, along + i * .084, .28, .03, .34, .02, METAL, 2);
    }
}

function smoothPanelNormals(rows) {
    function tangent(before, center, after) {
        // Unit derivatives prevent dense wheel stations from tilting the
        // highlight toward the wider neighbouring panels.
        const prior = normalize(difference(center, before));
        const next = normalize(difference(after, center));
        return normalize(prior.map((value, axis) => value + next[axis]));
    }
    return rows.map((points, row) => {
        const before = rows[Math.max(0, row - 1)];
        const after = rows[Math.min(rows.length - 1, row + 1)];
        return points.map((p, col) => {
            const along = tangent(before[col], p, after[col]);
            const across = tangent(points[Math.max(0, col - 1)], p, points[Math.min(points.length - 1, col + 1)]);
            return normalize(cross(along, across));
        });
    });
}

function smoothPanels(mesh, rows, material, style, { aux = 0, stations, normals = smoothPanelNormals(rows) } = {}) {
    const first = mesh.vertices.length / 12;
    const columns = rows[0].length;
    for (let row = 0; row < rows.length; row++) {
        for (let col = 0; col < columns; col++) {
            addVertex(mesh.vertices, rows[row][col], normals[row][col], material, style, aux,
                [col / (columns - 1), stations?.[row] ?? row / (rows.length - 1)]);
            if (row && col) {
                const a = first + (row - 1) * columns + col - 1;
                mesh.indices.push(a, a + columns, a + 1, a + columns, a + columns + 1, a + 1);
            }
        }
    }
}

function wheel(mesh, frame, along, lateral, side) {
    const normal = [side * frame.nx, side * frame.ny, 0];
    const around = (offset, radius, angle) => point(frame, along + radius * Math.cos(angle),
        lateral + side * offset, .31 + radius * Math.sin(angle));
    const sides = 20;
    const rings = [[.72, .268], [.755, .312], [.86, .312], [.907, .274], [.913, .206]];
    for (let r = 1; r < rings.length; r++) {
        for (let i = 0; i < sides; i++) {
            const a = side * TAU * i / sides, b = side * TAU * (i + 1) / sides;
            quad(mesh, around(...rings[r - 1], a), around(...rings[r - 1], b),
                around(...rings[r], b), around(...rings[r], a), RUBBER);
        }
    }
    const center = around(.906, 0, 0);
    for (let i = 0; i < sides; i++) {
        const a = side * TAU * i / sides, b = side * TAU * (i + 1) / sides;
        quad(mesh, around(.91, .216, a), around(.91, .216, b),
            around(.926, .186, b), around(.926, .186, a), METAL, 2);
        const index = addVertex(mesh.vertices, center, normal, METAL, 0);
        addVertex(mesh.vertices, around(.9, .195, a), normal, METAL, 0);
        addVertex(mesh.vertices, around(.9, .195, b), normal, METAL, 0);
        mesh.indices.push(index, index + 1, index + 2);
    }
    for (let spoke = 0; spoke < 5; spoke++) {
        const angle = side * spoke * TAU / 5;
        quad(mesh, around(.934, .052, angle - side * .31), around(.925, .191, angle - side * .10),
            around(.925, .191, angle + side * .11), around(.934, .052, angle + side * .31), METAL, 2);
    }
}

function detailedCar(mesh, frame, along, lateral, seed) {
    const style = Math.floor(random(seed, 17) * 8);
    const bodyStyle = random(seed, 63);
    const crossover = bodyStyle < .31;
    const hatch = bodyStyle < .62;
    const half = 1.94 + random(seed, 18) * .28;
    const deckHeight = crossover ? .91 : .765;
    const widthScale = crossover ? 1 : .958;
    const axle = half * .636;
    const archWidth = .365;
    const at = (x, y, z) => point(frame, along + x, lateral + y * widthScale, z);
    // Keep the shape dense near the hood, bumpers and fender cutouts.
    const shape = [
        [-1, .63, -.126], [-.983, .73, -.082], [-.941, .812, -.050], [-.852, .857, -.022],
        [-.72, .883, 0], [-.41, .913, .019], [0, .913, .033], [.39, .905, .030],
        [.66, .892, .010], [.82, .860, -.029], [.93, .816, -.065], [.978, .73, -.099], [1, .61, -.149],
    ];
    const stations = shape.map(([x]) => x * half);
    for (const wheelX of [-axle, axle]) {
        for (let i = 0; i <= 10; i++) {
            stations.push(wheelX + archWidth * Math.cos(i * Math.PI / 10));
        }
    }
    stations.sort((a, b) => a - b);
    const body = [];
    const uncutBody = [];
    const bodyUv = [];
    for (const [i, x] of stations.entries()) {
        if (i && x - stations[i - 1] < .001) continue;
        const right = Math.max(1, shape.findIndex(entry => entry[0] >= x / half));
        const [u0, w0, z0] = shape[right - 1], [u1, w1, z1] = shape[right];
        const t = Math.max(0, Math.min(1, (x / half - u0) / (u1 - u0)));
        const w = w0 + (w1 - w0) * t;
        const shoulder = deckHeight + z0 + (z1 - z0) * t;
        const wheelOffset = Math.abs(Math.abs(x) - axle);
        const arch = wheelOffset < archWidth ? .232 + Math.sqrt(archWidth * archWidth - wheelOffset * wheelOffset) : .232;
        const lower = Math.min(shoulder - .071, arch + .01);
        bodyUv.push(x / (2 * half) + .5);
        const shapeAt = lower => [
            [w * .916, lower], [w, lower + (shoulder - lower) * .24], [w * .983, lower + (shoulder - lower) * .70],
            [w * .895, shoulder], [w * .60, shoulder + .030], [0, shoulder + .041],
            [-w * .60, shoulder + .030], [-w * .895, shoulder], [-w * .983, lower + (shoulder - lower) * .70],
            [-w, lower + (shoulder - lower) * .24], [-w * .916, lower],
        ].map(([y, z]) => at(x, y, z));
        body.push(shapeAt(lower));
        // The wheel arch clips the sheet metal. Use the uncut surface to
        // keep the paint normals continuous around the cutout.
        uncutBody.push(lower > .243 ? shapeAt(.242) : body.at(-1));
    }
    const bodyNormals = smoothPanelNormals(uncutBody);
    for (const end of [-1, 1]) {
        const row = end > 0 ? bodyNormals.length - 1 : 0;
        const endNormal = [frame.dx * end, frame.dy * end, 0];
        bodyNormals[row] = bodyNormals[row].map(normal => normalize(normal.map(
            (value, axis) => value * .54 + endNormal[axis] * .46,
        )));
    }
    smoothPanels(mesh, body, VEHICLE, style, { aux: 2, stations: bodyUv, normals: bodyNormals });
    for (const end of [-1, 1]) {
        const row = end > 0 ? body.length - 1 : 0;
        const ring = body[row];
        const middle = at(end * half, 0, (ring[0][2] + ring[5][2]) * .5);
        const n = [frame.dx * end, frame.dy * end, 0];
        for (let i = 0; i < ring.length; i++) {
            const a = end > 0 ? (i + 1) % ring.length : i;
            const b = end > 0 ? i : (i + 1) % ring.length;
            const j = addVertex(mesh.vertices, middle, n, VEHICLE, style);
            addVertex(mesh.vertices, ring[a], bodyNormals[row][a], VEHICLE, style);
            addVertex(mesh.vertices, ring[b], bodyNormals[row][b], VEHICLE, style);
            mesh.indices.push(j, j + 1, j + 2);
        }
        const hood = deckHeight - .124;
        box(mesh, frame, along + end * (half + .008), lateral, .035, .69, hood - .21, .091, METAL);
        box(mesh, frame, along + end * (half + .034), lateral, .026, .27, hood - .19, .105, VEHICLE, 10);
        for (const side of [-1, 1]) {
            for (let step = 0; step < 4; step++) {
                const offset = side * (.415 + step * .073) * widthScale;
                const inset = Math.max(0, step - 1) * .037;
                const lightZ = hood - .022 + step * .021;
                box(mesh, frame, along + end * (half + .012 - inset), lateral + offset,
                    .055 + inset, .075, lightZ, .040 - step * .003, VEHICLE, end > 0 ? 9 : 8);
            }
        }
    }

    const cabinBase = deckHeight + .038;
    const roof = crossover ? 1.62 : 1.38;
    const back = hatch ? -half * .72 : -half * .61;
    const rearBeam = hatch ? -half * .52 : -half * .35;
    const frontBeam = .51;
    const front = half * .61;
    const cabin = [
        [back, .70, cabinBase], [back + .08, .684, cabinBase + .16],
        [rearBeam - .15, .638, roof - .124], [rearBeam, .60, roof - .04],
        [rearBeam + .16, .594, roof], [0, .595, roof + .046], [frontBeam, .572, roof - .005],
        [frontBeam + .27, .622, roof - .164], [front - .034, .686, cabinBase + .072],
        [front, .701, cabinBase],
    ];
    function crown(rows) {
        return rows.map(([x, w, z]) => [at(x, w, z), at(x, w * .66, z + .034),
            at(x, 0, z + .053), at(x, -w * .66, z + .034), at(x, -w, z)]);
    }
    smoothPanels(mesh, crown(cabin.slice(0, 4)), GLASS, 1, { aux: 1 });
    smoothPanels(mesh, crown(cabin.slice(3, 7)), VEHICLE, style);
    smoothPanels(mesh, crown(cabin.slice(6)), GLASS, 1, { aux: 1 });
    const belt = crossover ? cabinBase - .028 : cabinBase - .015;
    for (const side of [-1, 1]) {
        const row = cabin.map(([x, w, z]) => [at(x, side * .72, belt), at(x, side * w, z)]);
        smoothPanels(mesh, side > 0 ? row : row.reverse(), GLASS, 2, { aux: 1 });
        const strip = x => at(x, side * .739, belt - .020);
        tube(mesh, strip(back), strip(front), .013, .013, METAL, 2, 6);
        const centerPillar = at(-.31, side * .60, roof + .033);
        tube(mesh, at(-.29, side * .721, belt), centerPillar, .043, .039, METAL, 0, 6);
        tube(mesh, at(front, side * .71, cabinBase), at(frontBeam, side * .575, roof), .029, .026, VEHICLE, style, 6);
        tube(mesh, at(back, side * .708, cabinBase), at(rearBeam, side * .602, roof - .038), .032, .024, VEHICLE, style, 6);
        const doorPanel = lateral + side * .892 * widthScale;
        for (const x of [-.58, .43]) {
            box(mesh, frame, along + x, doorPanel, .118, .022, deckHeight - .147, .032, METAL, 2);
        }
        const mirror = lateral + side * .82 * widthScale;
        box(mesh, frame, along + .82, mirror, .17, .26, cabinBase + .098, .090, VEHICLE, style, .018);
        box(mesh, frame, along + .726, mirror, .013, .178, cabinBase + .112, .065, GLASS, 1);
        for (const x of [-axle, axle]) wheel(mesh, frame, along + x, lateral, side);
    }
}

function car(mesh, frame, along, lateral, seed) {
    const style = Math.floor(random(seed, 17) * 8);
    const length = 3.9 + random(seed, 18) * .65;
    const half = length * .5;
    const carPoint = (u, v, z) => point(frame, along + u, lateral + v, z);
    const body = [
        [half - .11, .75, .21, .22],
        [half, .86, .26, .43],
        [half - .045, .86, .22, .68],
        [half - .18, .77, .27, .81],
    ].map(([u, v, corner, z]) => [
        [-u, v - corner], [-u + corner, v], [u - corner, v], [u, v - corner],
        [u, -v + corner], [u - corner, -v], [-u + corner, -v], [-u, -v + corner],
    ].map(([x, y]) => carPoint(x, y, z)));
    for (let row = 1; row < body.length; row++) {
        const bottom = body[row - 1], top = body[row];
        for (let i = 0; i < top.length; i++) {
            const next = (i + 1) % top.length;
            quad(mesh, bottom[i], bottom[next], top[next], top[i], VEHICLE, style);
        }
    }
    const top = body.at(-1);
    const center = carPoint(0, 0, .81);
    for (let i = 0; i < top.length; i++) {
        const j = addVertex(mesh.vertices, center, UP, VEHICLE, style);
        addVertex(mesh.vertices, top[i], UP, VEHICLE, style);
        addVertex(mesh.vertices, top[(i + 1) % top.length], UP, VEHICLE, style);
        mesh.indices.push(j, j + 1, j + 2);
    }
    const lower = (u, v) => carPoint(u, v, .813);
    const upper = (u, v) => carPoint(u, v, 1.35);
    const a = lower(-1.35, .69), b = lower(1.14, .69), c = lower(1.14, -.69), d = lower(-1.35, -.69);
    const e = upper(-.94, .56), f = upper(.66, .56), g = upper(.66, -.56), h = upper(-.94, -.56);
    function glazing(a, b, c, d, side) {
        quad(mesh, a, b, c, d, GLASS, side ? 2 : 1);
    }
    glazing(a, b, f, e, true);
    glazing(b, c, g, f, false);
    glazing(c, d, h, g, true);
    glazing(d, a, e, h, false);
    quad(mesh, e, f, g, h, VEHICLE, style);
    for (let side = -1; side <= 1; side += 2) {
        const v = lateral + side * .66;
        box(mesh, frame, along + half - .06, v, .11, .26, .59, .10, PAINT);
        box(mesh, frame, along - half + .06, v, .11, .26, .59, .09, VEHICLE, 8);
        box(mesh, frame, along + .66, lateral + side * .775, .16, .18, 1.00, .093, VEHICLE, style, .018);
        for (let axle = -1; axle <= 1; axle += 2) {
            const u = along + axle * length * .31;
            const wheelEnd = point(frame, u, lateral + side * .88, .29);
            const wheelStart = point(frame, u, lateral + side * .69, .29);
            tube(mesh, wheelStart, wheelEnd, .29, .29, METAL, 0, 12);
            const hub = point(frame, u, lateral + side * .89, .29);
            const n = [side * frame.nx, side * frame.ny, 0];
            for (const [radius, offset, style] of [[.29, .882, 0], [.18, .902, 2]]) {
                for (let i = 0; i < 12; i++) {
                    const rim = angle => point(frame, u + radius * Math.cos(angle),
                        lateral + side * offset, .29 + radius * Math.sin(angle));
                    const j = addVertex(mesh.vertices, hub, n, METAL, style);
                    addVertex(mesh.vertices, rim(i * TAU / 12), n, METAL, style);
                    addVertex(mesh.vertices, rim((i + side) * TAU / 12), n, METAL, style);
                    mesh.indices.push(j, j + 1, j + 2);
                }
            }
        }
    }
}

function footprintGrid(buildings, edges) {
    const cells = new Map();
    const size = 16;
    const key = (x, y) => x + "," + y;
    for (const building of buildings) {
        const rings = [];
        for (const { points, holes = [] } of building.parts) {
            const bounds = [0, ...holes, points.length];
            for (let r = 1; r < bounds.length; r++) {
                const start = bounds[r - 1], end = bounds[r];
                if (end - start < 3) continue;
                const ring = points.slice(start, end);
                rings.push(ring);
                for (let i = 0; i < ring.length; i++) {
                    const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length];
                    if (Math.hypot(ax - bx, ay - by) > .08) edges.push(ax, ay, bx, by);
                }
            }
        }
        const margin = 3.5;
        for (let iy = Math.floor((building.minY - margin) / size); iy <= Math.floor((building.maxY + margin) / size); iy++) {
            for (let ix = Math.floor((building.minX - margin) / size); ix <= Math.floor((building.maxX + margin) / size); ix++) {
                const id = key(ix, iy);
                if (!cells.has(id)) cells.set(id, []);
                cells.get(id).push(rings);
            }
        }
    }
    return function clear(x, y, clearance) {
        for (const rings of cells.get(key(Math.floor(x / size), Math.floor(y / size))) ?? []) {
            let inside = false;
            for (const ring of rings) {
                for (let i = 0; i < ring.length; i++) {
                    const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length];
                    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
                    const dx = bx - ax, dy = by - ay;
                    const projection = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) /
                        Math.max(1e-8, dx * dx + dy * dy)));
                    if (Math.hypot(x - ax - projection * dx, y - ay - projection * dy) < clearance) return false;
                }
            }
            if (inside) return false;
        }
        return true;
    };
}

function curbSegments({ vertices, indices }) {
    const segments = [];
    // Each curb run begins with a top quad. Its first triangle contains two
    // consecutive indices, then the first vertex of the following run.
    for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i], b = indices[i + 1], c = indices[i + 2];
        if (b !== a + 1 || [a, b, c].some(index => vertices[index * 7 + 6] !== 1)) continue;
        const x = vertices[(a + 3) * 7], y = vertices[(a + 3) * 7 + 1];
        const tx = vertices[(c + 3) * 7] - x, ty = vertices[(c + 3) * 7 + 1] - y;
        const length = Math.hypot(tx, ty);
        if (length < 6) continue;
        segments.push({ x, y, dx: tx / length, dy: ty / length,
            nx: ty / length, ny: -tx / length, length });
    }
    return segments;
}

function crossingWidth(segment, along, others) {
    const [x, y] = point(segment, along, 0);
    let gap = Infinity;
    for (const opposite of others) {
        const facing = segment.nx * opposite.nx + segment.ny * opposite.ny;
        if (facing > -.94) continue;
        const normalGap = ((x - opposite.x) * opposite.nx + (y - opposite.y) * opposite.ny) / -facing;
        if (normalGap < 6.5 || normalGap > 23 || normalGap >= gap) continue;
        const [px, py] = point(segment, along, normalGap);
        const across = (px - opposite.x) * opposite.dx + (py - opposite.y) * opposite.dy;
        if (across >= 1 && across <= opposite.length - 1) gap = normalGap;
    }
    return gap;
}

export function buildMysteryStreets(buildings, x, y, {
    radius = 135, decoration = true, propDetailOrigin = [x, y], nearProps = true,
} = {}) {
    const extent = Math.min(150, Math.max(45, radius));
    const context = 24;
    const range = extent + context + 6;
    const nearby = buildings.filter(building => building.minX <= x + range && building.maxX >= x - range
        && building.minY <= y + range && building.maxY >= y - range);
    const edges = [];
    const clear = footprintGrid(nearby, edges);
    const paving = buildSetbackMesh(edges, x - extent, y - extent, x + extent, y + extent, 2.8, context);
    const mesh = { vertices: [], indices: Array.from(paving.indices) };
    for (let i = 0; i < paving.vertices.length; i += 7) {
        const p = [paving.vertices[i], paving.vertices[i + 1], paving.vertices[i + 2]];
        const n = [paving.vertices[i + 3], paving.vertices[i + 4], paving.vertices[i + 5]];
        addVertex(mesh.vertices, p, n, CONCRETE, paving.vertices[i + 6]);
    }
    if (decoration) {
        const segments = curbSegments(paving);
        const distanceToScene = segment => Math.hypot(
            segment.x + segment.dx * segment.length * 0.5 - x,
            segment.y + segment.dy * segment.length * 0.5 - y,
        );
        segments.sort((a, b) => distanceToScene(a) - distanceToScene(b));
        const occupied = [];
        const reserve = (px, py, r) => {
            if (occupied.some(([ox, oy, other]) => Math.hypot(px - ox, py - oy) < r + other)) return false;
            occupied.push([px, py, r]);
            return true;
        };
        const trees = [], cars = [];
        let fixtures = 0;
        for (const segment of segments) {
            // Offset the samples by the world-space position so adjoining
            // curb sections use the same spacing even as the patch recenters.
            const stride = 7;
            const phase = segment.x * segment.dx + segment.y * segment.dy;
            const start = stride * Math.ceil((phase + 2) / stride) - phase;
            for (let along = start; along <= segment.length - 2; along += stride) {
                const [px, py] = point(segment, along, -.82);
                if (Math.hypot(px - x, py - y) > extent - 5) continue;
                const seed = seedAt(px, py);
                const choice = random(seed, 13);
                if (choice < .58 && trees.length < 64 && clear(px, py, 1.52) && reserve(px, py, 2.4)) {
                    trees.push({ segment, along, seed, x: px, y: py });
                } else if (choice >= .58 && choice < .78 && fixtures < 36 && clear(px, py, 1.4)
                    && reserve(px, py, 2)) {
                    if (choice < .72) lamp(mesh, segment, along);
                    else racks(mesh, segment, along);
                    fixtures++;
                }
                const width = crossingWidth(segment, along, segments);
                if (!Number.isFinite(width)) continue;
                const roadClear = [.24, .5, .76].every(fraction => {
                    const [roadX, roadY] = point(segment, along, width * fraction);
                    return clear(roadX, roadY, 1.2);
                });
                if (!roadClear) continue;
                const [drainX, drainY] = point(segment, along, .4);
                if (random(seed, 8) < .34 && clear(drainX, drainY, .6)) {
                    stormDrain(mesh, segment, along);
                }
                const [carX, carY] = point(segment, along, 1.21);
                if (width > 8.8 && cars.length < 16 && random(seed, 7) < .27 && clear(carX, carY, 2.4)
                    && reserve(carX, carY, 2.65)) {
                    cars.push({ segment, along, seed, x: carX, y: carY });
                }
                // A quiet faded centerline only for wide, parallel frontages.
                if (width > 11 && (segment.dx > .04 || (segment.dx >= -.04 && segment.dy > 0))) {
                    plate(mesh, segment, along, width / 2, 2.3, .105, .012, PAINT, 1);
                }
            }
        }
        const distance = ({ x, y }) => Math.hypot(x - propDetailOrigin[0], y - propDetailOrigin[1]);
        trees.sort((a, b) => distance(a) - distance(b));
        cars.sort((a, b) => distance(a) - distance(b));
        trees.forEach((placement, i) => {
            const { segment, along, seed } = placement;
            tree(mesh, segment, along, seed, nearProps && i < 8 && distance(placement) < 55);
        });
        cars.forEach((placement, i) => {
            const { segment, along, seed } = placement;
            const build = nearProps && i < 6 && distance(placement) < 65 ? detailedCar : car;
            build(mesh, segment, along, 1.21, seed);
        });
    }
    return { vertices: new Float32Array(mesh.vertices), indices: new Uint32Array(mesh.indices) };
}
