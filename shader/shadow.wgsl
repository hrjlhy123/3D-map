struct Camera {
    proj: mat4x4f,
    view: mat4x4f,
};
@group(0) @binding(0) var<uniform> camera: Camera;

// Depth-only pass. The tallest building is 60 m. Keep the depth range
// independent of the camera and reserve space above the highest roofs.
@vertex
fn shadowVertex(
    @builtin(vertex_index) vertex: u32,
    @location(0) bounds: vec4f,
    @location(1) height: f32
) -> @builtin(position) vec4f {
    // Only the roof and the two walls facing the fixed sun can win the
    // depth test. The opposite walls and bottom need no triangles.
    let quad = array<vec2f, 6>(
        vec2f(0,0), vec2f(1,0), vec2f(1,1),
        vec2f(0,0), vec2f(1,1), vec2f(0,1)
    );
    let uv = quad[vertex % 6u];
    let face = vertex / 6u;
    var corner = vec3f(uv, 1.);
    if (face == 1u) { corner = vec3f(0., uv.y, uv.x); }
    if (face == 2u) { corner = vec3f(uv.x, 0., uv.y); }
    let position = vec3f(mix(bounds.xy, bounds.zw, corner.xy), height * corner.z);
    return vec4f(shadowClipXY(shadowPlane(position)), 1. - position.z / 96., 1.);
}

struct ShadowGround {
    @builtin(position) position: vec4f,
    @location(0) point: vec3f,
};

@vertex
fn shadowGroundVertex(@builtin(vertex_index) i: u32) -> ShadowGround {
    let corners = array<vec2f, 6>(
        vec2f(-1,-1), vec2f(1,-1), vec2f(1,1),
        vec2f(-1,-1), vec2f(1,1), vec2f(-1,1)
    );
    let point = vec3f(shadowPatch.xy + corners[i] * shadowPatch.z, .005);
    return ShadowGround(camera.proj * camera.view * vec4f(point, 1.), point);
}

@fragment
fn shadowGroundColor(input: ShadowGround) -> @location(0) vec4f {
    let building = buildingShadow(input.point);
    // Preserve the CSS asphalt below the transparent WebGPU canvas.
    let alpha = .27 * building;
    return vec4f(vec3f(.105, .19, .31) * alpha, alpha);
}
