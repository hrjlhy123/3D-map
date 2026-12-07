struct Camera {
    proj: mat4x4<f32>,
    view: mat4x4<f32>,
};
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> world: mat4x4<f32>;
@group(0) @binding(2) var<uniform> interaction: vec4<u32>;

const ROOM_FLAG = 1u << 23u;

struct Facade {
    @invariant @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) @interpolate(flat) normal: vec3<f32>,
    @location(2) @interpolate(flat) params: vec4<f32>,
    @location(3) @interpolate(flat) face: u32,
    @location(4) elevation: f32,
    @location(5) roomRay: vec3f,
    @location(6) @interpolate(flat) paneSize: vec2f,
    @location(7) visibility: f32,
    @location(8) worldPoint: vec3f,
};

// Keep the outer limits inside the CPU guard bands in facades.js. The view
// is rigid, so the projection of its translation onto local up gives -eyeZ.
fn facadeDistanceScale(code: u32) -> f32 {
    return 1. - .25 * f32((code >> 6u) & 3u);
}

fn facadeVisibility(code: u32, eyePoint: vec3f) -> f32 {
    let layer = (code >> 4u) & 3u;
    let scale = facadeDistanceScale(code);
    let band = array<vec2f, 3>(vec2f(310,420), vec2f(205,290), vec2f(95,140))[layer];
    let distanceFade = smoothstep(band.x * scale, band.y * scale, length(eyePoint));
    let height = -dot(camera.view[3].xyz, camera.view[2].xyz);
    return (1. - distanceFade) * (1. - smoothstep(85. * scale, 120. * scale, height));
}

// Six counterclockwise quads in the (wall tangent, up, outward) basis.
const QUAD = array<vec2<f32>, 6>(
    vec2f(-1,-1), vec2f(1,-1), vec2f(1,1),
    vec2f(-1,-1), vec2f(1,1), vec2f(-1,1)
);
const NORMALS = array<vec3<f32>, 6>(
    vec3f(0,0,1), vec3f(0,0,-1), vec3f(1,0,0),
    vec3f(-1,0,0), vec3f(0,1,0), vec3f(0,-1,0)
);

@vertex
fn facadeVertex(
    @builtin(vertex_index) vertex: u32,
    @location(0) center: vec4<f32>,
    @location(1) span: vec4<f32>,
    @location(2) params: vec4<f32>
) -> Facade {
    let face = vertex / 6u;
    let n = NORMALS[face];
    let v = select(vec3f(0,1,0), vec3f(0,0,1), face >= 4u);
    let u = cross(v, n);
    let corner = QUAD[vertex % 6u];
    let local = (n + corner.x * u + corner.y * v) * vec3f(span.zw, center.w);
    let basis = mat3x3f(vec3f(span.xy, 0), vec3f(0,0,1), vec3f(span.y, -span.x, 0));
    // Louvre blades tilt out of the wall. Diagonal braces and arched trim
    // rotate in the plane of the facade. Position and normal share the basis.
    var axes = basis;
    let code = u32(params.y);
    let material = code & 15u;
    if (material >= 10u && material <= 12u) {
        let s = params.z;
        let c = sqrt(max(0., 1. - s * s));
        if (material == 10u) {
            axes = basis * mat3x3f(vec3f(1,0,0), vec3f(0,c,s), vec3f(0,-s,c));
        } else {
            axes = basis * mat3x3f(vec3f(c,s,0), vec3f(-s,c,0), vec3f(0,0,1));
        }
    }
    let point = center.xyz + axes * local;
    var out: Facade;
    let worldPoint = world * vec4f(point, 1);
    let eyePoint = camera.view * worldPoint;
    out.position = camera.proj * eyePoint;
    out.visibility = facadeVisibility(code, eyePoint.xyz);
    if ((u32(params.w) & ROOM_FLAG) != 0u && face == 0u) {
        // Undo the rigid view rotation on the eye-to-glass vector. Express
        // it in metres along the wall, up and into the room respectively.
        let ray = (vec4f(eyePoint.xyz, 0.) * camera.view * world).xyz * basis;
        out.roomRay = vec3f(ray.xy, -ray.z);
        out.paneSize = 2. * span.zw;
    }
    out.normal = axes * n;
    out.uv = corner * .5 + .5;
    out.params = params;
    out.face = face;
    out.elevation = point.z;
    out.worldPoint = worldPoint.xyz;
    return out;
}

