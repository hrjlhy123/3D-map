export const defaults = Object.freeze({ first: 64, batch: 512, flushMs: 60 });

export function batchOptions(input = {}) {
    const settings = { ...defaults };
    for (const key of Object.keys(defaults)) {
        const value = input[key] ?? defaults[key];
        const limit = key === "flushMs" ? 10000 : 2048;
        if (!Number.isInteger(value) || value < 1 || value > limit) {
            throw new RangeError("Invalid " + key);
        }
        settings[key] = value;
    }
    return settings;
}

export function streamOptions(params) {
    const input = {};
    for (const key of Object.keys(defaults)) {
        if (params.has(key)) input[key] = Number(params.get(key));
    }
    const upload = params.get("upload") ?? "scatter";
    if (!["scatter", "append", "rewrite"].includes(upload)) throw new RangeError("Invalid upload");
    const format = params.get("log");
    const index = params.get("index");
    const res = Number(params.get("res") ?? 7);
    if (![7, 8].includes(res)) throw new RangeError("Invalid H3 resolution");
    return {
        upload, format,
        request: {
            ...batchOptions(input), res, index: index || undefined,
            coverage: params.get("coverage") === "classic" ? "classic" : "viewport",
            trace: ["json", "csv"].includes(format),
            exact: params.get("exact") === "1",
        },
    };
}

export function flushReason(settings, sent, count, elapsed) {
    if (count >= (sent ? settings.batch : settings.first)) return "size";
    if (elapsed >= settings.flushMs) return "elapsed";
    return null;
}
