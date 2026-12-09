const queryCount = 32;

export function createGpuTimings(device) {
    if (!device.features.has("timestamp-query")) return null;
    const querySet = device.createQuerySet({ type: "timestamp", count: queryCount });
    const size = queryCount * 8;
    const resolve = device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    const readback = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    let busy = false;
    let frames = 0;
    let latest = null;
    let lastProfile = "";

    function begin(encoder, profile) {
        if (busy || (profile === lastProfile && ++frames % 8 !== 0)) return null;
        lastProfile = profile;
        const labels = [];
        return {
            stamp(label) {
                const index = labels.length * 2;
                labels.push(label);
                return { querySet, beginningOfPassWriteIndex: index, endOfPassWriteIndex: index + 1 };
            },
            resolve() {
                const count = labels.length * 2;
                encoder.resolveQuerySet(querySet, 0, count, resolve, 0);
                encoder.copyBufferToBuffer(resolve, 0, readback, 0, count * 8);
            },
            read() {
                busy = true;
                readback.mapAsync(GPUMapMode.READ).then(() => {
                    const data = new BigUint64Array(readback.getMappedRange());
                    const ms = (start, end) => Math.max(0, Number(data[end] - data[start])) / 1e6;
                    const measured = { total: ms(0, labels.length * 2 - 1) };
                    labels.forEach((label, i) => {
                        measured[label] = (measured[label] ?? 0) + ms(i * 2, i * 2 + 1);
                    });
                    readback.unmap();
                    latest = measured;
                }).catch(() => {
                    // A destroyed device can reject an in-flight readback.
                }).finally(() => { busy = false; });
            },
        };
    }
    return { begin, get latest() { return latest; } };
}
