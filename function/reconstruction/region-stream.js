// Only the explicit two regional reconstruction queries use this stream.
// Full inventory, one oriented, area-scaled proxy per original OSM ID.
import fs from "node:fs/promises";
import path from "node:path";
import { cities, metersPerDegree } from "../cities.js";
import { selectTiles, footprintOverlaps } from "../algorithm/tile-query.js";
import { studyArea } from "./area.js";

export function packProxy(view, offset, feature, origin, scale, types) {
    const {osm_id,type,building,__cLon:lon,__cLat:lat}=feature.properties;
    const id=Number(osm_id);
    if (!Number.isSafeInteger(id) || String(id)!==String(osm_id) || !Number.isFinite(lon+lat)) {
        throw Error("Invalid regional identity or center");
    }
    const g=feature.geometry, polys=g.type==="Polygon" ? [g.coordinates] : g.coordinates;
    let area=0, longest=0, angle=0;
    for (const polygon of polys) {
        for (const [i,ring] of polygon.entries()) {
            let twice=0;
            const [ox,oy]=ring[0];
            for (let j=1;j<ring.length;j++) {
                const [a,b]=ring[j-1], [c,d]=ring[j];
                twice+=(a-ox)*(d-oy)-(c-ox)*(b-oy);
                if (!i) {
                    const x=(c-a)*scale[0], y=(d-b)*scale[1], length2=x*x+y*y;
                    if (length2>longest) { longest=length2; angle=Math.atan2(y,x); }
                }
            }
            area+=(i ? -1 : 1)*Math.abs(twice);
        }
    }
    area*=scale[0]*scale[1]/2;
    // Dimensions/rotation are for the distant view only. The scheduler gets
    // unquantized polygon area, including holes and multipart geometry.
    const length=Math.sqrt(Math.max(longest,area)), width=length ? area/length : 0;
    const size=v=>Math.min(65535,Math.max(1,Math.round(v*10)));
    const use=type || building || "unknown";
    if (!types.has(use)) types.set(use,types.size);
    if (types.size>65536 || !Number.isFinite(area)) throw Error("Invalid regional data");
    view.setFloat32(offset,(lon-origin[0])*scale[0],true);
    view.setFloat32(offset+4,(lat-origin[1])*scale[1],true);
    view.setUint16(offset+8,size(length),true);
    view.setUint16(offset+10,size(width),true);
    view.setInt16(offset+12,Math.round(angle*32767/Math.PI),true);
    view.setUint16(offset+14,types.get(use),true);
    view.setFloat64(offset+16,id,true);
    view.setFloat64(offset+24,area,true);
}

export async function streamRegion(ws,request,root,readTile,signal) {
    const city=cities[request.city], {regional,bounds}=studyArea(city,request.area);
    if (!regional || request.dataset!=="study") throw Error("Invalid regional query");
    const directory=path.join(root,"cities",request.city);
    const summary=JSON.parse(await fs.readFile(path.join(directory,"summary.json"),"utf8"));
    if (summary.snapshot!=="261228" || summary.id!==request.city || summary.sideKm!==30 ||
        summary.duplicateIds || summary.missingId) throw Error("Incompatible city snapshot");
    const tiles=path.join(directory,"gis_osm_buildings_a_free_1","r7");
    const all=request.area==="all";
    const selected=all ? null : new Set(selectTiles(bounds,7,true));
    const files=(await fs.readdir(tiles)).filter(f=>f.endsWith(".ndjson") &&
        (!selected || selected.has(f.slice(0,-7)))).sort();
    const types=new Map(), scale=metersPerDegree(city.center[1]);
    let count=0, offset=0;
    const block=new DataView(new ArrayBuffer(4096*32));
    const flush=async()=>{
        if (!offset || signal.aborted) return;
        await new Promise((resolve,reject)=>ws.send(new Uint8Array(block.buffer,0,offset),
            {compress:false},error=>error ? reject(error) : resolve()));
        offset=0;
    };
    for (const [index,file] of files.entries()) {
        if (signal.aborted) return;
        ws.send(JSON.stringify({type:"progress",fraction:index/files.length}));
        for await (const feature of readTile(path.join(tiles,file),signal)) {
            if (signal.aborted) return;
            if (!all && !footprintOverlaps(feature,bounds)) continue;
            packProxy(block,offset,feature,city.center,scale,types);
            count++;
            offset+=32;
            if (offset===block.byteLength) await flush();
        }
    }
    if (all && count!==summary.features) throw Error("Incomplete city inventory");
    await flush();
    if (!signal.aborted) ws.send(JSON.stringify({type:"region",count,types:[...types.keys()]}));
}
