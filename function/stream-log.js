export function percentile(values, p) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.ceil(sorted.length * p) - 1];
}

export function csv(record) {
    const quote = value => '"' + String(value == null ? "" :
        typeof value === "object" ? JSON.stringify(value) : value).replaceAll('"', '""') + '"';
    return Object.keys(record).map(quote).join(",") + "\r\n" +
        Object.values(record).map(quote).join(",") + "\r\n";
}

export function startLog(options, request, renderer, canvas) {
    if (!options.request.trace) return null;
    const log = {
        request, renderer, upload: renderer === "classic" ? options.upload : "mapped",
        date: new Date().toISOString(), browser: navigator.userAgent,
        screen: [canvas.width, canvas.height], batches: [], receivedIds: [], uploadedIds: [],
        frames: [], gpu: [], uploadMs: 0, decodeMs: 0, firstFrameMs: null, completeFrameMs: null,
        server: null, limit: null, memory: null,
    };
    const button = document.getElementById("downloadStreamLog");
    button.hidden = true;
    button.onclick = null;
    const time = performance.now();
    let finalized = false;
    const elapsed = () => performance.now() - time;
    function publish() {
        const frames = log.submittedFrames ?? log.frames;
        const intervals = frames.map((frame, i) => i ? frame.at - frames[i - 1].at : 0).slice(1);
        log.frameP50 = percentile(intervals, .5);
        log.frameP95 = percentile(intervals, .95);
        log.firstBatchMs = log.batches[0]?.arrivalMs ?? null;
        log.payloadBytes = log.batches.reduce((sum, batch) => sum + batch.bytes, 0);
        log.memory = { ...log.memory, jsHeapBytes: performance.memory?.usedJSHeapSize ?? null };
        const expected = log.server?.matchedIds;
        const missing = (source, target) => {
            const present = new Set(target);
            return source.filter(id => !present.has(id));
        };
        if (expected) {
            const failed = new Set(log.server.failedIds);
            const sent = expected.filter(id => !failed.has(id));
            log.missingTransfer = missing(sent, log.receivedIds);
            log.extraTransfer = missing(log.receivedIds, sent);
        }
        log.missingUpload = missing(log.receivedIds, log.uploadedIds);
        log.notSubmitted = missing(log.uploadedIds, log.submittedIds ?? []);
        window.lastStreamLog = log;
        button.hidden = false;
        button.onclick = () => {
            const format = options.format;
            const data = format === "csv" ? csv(log) : JSON.stringify(log);
            const link = document.createElement("a");
            link.href = URL.createObjectURL(new Blob([data], { type: format === "csv" ? "text/csv" : "application/json" }));
            link.download = request.city + "-" + request.requestId + "." + format;
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        };
        window.dispatchEvent(new CustomEvent("map:stream-log", { detail: log }));
    }
    return {
        log, elapsed,
        batch(message, arrivalMs, decodeMs, bytes) {
            log.batches.push({ arrivalMs, decodeMs, bytes, count: message.features.length });
            log.decodeMs += decodeMs;
            for (const feature of message.features) log.receivedIds.push(feature.id?.osm ?? null);
        },
        frame(count, done, gpu, memory) {
            if (finalized || !count) return;
            const at = elapsed();
            log.firstFrameMs ??= at;
            log.frames.push({ at, count });
            if (gpu && log.gpu.at(-1) !== gpu) log.gpu.push(gpu);
            if (!done) return;
            finalized = true;
            log.completeFrameMs = at;
            log.memory = memory;
            setTimeout(publish, 0);
        },
    };
}