// Preserve the opening through the arched head in both the ID and colour pass.
fn insideArch(input: Facade) -> bool {
    let p = vec2f(2. * input.uv.x - 1., input.uv.y);
    return (u32(input.params.y) & 15u) == 13u && (input.face == 5u ||
        (input.face <= 1u && dot(p, p) < 1.));
}

// Screen-door coverage keeps solid depth and the exact same silhouette on
// the one-pixel ID pass. A fixed pattern avoids flicker on stationary views.
fn hiddenFacade(input: Facade) -> bool {
    if (insideArch(input) || input.visibility <= 0.) { return true; }
    if (input.visibility >= 1.) { return false; }
    let cell = vec2u(input.position.xy) % vec2u(4u);
    let rank = array<u32, 16>(
         0u,  8u,  2u, 10u,
        12u,  4u, 14u,  6u,
         3u, 11u,  1u,  9u,
        15u,  7u, 13u,  5u
    )[cell.y * 4u + cell.x];
    return input.visibility * 16. < f32(rank) + .5;
}

@fragment
fn facadeId(input: Facade) -> @location(0) u32 {
    if (hiddenFacade(input)) { discard; }
    return u32(input.params.x);
}

fn windowLight(tone: f32) -> vec4f {
    if (tone >= 0.) { return vec4f(0.); }
    let choice = clamp((-tone - .12) / .88, 0., .99999) * 4.;
    let colors = array<vec3f, 4>(
        vec3f(1., .74, .46),  // amber
        vec3f(1., .91, .73),  // warm white
        vec3f(.97, .99, 1.),  // neutral white
        vec3f(.72, .86, 1.)   // cool white
    );
    return vec4f(colors[u32(choice)], .78 + .24 * fract(choice));
}

// Keep the same coating on distant panes, door inserts and glass railings.
// Lit rooms retain more of the lamp's colour through solar-control glazing.
fn glassTint(finish: u32, lit: bool) -> vec3f {
    if (finish == 2u) { return select(vec3f(.54,.66,.76), vec3f(.73,.78,.84), lit); }
    if (finish == 0u) { return vec3f(1.05,1.045,1.); }
    return vec3f(1.);
}

