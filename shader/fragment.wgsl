struct FSIn {
    @builtin(position) position: vec4f,
    @location(0) normal: vec3<f32>,
    @location(1) @interpolate(flat) id: u32,
    @location(2) wallU: f32,
    @location(3) worldPoint: vec3f,
};

struct Interaction {
    id_hover: u32,
    id_selected: u32,
    _pad0: u32,
    _pad1: u32,
};

@group(0) @binding(2) var<uniform> interaction: Interaction;

@fragment
fn fragmentMain(input: FSIn) -> @location(0) vec4<f32> {
    return shadeBuilding(input, normalize(input.normal));
}

@fragment
fn compactFragment(input: FSIn) -> @location(0) vec4f {
    // Screen Y points down. The reversed cross product faces the viewer.
    let face = cross(dpdy(input.worldPoint), dpdx(input.worldPoint));
    return shadeBuilding(input, normalize(face));
}

fn shadeBuilding(input: FSIn, n: vec3f) -> vec4f {
    let sun = dot(n, normalize(vec3<f32>(-0.7, -0.55, 0.85)));
    let skylight = smoothstep(-0.78, 0.82, sun);
    let roof = smoothstep(0.5, 0.95, n.z);

    // Elevation is in local metres. Cool shadows at the foot of the walls
    // separate the facades from brighter roofs without another geometry pass.
    let height = smoothstep(0.0, 42.0, input.worldPoint.z);
    let base = smoothstep(0.0, 9.0, input.worldPoint.z);
    let wall = mix(vec3<f32>(0.18, 0.32, 0.49), vec3<f32>(0.45, 0.66, 0.83), skylight);
    let top = mix(vec3<f32>(0.43, 0.65, 0.86), vec3<f32>(0.64, 0.83, 0.96), height);
    var color = mix(wall * (0.81 + 0.19 * base + 0.08 * height), top, roof);

    let pickId = input.id & 0x07ffffffu;
    let selected = interaction.id_selected != 0u && pickId == interaction.id_selected;
    let hovered = interaction.id_hover != 0u && pickId == interaction.id_hover;
    if (selected || hovered) {
        let accent = select(vec3<f32>(1.0, 0.66, 0.32), vec3<f32>(0.14, 0.79, 0.62), selected);
        color = accent * mix(0.55 + 0.31 * skylight + 0.08 * base, 1.0, roof);
    }
    color *= wallRelief(input.worldPoint, n, input.wallU, i32(input.id >> 27u));
    let occlusion = facadeShadow(input.worldPoint, n, sun, input.position.w);
    color *= 1. - .26 * occlusion;
    return vec4<f32>(color, 1.0);
}
