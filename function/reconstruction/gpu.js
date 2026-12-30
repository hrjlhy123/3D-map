// The plan is immutable during playback. The only animated upload is one day split into two f32 values.
// Two vec4s per pick id. Slot zero is the clock, never a building.
export const capacity = 160000;

// A sub-day step near a boundary can round to that same f32. Keep the
// residual for the status test, without needing 64-bit GPU arithmetic.
export function clockValue(day, target = new Float32Array(2)) {
    target[0]=day;
    target[1]=day-target[0];
    return target;
}

export function scheduleBuffer(rows) {
    if (rows.length > capacity) throw Error("Study window exceeds the simulation capacity");
    const packed = new Float32Array((rows.length + 1) * 8);
    for (const row of rows) {
        const i = row.gpuId;
        if (!Number.isInteger(i) || i <= 0 || i > rows.length || packed[i*8+1]) throw Error("Invalid GPU identity");
        if (row.status !== "feasible") {
            packed[i*8+1] = -2;
            continue;
        }
        const a = row.stages[0], b = row.stages[1] ?? a;
        packed.set([row.start,row.end,a.end,a.progress,b.end,b.progress,
            row.start-Math.fround(row.start),row.end-Math.fround(row.end)], i*8);
    }
    return packed;
}

const animation = `
@group(0) @binding(3) var<storage, read> jobs: array<vec4f>;
fn phaseOf(raw: u32) -> f32 {
    let i = 2u * (raw & 0x07ffffffu);
    let day = jobs[0].x;
    let a = jobs[i];
    if (a.y < 0.) { return -2.; }
    let b = jobs[i+1u];
    let low = jobs[0].y;
    if (a.y == 0. || day < a.x || (day == a.x && low < b.z)) { return -1.; }
    if (day > a.y || (day == a.y && low >= b.w)) { return 1.; }
    // Full volume during fit-out is still an active job until the actual end.
    if (day >= a.y) { return .999999; }
    if (day < a.z) { return min(.999999,a.w*(day-a.x)/(a.z-a.x)); }
    if (day < b.x) { return min(.999999,mix(a.w,b.y,(day-a.z)/(b.x-a.z))); }
    return min(.999999,mix(b.y,1.,(day-b.x)/(a.y-b.x)));
}
fn growing(p: vec3f, phase: f32) -> vec4f {
    return vec4f(p.xy, p.z * max(phase, .0001), 1.);
}
`;

function inject(code, anchor, change) {
    if (!code.includes(anchor)) throw Error("Incompatible map shader: " + anchor);
    return code.replace(anchor, change);
}

// Patch only the child device's source, keeping normal shaders and picking intact.
export function shader(name, code) {
    if (name === "interaction") return animation + inject(code, "vec4<f32>(input.pos, 1.0)", "growing(input.pos,phaseOf(input.id))");
    if (name !== "vertex" && name !== "fragment") return code;
    code = inject(code, "@location(3) worldPoint: vec3f,", `@location(3) worldPoint: vec3f,
    @location(4) @interpolate(flat) phase: f32,`);
    if (name === "vertex") return animation + inject(code, "let wp = world.m * vec4f(position, 1.);",
        "out.phase = phaseOf(id); let wp = world.m * growing(position,out.phase);");
    return inject(code, "color *= 1. - .26 * occlusion;", `color *= 1. - .26 * occlusion;
    if (!selected && !hovered && input.phase < 1.) {
        color = select(vec3f(.59,.69,.77), vec3f(.78,.55,.58), input.phase < -1.5);
        if (input.phase >= 0.) { color = vec3f(.99,.64,.21) * mix(.69 + .12*base, 1., roof); }
    }`);
}

const lineShader = `
struct Camera { proj:mat4x4f, view:mat4x4f };
@group(0) @binding(0) var<uniform> cam:Camera;
struct Line { @builtin(position) pos:vec4f, @location(0) colour:vec3f };
@vertex fn lineVS(@builtin(vertex_index) v:u32, @location(0) ab:vec4f, @location(1) width:f32) -> Line {
    let t = normalize(ab.zw-ab.xy);
    let n = vec2f(-t.y,t.x);
    let r = abs(width)*.5;
    let point = select(ab.xy-r*t, ab.zw+r*t, v>=2u) + select(-r,r,v%2u==1u)*n;
    let edge = width < 0.;
    return Line(cam.proj*cam.view*vec4f(point,select(-.35,-.05,edge),1.),
                select(vec3f(.97,.985,1.),vec3f(.31,.48,.62),edge));
}
@fragment fn lineFS(i:Line) -> @location(0) vec4f { return vec4f(i.colour,1.); }
`;

export function createScene(device,stats) {
    const buffer = device.createBuffer({label:"Construction stages",size:(capacity+1)*32,
        usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    let pipeline, lines, count = 0;
    const date = new Float32Array(2);
    return {
        layout:{binding:3,visibility:GPUShaderStage.VERTEX,buffer:{type:"read-only-storage"}},
        binding:{binding:3,resource:{buffer}},
        shader,
        install(data) { device.queue.writeBuffer(buffer,0,data); },
        seek(day) { device.queue.writeBuffer(buffer,0,clockValue(day,date)); },
        initLines(format,layout) {
            const module = device.createShaderModule({label:"Study streets and perimeters",code:lineShader});
            pipeline = device.createRenderPipeline({
                layout,
                vertex:{ module,entryPoint:"lineVS",buffers:[{arrayStride:20,stepMode:"instance",attributes:[
                    {shaderLocation:0,offset:0,format:"float32x4"},{shaderLocation:1,offset:16,format:"float32"}]}]},
                fragment:{ module,entryPoint:"lineFS", targets:[{format}] },
                primitive:{topology:"triangle-strip"},
                depthStencil:{format:"depth24plus",depthWriteEnabled:true,depthCompare:"less"},
            });
        },
        setLines(segments) {
            if (!segments.length) return;
            const data = new Float32Array(segments);
            lines = device.createBuffer({size:data.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
            device.queue.writeBuffer(lines,0,data);
            count = data.length/5;
        },
        drawLines(pass,global) {
            stats.draws++;
            if (!count) return;
            pass.setPipeline(pipeline);
            pass.setBindGroup(0,global);
            pass.setVertexBuffer(0,lines);
            pass.draw(4,count);
        },
    };
}
