import { generateSurfaceMaps } from "./surface-maps.js";

const maps = generateSurfaceMaps();
self.postMessage(maps, maps.flat().map(level => level.buffer));
self.close();
