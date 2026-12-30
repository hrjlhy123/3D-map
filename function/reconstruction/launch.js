// Keep the live map, city, camera, selection and renderer in their original document.
export function launch(city) {
    const dialog = document.createElement("dialog");
    const frame = document.createElement("iframe");
    frame.title = "City Reconstruction Simulation";
    dialog.setAttribute("aria-label", frame.title);
    dialog.style.cssText = "width:100%;height:100%;max-width:none;max-height:none;border:0;padding:0;background:#ecf3fb";
    frame.style.cssText = "border:0;display:block;width:100%;height:100%";
    function dispose() {
        frame.contentWindow?.cityReconstruction?.dispose();
    }
    frame.exitSimulation = () => {
        dispose();
        dialog.close();
        dialog.remove();
        document.getElementById("graphicsButton").focus({preventScroll:true});
    };
    dialog.addEventListener("cancel", event => {event.preventDefault(); frame.exitSimulation();});
    const fallback = document.createElement("button");
    fallback.textContent = "Exit simulation";
    fallback.style.cssText = "position:absolute;right:16px;top:16px;z-index:1;padding:12px";
    fallback.onclick = frame.exitSimulation;
    frame.panelReady = () => { fallback.hidden = true; };
    frame.changeSimulation = (id, extent) => {
        dispose();
        fallback.hidden = false;
        frame.dataset.reconstruction = extent;
        const url = new URL("./index.html", location.href);
        url.search = new URLSearchParams({city:id,dataset:"study",order:"stream"});
        if (extent !== "study") url.searchParams.set("side", extent);
        if (frame.contentWindow) frame.contentWindow.location.replace(url);
        else frame.src = url;
    };
    frame.changeSimulation(city, "2520");
    dialog.append(frame, fallback);
    document.body.append(dialog);
    dialog.showModal();
}
