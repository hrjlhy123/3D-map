// Snapshot 261228. Upper bounds also guard against silent truncation on All.
const counts={seattle:366581,detroit:359157,phoenix:373691,"new-york":624170,
    boston:448471,barcelona:173874,tokyo:2116422};
const indices=new Uint16Array([
    4,5,6, 4,6,7, // roof
    0,1,5, 0,5,4, 1,2,6, 1,6,5, 2,3,7, 2,7,6, 3,0,4, 3,4,7,
]);

// Supply the same compact lighting and ID shaders with oriented instances.
// Heights are for display only, never passed into the cost or resource model.
const instance=`
struct Proxy {
    @builtin(vertex_index) vertex:u32,
    @builtin(instance_index) index:u32,
    @location(0) center:vec2f,
    @location(1) size:vec2u,
    @location(2) rotation:vec2i,
};
fn corner(p:Proxy) -> vec3f {
    let v=p.vertex%4u;
    let signXY=vec2f(select(-1.,1.,v==1u || v==2u),select(-1.,1.,v>=2u));
    let halfSize=vec2f(p.size)*.05;
    let point=signXY*halfSize;
    let angle=f32(p.rotation.x)*.0000958767;
    let dir=vec2f(cos(angle),sin(angle));
    let xy=p.center + point.x*dir + point.y*vec2f(-dir.y,dir.x);
    let height=clamp(4.+sqrt(halfSize.x*halfSize.y),5.,48.);
    return vec3f(xy,select(0.,height,p.vertex>=4u));
}
`;
function shader(name,source) {
    if (name==="vertex") return instance+source.replace(
        "fn compactMain(@location(0) position: vec3f, @location(1) wallU: f32, @location(2) id: u32) -> VSOut {",
        "fn compactMain(p:Proxy) -> VSOut { let position=corner(p); let wallU=0.; let id=p.index+1u;");
    if (name==="interaction") return instance+source.replace("fn vertexMain(input: VSIn) -> VSOut {",
        "fn vertexMain(box:Proxy) -> VSOut { let input=VSIn(corner(box),box.index+1u);");
    return source;
}

export function regionMesh(city,area) {
    const limit=counts[city];
    let device, vertices, elements, data, types, count=0;
    const ids=new Float64Array(limit);
    return {
        limit,shader,
        buffers:[{arrayStride:16,stepMode:"instance",attributes:[
            {shaderLocation:0,offset:0,format:"float32x2"},
            {shaderLocation:1,offset:8,format:"uint16x2"},
            {shaderLocation:2,offset:12,format:"sint16x2"},
        ]}],
        init(d) {
            device=d;
            vertices=d.createBuffer({size:limit*16,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
            elements=d.createBuffer({size:indices.byteLength,usage:GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST});
            d.queue.writeBuffer(elements,0,indices);
        },
        load(ws,progress) {
            data=new Uint8Array(limit*32);
            ws.binaryType="arraybuffer";
            return new Promise((resolve,reject)=>{
                ws.onmessage=({data:message})=>{
                    try {
                        if (message instanceof ArrayBuffer) {
                            const n=message.byteLength/32;
                            if (!Number.isInteger(n) || count+n>limit) throw Error("Regional inventory overflow");
                            data.set(new Uint8Array(message),count*32);
                            const view=new DataView(message), words=new Uint32Array(message), mesh=new Uint32Array(n*4);
                            for (let i=0;i<n;i++) {
                                ids[count+i]=view.getFloat64(i*32+16,true);
                                mesh.set(words.subarray(i*8,i*8+4),i*4);
                            }
                            device.queue.writeBuffer(vertices,count*16,mesh);
                            count+=n;
                            return;
                        }
                        const msg=JSON.parse(message);
                        if (msg.type==="progress") return progress(msg.fraction);
                        if (msg.type!=="region" || !count || count!==msg.count || !Array.isArray(msg.types) ||
                            (area.id==="all" && count!==limit)) throw Error(msg.message || "Incomplete regional inventory");
                        types=msg.types;
                        ws.onmessage=null;
                        resolve({count,vertexBytes:count*16,indexBytes:indices.byteLength});
                    } catch (e) { ws.onmessage=null; reject(e); }
                };
                ws.send(JSON.stringify({type:"study-region-v1",city,area:area.id,bbox:area.bounds,dataset:"study"}));
            });
        },
        takeInventory() {
            const bytes=count===limit ? data.buffer : data.buffer.slice(0,count*32);
            data=null;
            return {bytes,types};
        },
        selection(gpuId) {
            if (gpuId<1 || gpuId>count) return null;
            const id=String(ids[gpuId-1]);
            return {gpuId,buildingId:id,osmId:id,propertyType:"Regional proxy"};
        },
        draw(pass) {
            pass.setVertexBuffer(0,vertices);
            pass.setIndexBuffer(elements,"uint16");
            pass.drawIndexed(indices.length,count);
        },
    };
}
