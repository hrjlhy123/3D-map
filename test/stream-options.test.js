import test from "node:test";
import assert from "node:assert/strict";
import { batchOptions, streamOptions, flushReason } from "../function/stream-options.js";
import { geometryWriter } from "../function/geometry-upload.js";
import { percentile, csv } from "../function/stream-log.js";
import { BuildingDrawRanges } from "../function/building-draw-ranges.js";

test("defaults and size/elapsed thresholds preserve first and subsequent batches", () => {
    const settings = batchOptions();
    assert.deepEqual(settings, { first: 64, batch: 512, flushMs: 60 });
    assert.equal(flushReason(settings, 0, 63, 59), null);
    assert.equal(flushReason(settings, 0, 64, 1), "size");
    assert.equal(flushReason(settings, 64, 511, 60), "elapsed");
    assert.equal(flushReason(settings, 64, 512, 2), "size");
    const trial = streamOptions(new URLSearchParams("first=128&batch=2048&flushMs=5&log=json&upload=append"));
    assert.equal(trial.request.trace, true);
    assert.equal(flushReason(trial.request, 0, 127, 5), "elapsed");
    assert.equal(flushReason(trial.request, 128, 2048, 4), "size");
    assert.equal(streamOptions(new URLSearchParams()).request.trace, false);
    for (const batch of [0, 2049, -1, 1.4, "512"]) assert.throws(() => batchOptions({ batch }));
});

test("all uploads preserve the same byte prefix and offsets across flushes", () => {
    for (const mode of ["scatter", "append", "rewrite"]) {
        const buffer = new Uint8Array(12);
        const writer = geometryWriter(mode, (_, offset, data) => buffer.set(data, offset));
        const source = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
        writer.add("indices", 0, source.subarray(0, 4));
        writer.add("indices", 4, source.subarray(4, 8));
        writer.flush();
        writer.add("indices", 8, source.subarray(8));
        writer.flush();
        assert.deepEqual(buffer, source);
        assert.equal(writer.stats.bytes, mode === "rewrite" ? 20 : 12);
        assert.equal(writer.stats.calls, mode === "scatter" ? 3 : 2);
    }
});

test("CSV preserves IDs and quotes, percentiles use nearest rank", () => {
    assert.equal(csv({ ids: ["a,b"], t: 3 }), '"ids","t"\r\n"[""a,b""]","3"\r\n');
    assert.equal(percentile([], .5), null);
    assert.equal(percentile([5, 1, 2, 3, 4], .95), 5);
    assert.equal(percentile([5, 1, 2, 3, 4], .5), 3);
});

test("draw inclusion requires a complete index range", () => {
    const draws = new BuildingDrawRanges();
    draws.add(null, 0, 6);
    assert.equal(draws.includes(0, 6), true);
    assert.equal(draws.includes(0, 9), false);
    assert.equal(draws.includes(0, 0), false);
});
