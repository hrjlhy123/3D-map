// Two vec4s per pick ID per plan. Slot zero in A holds the shared clock
// (day, residual), comparison mode and unbuilt footprint visibility. The only animated upload is one day split into two f32 values.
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
    for (const row of rows) packJob(packed,row);
    return packed;
}

export function packJob(packed,row) {
    const i = row.gpuId;
    if (!Number.isInteger(i) || i <= 0 || i*8 >= packed.length || packed[i*8+1]) throw Error("Invalid GPU identity");
    if (row.status !== "feasible") {
        packed[i*8+1] = -2;
        return;
    }
    const a = row.stages[0], b = row.stages[1] ?? a;
    packed.set([row.start,row.end,a.end,a.progress,b.end,b.progress,
        row.start-Math.fround(row.start),row.end-Math.fround(row.end)], i*8);
}

const animation = `
@group(0) @binding(3) var<storage, read> jobs: array<vec4f>;
@group(0) @binding(4) var<storage, read> jobsB: array<vec4f>;
fn progress(a:vec4f, b:vec4f) -> f32 {
    let day = jobs[0].x;
    if (a.y < 0.) { return -2.; }
    let low = jobs[0].y;
    if (a.y == 0. || day < a.x || (day == a.x && low < b.z)) { return -1.; }
    if (day > a.y || (day == a.y && low >= b.w)) { return 1.; }
    // Full volume during fit-out is still an active job until the actual end.
    if (day >= a.y) { return .999999; }
    if (day < a.z) { return min(.999999,a.w*(day-a.x)/(a.z-a.x)); }
    if (day < b.x) { return min(.999999,mix(a.w,b.y,(day-a.z)/(b.x-a.z))); }
    return min(.999999,mix(b.y,1.,(day-b.x)/(a.y-b.x)));
}
// x = visible volume, y = comparison colour. A/B alone use stage colours.
fn stateOf(raw:u32) -> vec2f {
    let i = 2u * (raw & 0x07ffffffu);
    let mode = jobs[0].z;
    let a = progress(jobs[i],jobs[i+1u]);
    if (mode == 0.) { return vec2f(a,0.); }
    let b = progress(jobsB[i],jobsB[i+1u]);
    if (mode == 1.) { return vec2f(b,0.); }
    let volume = max(a,b);
    if (volume < -1.5) { return vec2f(volume,5.); }
    if (min(a,b) < -1.5) { return vec2f(volume,4.); }
    if (a > b) { return vec2f(volume,1.); }
    if (b > a) { return vec2f(volume,2.); }
    return vec2f(volume,3.);
}
fn phaseOf(raw:u32) -> f32 { return stateOf(raw).x; }
fn growing(p: vec3f, phase: f32) -> vec4f {
    // Collapse the entire mesh to one point in both the colour and ID passes.
    if (jobs[0].w > .5 && phase < 0.) { return vec4f(0.,0.,0.,1.); }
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
    @location(4) @interpolate(flat) phase: f32,
    @location(5) @interpolate(flat) difference: f32,`);
    if (name === "vertex") return animation + inject(code, "let wp = world.m * vec4f(position, 1.);",
        "let state = stateOf(id); out.phase = state.x; out.difference = state.y; let wp = world.m * growing(position,out.phase);");
    return inject(code, "color *= 1. - .26 * occlusion;", `color *= 1. - .26 * occlusion;
    if (!selected && !hovered && input.difference > 0.) {
        var tint = select(vec3f(.71,.77,.83),vec3f(.48,.57,.66),input.phase>=0.);
        if (input.difference == 1.) { tint=vec3f(.13,.35,.88); }
        if (input.difference == 2.) { tint=vec3f(.01,.64,.48); }
        if (input.difference == 4.) { tint=vec3f(.95,.65,.22); }
        if (input.difference == 5.) { tint=vec3f(.78,.52,.56); }
        color = tint * mix(.62 + .17*skylight,1.,roof);
    } else if (!selected && !hovered && input.phase < 1.) {
        color = select(vec3f(.59,.69,.77), vec3f(.78,.55,.58), input.phase < -1.5);
        if (input.phase >= 0.) { color = vec3f(.99,.64,.21) * mix(.69 + .12*base, 1., roof); }
    }`);
}

