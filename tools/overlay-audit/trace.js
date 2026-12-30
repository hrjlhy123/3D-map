import { scene, scales, trajectory } from "./config.js";
import { planPoints } from "./reference.js";

export function exercises({ buttons, cover, sample, targets, step, frames, settled, log }) {
    let attempt, journey, moving = false;
    function configure(scale, covered) {
        for (const button of buttons.values()) button.style.setProperty("--size", scale);
        cover.hidden = !covered;
    }
    function surface(node) {
        const button = node?.closest("button[data-osm]");
        return { actual: button?.dataset.osm ?? null,
            surface: node === cover ? "cover" : button ? "building" : node?.localName ?? "outside" };
    }
    function geometry(plan) {
        const button = buttons.get(plan.target);
        if (!button || button.hidden) return { missing: true, dx: null, dy: null, distance: null };
        const rect = button.getBoundingClientRect(), style = getComputedStyle(button);
        const dx = rect.left + rect.width/2 - plan.x, dy = rect.top + rect.height/2 - plan.y;
        return { dx, dy, distance: Math.hypot(dx, dy), width: rect.width, height: rect.height,
            transform: style.transform, visibility: style.visibility, pointerEvents: style.pointerEvents,
            tabIndex: button.tabIndex, ariaHidden: button.getAttribute("aria-hidden") };
    }
    async function timing(delta) {
        const [initial, ...commands] = trajectory(delta, "timing");
        await step(initial);
        const steps = [];
        for (const warmup of [true, false]) {
            for (const pose of commands) steps.push({ ...await step(pose, !warmup), warmup });
        }
        return steps;
    }
    async function trace(delta) {
        const samples = [], steps = [];
        function inspect(state) {
            const step = steps.length;
            const models = targets(), points = planPoints(models, state.motion);
            steps.push({ ...state, targets: models });
            for (const scale of scales) {
                configure(scale, false);
                const boxes = models.map(geometry);
                for (const covered of [false, true]) {
                    cover.hidden = !covered;
                    for (const p of points) {
                        const hit = surface(document.elementFromPoint(p.x, p.y));
                        samples.push({ step, scale, covered, ...p, ...hit, ...boxes[p.index], ...sample() });
                    }
                }
            }
            configure(1, false);
        }
        let last;
        for (const pose of trajectory(delta, "geometry")) {
            last = await step(pose);
            if (!pose.i) await frames();
            inspect({ ...last, ...sample() });
        }
        await frames();
        inspect({ ...last, ...sample(), stage: "recovery", motion: "rest", command: 0, intervalMs: null });
        return { steps, samples, width: scene.button[0], height: scene.button[1], recovered: settled() };
    }

    // CDP performs an independent mouse press/release. Never correct or retry.
    addEventListener("pointerdown", event => {
        if (!attempt || attempt.down) return;
        const model = targets()[0];
        const { actual, surface: layer } = surface(event.target);
        attempt.down = { ...sample(), moving, point: model, ...geometry(model) };
        Object.assign(attempt, { hit: actual, surface: layer, eventX: event.clientX, eventY: event.clientY,
            inputAt: event.timeStamp, trusted: event.isTrusted });
        log("input", attempt.down.version, { ...attempt.down, hit: actual, inputAt: event.timeStamp });
    }, true);
    function activated(id, t) {
        if (!attempt?.down) return;
        attempt.actual = id;
        attempt.responseMs = t - attempt.inputAt;
        log("activation", sample().version, { target: attempt.target, actual: id }, t);
    }
    async function arm(delta, scale, covered, motion) {
        if (attempt) throw Error("Overlapping input");
        configure(scale, covered);
        const [initial, ...commands] = trajectory(delta, "inputs");
        await step(motion ? initial : trajectory(delta, "geometry")[0]);
        await frames();
        if (!settled()) throw Error("Unsettled input start");
        function plan() {
            const point = { ...targets()[0], version: sample().version };
            attempt = { scale, covered, target: point.target, x: point.x, y: point.y, plan: point,
                actual: null, responseMs: null, down: null, motion };
            return point;
        }
        if (!motion) return plan();
        let release;
        const planned = new Promise(resolve => { release = resolve; });
        moving = true;
        journey = (async () => {
            for (const pose of commands) {
                await step(pose);
                if (pose.i === 6) release(plan());
            }
            moving = false;
        })();
        return planned;
    }
    async function collect() {
        await journey;
        await frames();
        const { down, plan, motion } = attempt;
        const result = { ...attempt, version: down?.version, domVersion: down?.domVersion,
            versionGap: down?.versionGap, stateLagMs: down?.stateLagMs,
            stage: !motion ? "click-rest" : down?.moving ? "click-moving" : "click-late",
            versionsToDown: down ? down.version - plan.version : null,
            selectedBuilding: window.selectedBuilding?.osmId ?? null, recovered: settled() };
        attempt = journey = null;
        return result;
    }
    return { trace, timing, arm, collect, activated, configure };
}
