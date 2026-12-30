// One small paired desktop pilot. All coordinates and deltas are in CSS px unless noted.
export const strategies = ["sync", "priority", "delay-1", "delay-2", "delay-3"];
export const scales = [.7, 1, 1.3];
export const scene = {
    city: "seattle", dataset: "study", side: 900, snapshot: "261228",
    targets: ["4712941", "233322269"], seed: 271828,
    viewport: [1440, 900], dpr: 1, button: [44, 32], distance: 500,
};
export const passes = ["timing", "geometry", "inputs"];
export const cases = [12, 90];
const rest = { pan: 0, zoom: 500, angle: 0, width: 1440, height: 900 };
export function trajectory(delta, pass, seed = scene.seed) {
    if (!cases.includes(delta) || !passes.includes(pass)) throw Error("Unknown pilot case");
    // Seed controls the initial pan direction, never target selection or hit locations.
    const sign = ((Math.imul(seed, 1664525) + 1013904223) >>> 31) ? 1 : -1;
    const pose = (i, motion, value, command, stage) => ({ ...rest, ...value, i, motion, command, stage });
    const points = [];
    if (pass === "geometry") {
        const out = [{ ...rest }];
        for (let i = 1; i <= 10; i++) {
            const prior = out.at(-1);
            const move = i <= 4 ? { motion: "pan", pan: sign * i * delta }
                : i <= 6 ? { motion: "zoom", zoom: rest.zoom + (i - 4) * delta }
                : i <= 8 ? { motion: "rotate", angle: (i - 6) * (delta === 90 ? 15 : 7.5) }
                : { motion: "resize", width: rest.width - (i - 8) * (delta === 90 ? 80 : 16),
                    height: rest.height - (i - 8) * (delta === 90 ? 50 : 10) };
            out.push({ ...prior, ...move });
        }
        points.push(pose(0, "rest", {}, 0, "rest"));
        for (let i = 1; i <= 20; i++) {
            const advance = i <= 10, j = advance ? i : 20 - i;
            const { motion, ...value } = out[j];
            points.push(pose(i, advance ? motion : out[j + 1].motion, value,
                advance ? delta : -delta, advance ? "forward" : "reverse-input"));
        }
        return points;
    }
    const half = pass === "inputs" ? 7 : 6;
    for (let i = 0; i <= 2 * half; i++) {
        const forward = i <= half;
        const pan = sign * ((forward ? i : 2 * half - i) - half / 2) * delta;
        points.push(pose(i, "pan", { pan }, i === 0 ? 0 : forward ? delta : -delta,
            i === 0 ? "rest" : forward ? "forward" : "reverse-input"));
    }
    return points;
}