const lineShader = `
struct Camera { proj:mat4x4f, view:mat4x4f };
@group(0) @binding(0) var<uniform> cam:Camera;
struct Line { @builtin(position) pos:vec4f, @location(0) colour:vec3f };
@vertex fn lineVS(@builtin(vertex_index) v:u32, @location(0) ab:vec4f, @location(1) width:f32, @location(2) owner:u32) -> Line {
    // Ground, roads and the study boundary have no building owner.
    if (owner != 0u && jobs[0].w > .5 && phaseOf(owner) < 0.) {
        return Line(vec4f(0.,0.,2.,1.),vec3f(0.));
    }
    let t = normalize(ab.zw-ab.xy);
    let n = vec2f(-t.y,t.x);
    let r = abs(width)*.5;
    // The last, study-sized quad is the ground underneath the road strokes.
    let ground = width>100.;
    let cap = select(r,0.,ground);
    let point = select(ab.xy-cap*t, ab.zw+cap*t, v>=2u) + select(-r,r,v%2u==1u)*n;
    let edge = width < 0.;
    let tint = select(vec3f(.99,.995,1.),vec3f(.31,.48,.62),edge);
    let z = select(select(-.35,-.05,edge),-2.,ground);
    return Line(cam.proj*cam.view*vec4f(point,z,1.),select(tint,vec3f(.81,.88,.94),ground));
}
@fragment fn lineFS(i:Line) -> @location(0) vec4f { return vec4f(i.colour,1.); }
`;

// Clip visible edges and picking at the same rectangle. Preserve the complete
// source footprint for scheduling even where a building crosses the border.
export function clipArea(name,code,area) {
    if (!area) return code;
    const bounds="vec2f("+area.width/2+","+area.height/2+")";
    if (name==="fragment") return inject(code,"return vec4<f32>(color, 1.0);",
        "if (any(abs(input.worldPoint.xy)>"+bounds+")) { discard; } return vec4<f32>(color, 1.0);");
    if (name==="interaction") {
        code=inject(code,"out.position = camera.proj","out.nrm = p.xyz; out.position = camera.proj");
        return inject(code,"return input.id;",
            "if (any(abs(input.nrm.xy)>"+bounds+")) { discard; } return input.id;");
    }
    return code;
}

export function createScene(device,stats,region=null,area=null) {
    const limit=region?.limit ?? capacity;
    const buffers = ["A","B"].map(side=>device.createBuffer({label:"Construction stages "+side,size:(limit+1)*32,
        usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));
    const [buffer]=buffers;
    let pipeline, lines, count = 0, edges = 0, basemap = true, unbuilt = true;
    region?.init(device);
    const date = new Float32Array(2);
    return {
        region,
        layout:buffers.map((_,i)=>({binding:3+i,visibility:GPUShaderStage.VERTEX,buffer:{type:"read-only-storage"}})),
        binding:buffers.map((buffer,i)=>({binding:3+i,resource:{buffer}})),
        shader(name,code) {
            const source=clipArea(name,shader(name,code),area);
            return region ? region.shader(name,source) : source;
        },
        install(data,side="A") {
            device.queue.writeBuffer(buffers[side==="B" ? 1 : 0],0,data);
            // The new A schedule includes a zeroed header. Restore a hidden layer.
            if (side==="A" && !unbuilt) this.unbuilt(false);
        },
        view(mode) {
            const code=["A","B","difference"].indexOf(mode);
            if (code<0) throw Error("Unknown map view");
            device.queue.writeBuffer(buffer,8,new Float32Array([code]));
        },
        basemap(visible) { basemap=visible; },
        unbuilt(visible) {
            unbuilt=visible;
            device.queue.writeBuffer(buffer,12,new Float32Array([visible ? 0 : 1]));
        },
        seek(day) { device.queue.writeBuffer(buffer,0,clockValue(day,date)); },
        initLines(format,layout) {
            const module = device.createShaderModule({label:"Study streets and perimeters",code:animation+lineShader});
            pipeline = device.createRenderPipeline({
                layout,
                vertex:{module,entryPoint:"lineVS",buffers:[
                    {arrayStride:20,stepMode:"instance",attributes:[
                        {shaderLocation:0,offset:0,format:"float32x4"},{shaderLocation:1,offset:16,format:"float32"}]},
                    {arrayStride:4,stepMode:"instance",attributes:[{shaderLocation:2,offset:0,format:"uint32"}]},
                ]},
                fragment:{ module,entryPoint:"lineFS", targets:[{format}] },
                primitive:{topology:"triangle-strip"},
                depthStencil:{format:"depth24plus",depthWriteEnabled:true,depthCompare:"less"},
            });
        },
        setLines(segments,outlineCount=0,owners=[]) {
            edges=outlineCount;
            if (!segments.length) return;
            // Upload the pick IDs once, after the line data. Non-building IDs stay zero.
            count = segments.length/5;
            const data = new Float32Array(segments.length+count);
            data.set(segments);
            new Uint32Array(data.buffer,segments.length*4).set(owners);
            lines = device.createBuffer({size:data.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
            device.queue.writeBuffer(lines,0,data);
        },
        drawLines(pass,global) {
            stats.draws++;
            const visible=basemap ? count : edges;
            if (!visible) return;
            pass.setPipeline(pipeline);
            pass.setBindGroup(0,global);
            pass.setVertexBuffer(0,lines);
            pass.setVertexBuffer(1,lines,count*20);
            pass.draw(4,visible);
        },
    };
}
