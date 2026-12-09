const STORAGE_KEY = "geoestate.graphics.v1";
const PRESETS = ["Performance", "Low", "Balanced", "High"];
const OPTIONS = {
    resolution: PRESETS,
    facades: ["Basic", "Low", "Balanced", "High"],
    surfaces: ["Basic", "Low", "Balanced", "High"],
    shadows: ["Off", "Low", "Balanced", "High"],
    blur: ["Off", "On"],
    sky: ["Static", "Low", "Balanced", "High"],
};
const MYSTERY_OPTIONS = {
    ssgi: "SSGI (indirect light)",
    ssr: "SSR (reflections)",
    foliage: "Foliage translucency",
    ssao: "SSAO",
    pcf: "PCF soft shadows",
    ibl: "PBR + IBL",
    aces: "HDR tone mapping (ACES)",
    taa: "Temporal anti-aliasing",
    pom: "Near-wall parallax (POM)",
};
const isLevel = value => Number.isInteger(value) && value >= 0 && value <= 3;

export function isMysteryMode() {
    return new URLSearchParams(location.search).get("renderer") === "mystery";
}

function loadPreferences() {
    let saved;
    try {
        saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    } catch {
        // Settings still work for this session if storage is unavailable.
    }
    const effects = {};
    for (const key of Object.keys(OPTIONS)) {
        const value = saved?.effects?.[key];
        if (key === "blur" ? typeof value === "boolean" : isLevel(value)) effects[key] = value;
    }
    return {
        mode: saved?.mode === "manual" ? "manual" : "auto",
        preset: isLevel(saved?.preset) ? saved.preset : 2,
        effects,
        mysteryEffects: Object.fromEntries(Object.keys(MYSTERY_OPTIONS).map(key => [
            key, saved?.mysteryEffects?.[key] !== false,
        ])),
    };
}

export function createGraphicsSettings(onChange) {
    const button = document.getElementById("graphicsButton");
    const dialog = document.getElementById("graphicsDialog");
    const form = dialog.querySelector("form");
    const controls = form.elements;
    const automatic = document.getElementById("graphicsAuto");
    const manual = document.getElementById("graphicsManual");
    const mystery = document.getElementById("graphicsMystery");
    const reset = document.getElementById("graphicsReset");
    const current = document.getElementById("graphicsLevel");
    let preferences = loadPreferences();
    let classicMode = preferences.mode;
    const mysteryActive = isMysteryMode();
    if (mysteryActive) preferences = { ...preferences, mode: "mystery" };

    const switches = [];
    if (mysteryActive) {
        const map = document.getElementById("map");
        const inline = document.getElementById("mysteryRenderSettings");
        const roomForPanels = map.clientWidth >= 840 && map.clientHeight >= 465;
        inline.open = roomForPanels;
        inline.hidden = false;
        if (!roomForPanels) map.querySelector(".map-stats").open = false;
        for (const group of document.querySelectorAll("[data-mystery-options]")) {
            for (const [name, title] of Object.entries(MYSTERY_OPTIONS)) {
                const row = document.createElement("label");
                const input = document.createElement("input");
                input.type = "checkbox";
                input.setAttribute("role", "switch");
                input.name = name;
                input.dataset.mysteryEffect = name;
                row.append(title, input);
                group.append(row);
                switches.push(input);
            }
            group.addEventListener("change", event => {
                const { name, checked } = event.target;
                if (!Object.hasOwn(MYSTERY_OPTIONS, name)) return;
                update({ ...preferences, mysteryEffects: { ...preferences.mysteryEffects, [name]: checked } });
            });
        }
    }

    PRESETS.forEach((label, i) => controls.preset.add(new Option(label, i)));
    for (const [key, labels] of Object.entries(OPTIONS)) {
        controls[key].add(new Option("Use preset", ""));
        labels.forEach((label, i) => controls[key].add(new Option(label, i)));
    }

    function render() {
        const { mode, preset, effects, mysteryEffects } = preferences;
        controls.mode.value = mode;
        controls.preset.value = String(preset);
        automatic.hidden = mode !== "auto";
        manual.hidden = mode !== "manual";
        mystery.hidden = mode !== "mystery";
        reset.hidden = manual.hidden || !Object.keys(effects).length;
        for (const key of Object.keys(OPTIONS)) {
            controls[key].value = effects[key] === undefined ? "" : String(Number(effects[key]));
        }
        for (const input of switches) input.checked = mysteryEffects[input.name];
    }
    function update(next) {
        const switchingRenderer = (next.mode === "mystery") !== mysteryActive;
        if (next.mode !== "mystery") classicMode = next.mode;
        preferences = next;
        render();
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({
                ...preferences,
                mode: classicMode,
            }));
        } catch {
            // A full or blocked storage area must not prevent a live update.
        }
        if (switchingRenderer) {
            const url = new URL(location.href);
            if (next.mode === "mystery") url.searchParams.set("renderer", "mystery");
            else url.searchParams.delete("renderer");
            location.replace(url);
            return;
        }
        onChange?.(preferences);
    }
    form.addEventListener("change", ({ target: { name, value } }) => {
        if (name === "mode") {
            update({ ...preferences, mode: value });
        } else if (name === "preset") {
            update({ ...preferences, preset: Number(value), effects: {} });
        } else if (Object.hasOwn(OPTIONS, name)) {
            const effects = { ...preferences.effects };
            if (!value) delete effects[name];
            else effects[name] = name === "blur" ? value === "1" : Number(value);
            update({ ...preferences, effects });
        }
    });
    reset.addEventListener("click", () => {
        update({ ...preferences, effects: {} });
        controls.preset.focus();
    });

    button.addEventListener("click", () => {
        dialog.showModal();
        dialog.scrollTop = 0;
        dialog.querySelector('input[name="mode"]:checked').focus({ preventScroll: true });
    });
    // Keep Escape local so the dashboard drawer or selected building stays open.
    dialog.addEventListener("keydown", event => {
        if (event.key === "Escape") event.stopPropagation();
    });
    dialog.addEventListener("click", event => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
    dialog.addEventListener("close", () => {
        const target = button.closest("[inert]") ? document.getElementById("metricsToggle") : button;
        target.focus({ preventScroll: true });
    });
    render();
    current.value = PRESETS[2];
    button.disabled = false;
    return {
        get preferences() { return preferences; },
        showLevel(level) {
            if (isLevel(level) && current.value !== PRESETS[level]) current.value = PRESETS[level];
        },
    };
}
