import { createRoadPatch } from "./road-patch.js";

const clamp = n => Math.max(0, Math.min(1, n));

// Convert east/north metres to a CSS plane with its local origin at the
// north-west corner. Use the same perspective divide as the mesh shader.
export function groundTransform(vp, x, y, width, height, pixels, z) {
    const origin = i => vp[i] * x + vp[i + 4] * y + vp[i + 8] * z + vp[i + 12];
    const screen = (u, v, w) => [width * .5 * (w + u), height * .5 * (w - v), 0, w];
    return [
        ...screen(vp[0] / pixels, vp[1] / pixels, vp[3] / pixels),
        ...screen(-vp[4] / pixels, -vp[5] / pixels, -vp[7] / pixels),
        0, 0, 1, 0,
        ...screen(origin(0), origin(1), origin(3)),
    ];
}

export function createGround(element, tiles) {
    const asphalt = createRoadPatch(element, tiles);
    return {
        update(eye, vp, width, height, tier) {
            element.style.opacity = clamp((145 - eye[2]) / 95);
            element.style.setProperty("--grain", clamp((34 - eye[2]) / 23));
            function project(plane, left, top, pixels, z) {
                const matrix = groundTransform(vp, left, top, width, height, pixels, z);
                plane.style.transform = "matrix3d(" + matrix.join(",") + ")";
            }
            asphalt(eye, tier, project);
        },
    };
}
