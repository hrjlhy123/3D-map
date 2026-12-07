struct Camera {
    proj: mat4x4<f32>,
    view: mat4x4<f32>,
};

@group(0) @binding(0) var colorTex: texture_2d<f32>;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var<uniform> camera: Camera;
@group(0) @binding(3) var linearSampler: sampler;

@vertex
fn compositeVertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
    let corners = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
    return vec4f(corners[i], 0, 1);
}

// Invert the WebGPU zero-to-one perspective projection, in metres.
fn eyeDepth(pixel: vec2i) -> f32 {
    let z = textureLoad(depthTex, pixel, 0);
    return camera.proj[3][2] / (z + camera.proj[2][2]);
}

@fragment
fn compositeMain(@builtin(position) pos: vec4f) -> @location(0) vec4f {
    let center = textureLoad(colorTex, vec2i(pos.xy), 0);
    let depth = eyeDepth(vec2i(pos.xy));
    let eyeHeight = -dot(camera.view[2].xyz, camera.view[3].xyz);
    let street = 1.0 - smoothstep(25.0, 62.0, eyeHeight);
    let blur = street * smoothstep(30.0, 105.0, depth);
    if (blur < 0.001) { return center; }

    let size = textureDimensions(colorTex);
    let invSize = 1.0 / vec2f(size);
    let radius = clamp(f32(size.y) / 840.0, 0.85, 1.8) * sqrt(blur);
    let offsets = array<vec2f, 4>(
        vec2f(1, 0.55), vec2f(-0.55, 1), vec2f(-1, -0.55), vec2f(0.55, -1)
    );
    // Keep nearby silhouettes sharp even against clear depth. Distant edges
    // can soften into the transparent sky. Filter premultiplied RGBA together.
    let focusDepth = min(depth, 115.0);
    var sum = center * 2.0;
    var weight = 2.0;
    for (var i = 0u; i < 4u; i++) {
        let p = pos.xy + offsets[i] * radius;
        let tapDepth = eyeDepth(clamp(vec2i(p), vec2i(0), vec2i(size) - vec2i(1)));
        let w = smoothstep(0.55 * focusDepth, 0.9 * focusDepth, tapDepth);
        sum += w * textureSampleLevel(colorTex, linearSampler, p * invSize, 0.0);
        weight += w;
    }
    return mix(center, sum / weight, blur);
}
