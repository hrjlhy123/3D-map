// Upper hemisphere of Kloofendal 48d Partly Cloudy (Pure Sky), converted to
// scene-linear RGB9E5. Poly Haven, Greg Zaal and Jarod Guest, CC0.
const skyWidth = 2048;
const skyHeight = 514;
const skyByteLength = skyWidth * skyHeight * 4;

async function loadSkyPixels() {
    const response = await fetch(new URL("../../img/mystery-sky-rgb9e5.gz", import.meta.url));
    if (!response.ok) throw new Error(`Unable to load Mystery HDR sky (${response.status}).`);
    const downloaded = await response.arrayBuffer();
    const header = new Uint8Array(downloaded, 0, Math.min(downloaded.byteLength, 2));
    const gzipped = header[0] === 0x1f && header[1] === 0x8b;
    const pixels = gzipped
        ? await new Response(new Blob([downloaded]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
        : downloaded;
    if (pixels.byteLength !== skyByteLength) throw new Error("Mystery HDR sky has an unexpected size.");
    return pixels;
}

export async function createMysterySkyTexture(device) {
    const pixels = await loadSkyPixels().catch(() => null);
    const width = pixels ? skyWidth : 1;
    const height = pixels ? skyHeight : 1;
    const texture = device.createTexture({
        label: "Mystery photographic HDR sky",
        size: [width, height],
        format: "rgb9e5ufloat",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    if (pixels) device.queue.writeTexture({ texture }, pixels, { bytesPerRow: width * 4 }, [width, height]);
    return {
        view: texture.createView(),
        sampler: device.createSampler({ addressModeU: "repeat", magFilter: "linear", minFilter: "linear" }),
        bytes: pixels ? skyByteLength : 4,
        ready: Boolean(pixels),
    };
}
