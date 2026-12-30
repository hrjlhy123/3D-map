// Replay the shader's column-major transforms in double precision for every
// uploaded roof triangle. Independent of button anchors, DOM and gl-matrix.
function multiply(m, [x, y, z, w]) {
    return [0, 1, 2, 3].map(i => m[i]*x + m[i+4]*y + m[i+8]*z + m[i+12]*w);
}
export function projectRoof(vertices, { world, view, projection }, viewport) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (let i = 0; i < vertices.length; i += 6) {
        if (vertices[i + 5] !== 1) continue;
        const position = [vertices[i], vertices[i + 1], vertices[i + 2], 1];
        const [x, y, z, w] = multiply(projection, multiply(view, multiply(world, position)));
        if (!(w > 0 && z >= 0 && z <= w)) throw Error("Invalid roof depth");
        const px = viewport.left + viewport.width * (1 + x / w) / 2;
        const py = viewport.top + viewport.height * (1 - y / w) / 2;
        left = Math.min(left, px);
        top = Math.min(top, py);
        right = Math.max(right, px);
        bottom = Math.max(bottom, py);
    }
    if (!(left < right && top < bottom)) throw Error("Missing or degenerate roof");
    return { x: (left + right)/2, y: (top + bottom)/2, width: right-left, height: bottom-top };
}

export function planPoints(targets, motion) {
    const horizontal = motion !== "rotate";
    return targets.flatMap(({target, x, y, width, height}, index) =>
        [0, -.4, .4].map(fraction => ({
            target, index, fraction, x: x + (horizontal ? width*fraction : 0),
            y: y + (horizontal ? 0 : height*fraction),
        })));
}
