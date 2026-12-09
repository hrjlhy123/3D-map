import { mat4, vec3 } from "../../node_modules/gl-matrix/esm/index.js";

const up = [0, 0, 1];

export function createNearSunCascade(sun, resolution) {
    const right = vec3.normalize(vec3.create(), vec3.cross(vec3.create(), up, sun));
    const lightUp = vec3.cross(vec3.create(), sun, right);
    const forward = vec3.create();
    const ray = vec3.create();
    const point = vec3.create();
    const center = vec3.create();
    const view = mat4.create();
    const projection = mat4.create();
    const matrix = mat4.create();
    let key;

    return function fit({ eye, target, inverseViewProjection }, end) {
        vec3.normalize(forward, vec3.subtract(forward, target, eye));
        let minX = Infinity, minY = Infinity, minDepth = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxDepth = -Infinity;
        for (const x of [-1, 1]) {
            for (const y of [-1, 1]) {
                vec3.transformMat4(ray, [x, y, 0.96], inverseViewProjection);
                vec3.subtract(ray, ray, eye);
                const cameraDepth = Math.max(0.01, vec3.dot(ray, forward));
                for (const distance of [0.35, end + 2]) {
                    vec3.scaleAndAdd(point, eye, ray, distance / cameraDepth);
                    const lx = vec3.dot(point, right);
                    const ly = vec3.dot(point, lightUp);
                    const depth = vec3.dot(point, sun);
                    minX = Math.min(minX, lx); maxX = Math.max(maxX, lx);
                    minY = Math.min(minY, ly); maxY = Math.max(maxY, ly);
                    minDepth = Math.min(minDepth, depth); maxDepth = Math.max(maxDepth, depth);
                }
            }
        }
        const extent = Math.ceil(Math.max(maxX - minX, maxY - minY) / 8) * 4 + 3;
        const texel = extent * 2 / resolution;
        const cell = Math.ceil(0.72 / texel) * texel;
        const lx = Math.round((minX + maxX) * 0.5 / cell) * cell;
        const ly = Math.round((minY + maxY) * 0.5 / cell) * cell;
        const z = Math.round((minDepth + maxDepth) * 0.125) * 4;
        const nextKey = `${extent}:${lx}:${ly}:${z}`;
        if (nextKey !== key) {
            vec3.scale(center, right, lx);
            vec3.scaleAndAdd(center, center, lightUp, ly);
            vec3.scaleAndAdd(center, center, sun, z);
            const lightPosition = vec3.scaleAndAdd(vec3.create(), center, sun, 128);
            // Keep upstream casters in front of the receiver slice.
            mat4.lookAt(view, lightPosition, center, up);
            mat4.orthoZO(projection, -extent, extent, -extent, extent, 0.5, 232);
            mat4.multiply(matrix, projection, view);
            key = nextKey;
        }
        return { matrix, key, x: center[0], y: center[1], extent };
    };
}
