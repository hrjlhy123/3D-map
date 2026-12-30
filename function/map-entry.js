import { cities, cityId } from "./cities.js";

const params = new URLSearchParams(location.search);
const mystery = params.get("renderer") === "mystery";
const selectedCity = cityId(params.get("city"));
const city = cities[selectedCity];
const dataset = params.get("dataset");

for (const select of document.querySelectorAll(".city-select")) {
    select.replaceChildren(...Object.entries(cities).map(([id, entry]) => new Option(entry.name, id)));
    select.value = selectedCity;
    select.addEventListener("change", () => {
        const next = new URL(location.href);
        next.searchParams.set("city", select.value);
        location.assign(next.href);
    });
}
document.getElementById("map").setAttribute("aria-label", `${city.name} building map`);
document.getElementById("building").setAttribute("aria-label",
    `${city.name} 3D map. Drag to pan, scroll or pinch to zoom, and select a building.`);

const host = window.frameElement;
if (host?.dataset.reconstruction && host.exitSimulation) {
    const { mount } = await import("./reconstruction/app.js?v=2");
    window.cityReconstruction = await mount({ host, city: selectedCity, cities });
} else {
    document.getElementById("researchMode").addEventListener("click", async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
            const { launch } = await import("./reconstruction/launch.js?v=2");
            document.getElementById("graphicsDialog").close();
            launch(selectedCity);
        } catch (error) {
            console.error(error);
            button.querySelector("small").textContent = "Could not open simulation. Retry";
        } finally {
            button.disabled = false;
        }
    });
}

try {
    if (mystery) {
        const { createGraphicsSettings } = await import("./graphics-settings.js?v=2");
        document.getElementById("bg").style.display = "none";
        const sky = document.getElementById("source_sky");
        sky.removeAttribute("src");
        sky.load();
        document.getElementById("map").dataset.renderer = "mystery";
        const settings = createGraphicsSettings();
        const { startMysteryMap } = await import("./mystery/map.js?v=5");
        await startMysteryMap({ settings, cityId: selectedCity, dataset });
    } else {
        await import("./map.js?v=8");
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
