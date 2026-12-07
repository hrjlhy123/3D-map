import { createRoadMixer } from "./road-mix.js";

let mix, tiles, density;
self.onmessage = ({ data }) => {
    if (data.tiles) {
        tiles = data.tiles;
        return;
    }
    const { key, x, y, pixels, size, count, buffers } = data;
    if (pixels !== density) {
        mix = createRoadMixer(tiles, pixels);
        density = pixels;
    }
    const layers = mix(x, y, size, count, buffers);
    self.postMessage({ key, layers }, layers.map(layer => layer.buffer));
};
