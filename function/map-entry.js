const mystery = new URLSearchParams(location.search).get("renderer") === "mystery";
try {
    if (mystery) {
        const { createGraphicsSettings } = await import("./graphics-settings.js?v=2");
        document.getElementById("bg").style.display = "none";
        const sky = document.getElementById("source_sky");
        sky.removeAttribute("src");
        sky.load();
        document.getElementById("map").dataset.renderer = "mystery";
        const settings = createGraphicsSettings();
        const { startMysteryMap } = await import("./mystery/map.js");
        await startMysteryMap({ settings });
    } else {
        await import("./map.js?v=2");
    }
} catch (error) {
    console.error("Map startup failed:", error);
    const status = document.getElementById("mapStatus");
    status.hidden = false;
    status.dataset.state = "failed";
    document.getElementById("mapStatusText").textContent = mystery
        ? "Mystery could not start. Retry or switch to Auto in Graphics settings."
        : "The 3D map could not start. Try loading it again.";
    const retry = document.getElementById("retryMap");
    retry.hidden = false;
    retry.onclick = () => location.reload();
}
