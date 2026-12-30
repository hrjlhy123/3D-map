struct Camera {
    proj: mat4x4<f32>,
    view: mat4x4<f32>,
};

@group(0) @binding(0) var<uniform> camera : Camera;

struct World {
    m: mat4x4<f32>,
};

@group(0) @binding(1) var<storage, read> world : World;

struct VSIn {
    @location(0) position : vec3<f32>,
    @location(1) normal : vec3<f32>,
    @location(2) id: u32,
};

struct VSOut {
    @invariant @builtin(position) clipPos : vec4<f32>,
    @location(0) normal : vec3<f32>,
    @location(1) @interpolate(flat) id: u32,
    @location(2) wallU: f32,
    @location(3) worldPoint: vec3f,
};

@vertex
fn vertexMain(input: VSIn) -> VSOut {
    var out: VSOut;

    let wp = world.m * vec4<f32>(input.position, 1.0);
    out.clipPos = camera.proj * camera.view *wp;

    let normalMat = mat3x3<f32>(
        world.m[0].xyz,
        world.m[1].xyz,
        world.m[2].xyz
    );
    let wall = input.normal.z >= 2.;
    let normal = vec3f(input.normal.xy, select(input.normal.z, 0., wall));
    out.normal = normalize(normalMat * normal);
    out.id = input.id;
    out.wallU = select(0., input.normal.z - 2., wall);
    out.worldPoint = wp.xyz;

    return out;
}

// Shared corner pairs store wall texture distance in the fourth float.
// The face normal is reconstructed from worldPoint in compactFragment.
@vertex
fn compactMain(@location(0) position: vec3f, @location(1) wallU: f32, @location(2) id: u32) -> VSOut {
    var out: VSOut;
    let wp = world.m * vec4f(position, 1.);
    out.clipPos = camera.proj * camera.view * wp;
    out.id = id;
    out.wallU = wallU;
    out.worldPoint = wp.xyz;
    return out;
}
