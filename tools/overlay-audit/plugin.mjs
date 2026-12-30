// This transform is served on loopback only. Never write the transformed map to disk.
export function instrument(source, port) {
    function hook(anchor, replacement) {
        if (source.split(anchor).length !== 2) throw Error("Review GIS integration point: " + anchor);
        source = source.replace(anchor, () => replacement);
    }
    hook("ws://127.0.0.1:8080", "ws://127.0.0.1:" + port);
    hook('requiredFeatures: options.request.trace && adapter.features.has', 'requiredFeatures: adapter.features.has');
    hook("const buildingContextByGpuId = new Map();", `const buildingContextByGpuId = new Map();
        const audit = createAudit({ adapter, device, canvas, setSelection, resize: () => resizeMap(),
            stats, matrix, graphics, buildingContextByGpuId });`);
    hook("const vertexCountReal =", "audit.capture(key_building, id_building, part.positions_and_normals); const vertexCountReal =");
    hook("function frame(now) {", "function frame(now) { audit.pump();");
    hook("const cam = sampleCameraState(now);", "const cam = audit.camera() ?? sampleCameraState(now);");
    hook("if (previousCamera && cameraState.every", "if (!audit.active() && previousCamera && cameraState.every");
    hook("render(now, streamDone);", "audit.beginRender(); render(now, streamDone);");
    hook('timestampWrites: profile?.stamp("scene"),', 'timestampWrites: audit.timestamps() ?? profile?.stamp("scene"),');
    hook("profile?.resolve();", "profile?.resolve(); audit.resolve(encoder);");
    hook("profile?.read();", "audit.submitted(); profile?.read();");
    return 'import { createAudit } from "/audit/browser.js";\n' + source;
}
