struct PavingCamera {
    proj: mat4x4f,
    view: mat4x4f,
};
@group(0) @binding(0) var<uniform> camera: PavingCamera;
@group(2) @binding(2) var<uniform> pavingEye: vec4f;

struct PavingVertex {
    @builtin(position) position: vec4f,
    @location(0) point: vec3f,
    @location(1) normal: vec3f,
    @location(2) @interpolate(flat) part: f32,
};

@vertex
fn pavingVertex(@location(0) point: vec3f, @location(1) normal: vec3f,
                @location(2) part: f32) -> PavingVertex {
    return PavingVertex(camera.proj * camera.view * vec4f(point, 1.), point, normal, part);
}

@fragment
fn pavingColor(input: PavingVertex) -> @location(0) vec4f {
    let dx = dpdx(input.point.xy);
    let dy = dpdy(input.point.xy);
    let distanceXY = distance(input.point.xy, pavingEye.xy);
    let alpha = (1. - smoothstep(40., 62., distanceXY)) * (1. - smoothstep(45., 96., pavingEye.z));
    if (alpha < .001) { discard; }
    var color: vec3f;
    if (input.part == 0.) {
        color = pavingMaterial(input.point, pavingEye.xyz, pavingEye.w, dx, dy);
    } else {
        // A pale cap and bevel catch light above the darker vertical riser.
        let n = normalize(input.normal);
        let light = max(0., dot(n, normalize(vec3f(-.7, -.55, .85))));
        let foot = smoothstep(0., .065, input.point.z);
        let tone = .46 + .21 * light + .21 * n.z + .16 * foot;
        color = vec3f(.755, .799, .85) * tone;
    }
    color *= 1. - .24 * buildingShadow(input.point);
    return vec4f(color * alpha, alpha);
}
