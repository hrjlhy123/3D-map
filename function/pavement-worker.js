import { buildSetbackMesh } from "./setback-mesh.js";

self.onmessage = ({ data }) => {
    const mesh = buildSetbackMesh(...data);
    self.postMessage(mesh, [mesh.vertices.buffer, mesh.indices.buffer]);
};
