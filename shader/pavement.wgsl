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
    let dx = dpdx(input.point);
    let dy = dpdy(input.point);
    let distanceXY = distance(input.point.xy, pavingEye.xy);
    let alpha = (1. - smoothstep(40., 62., distanceXY)) * (1. - smoothstep(45., 96., pavingEye.z));
    if (alpha < .001) { discard; }
    var color: vec3f;
    if (input.part == 0.) {
        color = pavingMaterial(input.point, pavingEye.xyz, pavingEye.w, dx.xy, dy.xy);
    } else {
        // Tilt the projection onto the riser so its grit stays three-dimensional
        // around the curve, with dirt gathering at the bottom of the curb.
        let n = normalize(input.normal);
        let light = max(0., dot(n, PAVING_LIGHT));
        let rise = n.xy * 1.9;
        let grain = concreteGrain(input.point.xy + rise * input.point.z,
                                  dx.xy + rise * dx.z, dy.xy + rise * dy.z);
        let grime = (1. - smoothstep(.002, .047, input.point.z)) * (.17 - .66 * grain);
        let tone = .64 + .31 * light + .12 * n.z - grime;
        color = (vec3f(.71, .733, .76) + grain) * tone;
    }
    color *= 1. - .24 * buildingShadow(input.point);
    return vec4f(color * alpha, alpha);
}
