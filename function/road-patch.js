import { createRoadMixer } from "./road-mix.js";

const SIZE = 8;
const DENSITY = [24, 32, 40, 48];
const HEIGHTS = [0, .003, .006];

// Only the visible grid is retained. Canvas pixels are generated once per
// entering square. CSS transforms the entire layer as a single plane.
export function roadGrid(eye, tier) {
    const pixels = DENSITY[tier];
    const count = Math.min(3, tier + 1);
    const left = Math.round(eye[0] / SIZE) * SIZE - 24;
    const top = Math.floor(eye[1] / SIZE) * SIZE + 40;
    const chunks = [];
    for (let x = left; x < left + 48; x += SIZE) {
        for (let y = top; y > top - 40; y -= SIZE) {
            const priority = (x + SIZE/2 - eye[0]) ** 2 + (y - SIZE/2 - eye[1] - 15) ** 2;
            chunks.push({ x, y, priority, key: [x, y].join(","), pixels, count, size: SIZE });
        }
    }
    chunks.sort((a,b) => a.priority - b.priority);
    return { left, top, pixels, count, chunks };
}

export function createRoadPatch(element, tiles) {
    const planes = HEIGHTS.map(() => {
        const plane = document.createElement("div");
        plane.className = "asphalt";
        element.append(plane);
        return plane;
    });
    let patch, pending, worker, mixer, density, fallback = false;
    let queue = [];
    const loaded = new Map();
    const spare = [];

    function paint({ key, layers }) {
        const chunk = pending;
        pending = null;
        if (patch && patch.pixels === chunk.pixels && patch.chunks.some(item => item.key === key)) {
            const group = loaded.get(key) ?? spare.pop() ?? [];
            const side = chunk.size * chunk.pixels;
            for (let i = 0; i < layers.length; i++) {
                const canvas = group[i] ??= document.createElement("canvas");
                if (canvas.width !== side || canvas.height !== side) canvas.width = canvas.height = side;
                canvas.getContext("2d").putImageData(new ImageData(layers[i], side), 0, 0);
                if (!canvas.parentNode) planes[i].append(canvas);
            }
            while (group.length > layers.length) group.pop().remove();
            loaded.set(key, group);
            place(chunk, group);
        }
        pump(layers);
    }

    function local() {
        fallback = true;
        worker?.terminate();
        worker = null;
        if (pending) queue.unshift(pending);
        pending = null;
        pump();
    }

    function pump(buffers) {
        if (pending || !queue.length) return;
        if (!worker && !fallback) {
            try {
                worker = new Worker(new URL("./road-worker.js", import.meta.url), { type: "module" });
                worker.onmessage = event => paint(event.data);
                worker.onerror = local;
                worker.postMessage({ tiles });
            } catch { local(); return; }
        }
        pending = queue.shift();
        if (worker) {
            worker.postMessage({ ...pending, buffers }, buffers?.map(layer => layer.buffer) ?? []);
        } else {
            // Worker restrictions should only change scheduling, not the texture.
            requestAnimationFrame(() => {
                const { key, x, y, size, count, pixels } = pending;
                if (density !== pixels) {
                    density = pixels;
                    mixer = createRoadMixer(tiles, pixels);
                }
                paint({ key, layers: mixer(x, y, size, count, buffers) });
            });
        }
    }

    function place(chunk, group) {
        for (const canvas of group) {
            canvas.style.left = (chunk.x - patch.left) * patch.pixels + "px";
            canvas.style.top = (patch.top - chunk.y) * patch.pixels + "px";
            canvas.style.width = canvas.style.height = SIZE * patch.pixels + "px";
        }
    }

    function refresh(eye, tier) {
        patch = roadGrid(eye, tier);
        const keep = new Set(patch.chunks.map(chunk => chunk.key));
        for (const [key, group] of loaded) {
            if (keep.has(key)) continue;
            loaded.delete(key);
            for (const canvas of group) canvas.remove();
            spare.push(group);
        }
        queue = [];
        for (const chunk of patch.chunks) {
            const group = loaded.get(chunk.key);
            // Keep the previous pixels scaled to the correct world extent
            // until the worker replaces them after a quality change.
            if (group) place(chunk, group);
            if (group?.[0].width === SIZE * patch.pixels) continue;
            if (pending?.key === chunk.key && pending.pixels === patch.pixels) continue;
            queue.push(chunk);
        }
        planes.forEach((plane, i) => {
            plane.hidden = i >= patch.count;
            plane.style.width = 48 * patch.pixels + "px";
            plane.style.height = 40 * patch.pixels + "px";
        });
        pump();
    }

    return function update(eye, tier, project) {
        if (eye[2] >= 52) {
            if (patch) {
                patch = null;
                queue = [];
                for (const plane of planes) plane.replaceChildren();
                loaded.clear();
                spare.length = 0;
            }
            return;
        }
        if (!patch || patch.pixels !== DENSITY[tier] ||
            patch.left !== Math.round(eye[0] / SIZE) * SIZE - 24 ||
            patch.top !== Math.floor(eye[1] / SIZE) * SIZE + 40) refresh(eye, tier);
        for (let i = 0; i < patch.count; i++) {
            project(planes[i], patch.left, patch.top, patch.pixels, HEIGHTS[i]);
        }
    };
}