@fragment
fn facadeColor(input: Facade) -> @location(0) vec4<f32> {
    let pixel = fwidth(input.uv);
    if (hiddenFacade(input)) { discard; }
    let id = u32(input.params.x);
    let code = u32(input.params.y);
    let material = code & 15u;
    let finish = (code >> 8u) & 3u;
    let tone = input.params.z;
    let packed = u32(input.params.w);
    let style = f32(packed & 7u);
    let uv = input.uv;
    let daylight = dot(input.normal, normalize(vec3f(-.7,-.55,.85)));
    let light = .65 + .34 * daylight + .09 * max(input.normal.z, 0.);
    var color = vec3f(.66,.78,.89) * light;
    switch material {
        case 0u: {
            // Blue glazing with a sky gradient, interior blind and
            // ambient occlusion immediately under the projecting lintel.
            let horizon = smoothstep(.26, .82, uv.y + .11 * uv.x + .12 * tone);
            let cool = style == 1. || style == 4.;
            let sky = mix(vec3f(.13,.25,.38), select(vec3f(.56,.72,.90), vec3f(.43,.78,.86), cool), horizon);
            color = sky * (.72 + .36 * tone + .12 * daylight);
            let lamp = windowLight(tone);
            if (tone < 0.) {
                let curtain = 1. - .18 * smoothstep(.31,.43,abs(uv.x - .5));
                color = lamp.rgb * lamp.a * curtain * (.83 + .20 * uv.y);
            }
            let tint = glassTint(finish, tone < 0.);
            color *= tint;
            if ((packed & ROOM_FLAG) != 0u && input.face == 0u) {
                color = roomGlass(color, uv, input.roomRay, input.paneSize, pixel, packed, lamp, facadeDistanceScale(code), finish);
            }
            if (tone > .82) {
                let blind = smoothstep(.65, .68, uv.y + (tone - .82) * 2.2);
                color = mix(color, vec3f(.74,.81,.85) * tint, blind * .76);
            }
            let edge = min(uv, vec2f(1) - uv);
            let frame = smoothstep(.02,.045,min(edge.x, edge.y));
            let reveal = smoothstep(.0,.17,edge.x) * smoothstep(.0,.23,1. - uv.y);
            color *= .69 + .31 * reveal;
            color = mix(vec3f(.105,.20,.30), color, frame);
            if (input.face != 0u) { color = vec3f(.095,.19,.29); }
        }
        case 1u: {
            color = select(vec3f(.76,.85,.93), vec3f(.84,.87,.86), style == 2.) * light;
        }
        case 2u: { color = select(vec3f(.19,.32,.45), vec3f(.13,.22,.3), style == 3.) * light; }
        case 3u: { color = select(vec3f(.54,.69,.83), vec3f(.77,.86,.92), style == 4.) * light; }
        case 4u: { color = vec3f(.93,.73,.43) * (.85 + .25 * daylight); }
        case 6u: {
            // Contact shadow at the wall, a rounded outer lip and recessed joints.
            let tile = fract(uv.x * tone);
            let seam = min(tile, 1. - tile);
            let aa = max(.001, pixel.x * tone);
            let groove = (1. - smoothstep(.004-aa, .009+aa, seam)) * (1. - smoothstep(.025,.08,aa));
            let contact = .61 + .36 * smoothstep(.04,.68,uv.y);
            let lip = smoothstep(.85,.94,uv.y) - 1.9 * smoothstep(.96,1.,uv.y);
            color = vec3f(.74,.8,.86) * (contact + .09 * lip - .22 * groove);
            if (input.face != 4u) {
                color = mix(vec3f(.23,.3,.37), vec3f(.55,.62,.69), smoothstep(.03,.99,uv.y));
            }
        }
        case 7u: {
            let grain = .025 * sin(uv.x * 128. + sin(uv.y * 5.));
            color = vec3f(.53,.35,.24) * (light + grain + .2 * tone);
        }
        case 8u: {
            color = mix(vec3f(.30,.50,.64), vec3f(.73,.88,.95), uv.y) * (.9 + .15 * daylight) * glassTint(finish, false);
        }
        case 9u: {
            color = mix(vec3f(1.,.69,.32), vec3f(1.,.94,.75), clamp(tone, 0., 1.));
        }
        case 10u: { color = vec3f(.53,.68,.79) * light; }
        case 11u: { color = vec3f(.19,.31,.41) * light; }
        case 12u, 13u: { color = vec3f(.8,.86,.9) * light; }
        default: { color = vec3f(.16,.29,.41) * light; }
    }
    color *= .86 + .14 * smoothstep(0., 6., input.elevation);
    let selected = interaction.y == id;
    if (selected || interaction.x == id) {
        let accent = select(vec3f(1,.65,.29), vec3f(.11,.82,.66), selected);
        color = mix(color, accent * (.52 + .58 * color.g), select(.64, .28, material == 0u));
    }
    let occlusion = buildingShadow(input.worldPoint + input.normal * 1.5) * smoothstep(-.15, .42, daylight);
    let emitsLight = material == 4u || material == 9u || (material == 0u && tone < 0.);
    color *= 1. - select(.24, .09, emitsLight) * occlusion;
    return vec4f(color, 1);
}
