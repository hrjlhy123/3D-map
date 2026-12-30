// Each frame budget ends with a consistent prefix in all three GPU buffers.
export function geometryWriter(mode, write) {
    let streams = new Map();
    let bytes = 0;
    let calls = 0;
    function send(name, offset, data) {
        write(name, offset, data);
        calls++;
        bytes += data.byteLength;
    }
    function add(name, offset, data) {
        if (mode === "scatter") return send(name, offset, data);
        let stream = streams.get(name);
        if (!stream) {
            stream = { offset, end: offset, buffer: new Uint8Array(0) };
            streams.set(name, stream);
        }
        if (offset !== stream.end) throw new Error("Discontinuous geometry upload");
        const start = offset - stream.offset;
        const required = start + data.byteLength;
        if (stream.buffer.length < required) {
            const next = new Uint8Array(Math.max(required, stream.buffer.length * 2, 4096));
            next.set(stream.buffer);
            stream.buffer = next;
        }
        stream.buffer.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), start);
        stream.end += data.byteLength;
    }
    function flush() {
        for (const [name, stream] of streams) {
            if (stream.end === stream.offset) continue;
            send(name, stream.offset, stream.buffer.subarray(0, stream.end - stream.offset));
            if (mode === "append") stream.offset = stream.end;
        }
    }
    return {
        add, flush,
        get stats() {
            return { bytes, calls, stagingBytes: [...streams.values()].reduce((n, s) => n + s.buffer.length, 0) };
        },
        release() { streams.clear(); },
    };
}
