import * as h3 from "h3-js";
import { metersPerDegree } from "../cities.js";
import { selectTiles } from "./tile-query.js";

export const strategies = ["center", "overlap", "envelope", "grid", "grid-envelope", "strtree"];
export function extent(feature) {
    const g = feature.geometry;
    const polygons = g?.type === "MultiPolygon" ? g.coordinates : g?.type === "Polygon" ? [g.coordinates] : [];
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [ring] of polygons) {
        if (!Array.isArray(ring)) return null;
        for (const point of ring) {
            if (!Number.isFinite(point?.[0]) || !Number.isFinite(point?.[1])) return null;
            b[0] = Math.min(b[0], point[0]);
            b[1] = Math.min(b[1], point[1]);
            b[2] = Math.max(b[2], point[0]);
            b[3] = Math.max(b[3], point[1]);
        }
    }
    return b.every(Number.isFinite) ? b : null;
}

export function intersects(a, b) {
    return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export function boxOf(bbox) {
    return [bbox.minLon, bbox.minLat, bbox.maxLon, bbox.maxLat];
}

function expand(box, b) {
    box[0] = Math.min(box[0], b[0]);
    box[1] = Math.min(box[1], b[1]);
    box[2] = Math.max(box[2], b[2]);
    box[3] = Math.max(box[3], b[3]);
}

export function gridSpec(city, res, phase = [0, 0]) {
    const [x, y] = city.center;
    const [mx, my] = metersPerDegree(y);
    const ring = h3.cellToBoundary(h3.latLngToCell(y, x, res), true);
    let area = 0;
    for (let i = 1; i < ring.length; i++) {
        const [a, b] = ring[i - 1], [c, d] = ring[i];
        area += (a - x) * (d - y) - (c - x) * (b - y);
    }
    const side = Math.sqrt(Math.abs(area * mx * my / 2));
    const dx = side / mx, dy = side / my;
    const left = x + phase[0] * dx, bottom = y + phase[1] * dy;
    return {
        side, phase,
        cell(lon, lat) {
            return [Math.floor((lon - left) / dx), Math.floor((lat - bottom) / dy)];
        },
        bounds(i, j) {
            return [left + i * dx, bottom + j * dy, left + (i + 1) * dx, bottom + (j + 1) * dy];
        },
    };
}

// Sort-Tile-Recursive bulk loading, with bounded fanout at each level.
export function strTree(entries, capacity = 16) {
    if (!Number.isInteger(capacity) || capacity < 2) throw new RangeError("Invalid STR fanout");
    let nodes = [...entries];
    const byAxis = axis => (a, b) => a.box[axis] + a.box[axis + 2] - b.box[axis] - b.box[axis + 2];
    while (nodes.length > 1) {
        const parent = [];
        const size = capacity * Math.ceil(Math.sqrt(Math.ceil(nodes.length / capacity)));
        nodes.sort(byAxis(0));
        for (let start = 0; start < nodes.length; start += size) {
            const slice = nodes.slice(start, start + size).sort(byAxis(1));
            for (let i = 0; i < slice.length; i += capacity) {
                const children = slice.slice(i, i + capacity);
                const box = [...children[0].box];
                for (const child of children) expand(box, child.box);
                parent.push({ box, children });
            }
        }
        nodes = parent;
    }
    return function query(box) {
        const result = [], stack = nodes.slice();
        while (stack.length) {
            const node = stack.pop();
            if (!intersects(node.box, box)) continue;
            if (node.children) stack.push(...node.children);
            else result.push(node);
        }
        return result;
    };
}

export function makeIndex(city, strategy, res, phase = [0, 0]) {
    if (!strategies.includes(strategy) || ![7, 8].includes(res)) throw new RangeError("Invalid spatial index");
    const groups = new Map();
    const grid = strategy.startsWith("grid") ? gridSpec(city, res, phase) : null;
    const entries = [];
    let tree;
    function add(box, file, row) {
        if (strategy === "strtree") {
            entries.push({ box, file, row });
            return;
        }
        const x = (box[0] + box[2]) / 2, y = (box[1] + box[3]) / 2;
        const ij = grid?.cell(x, y);
        const key = ij ? ij.join(",") : res === 7 ? file : h3.latLngToCell(y, x, res);
        let group = groups.get(key);
        if (!group) {
            group = { key, box: [...box], cell: ij && grid.bounds(...ij), rows: new Map() };
            groups.set(key, group);
        }
        expand(group.box, box);
        if (!group.rows.has(file)) group.rows.set(file, []);
        group.rows.get(file).push(row);
    }
    function select(bbox) {
        const box = boxOf(bbox);
        const selected = new Map();
        function include(file, rows) {
            if (!selected.has(file)) selected.set(file, new Set());
            const list = selected.get(file);
            for (const row of rows) list.add(row);
        }
        if (strategy === "strtree") {
            tree ??= strTree(entries);
            for (const item of tree(box)) include(item.file, [item.row]);
            return selected;
        }
        const keys = strategy === "center" || strategy === "overlap"
            ? new Set(selectTiles(bbox, res, strategy === "overlap")) : null;
        for (const group of groups.values()) {
            if (keys ? !keys.has(group.key) : !intersects(strategy === "grid" ? group.cell : group.box, box)) continue;
            for (const [file, rows] of group.rows) include(file, rows);
        }
        return selected;
    }
    return { add, select, grid };
}
