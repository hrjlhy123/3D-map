import "dotenv/config";

let ragServer;

try {
    ({ server: ragServer } = await import("./rag_server.js"));
    await import("./tessellate_geojson.js");
} catch (error) {
    ragServer?.close();
    console.error("Backend startup failed:", error.message);
    process.exitCode = 1;
}
