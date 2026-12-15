(function () {
    const saveConfigBtn = document.getElementById("save-config-btn") as HTMLButtonElement;
    const versionSelector = document.getElementById("version-selector") as HTMLSelectElement;
    const accessTokenInput = document.getElementById("access-token-input") as HTMLInputElement;

    const hostURL = "http://localhost:8080";

    let cachedSettings = "";
    const settings: SettingsSchema = {
        accessToken: "",
        versionSelection: "latest"
    };

    interface SettingsSchema {
        accessToken?: string;
        versionSelection?: string;
    }

    let saving = false;

    saveConfigBtn.onclick = async (ev) => {
        if (!ev.isTrusted || saving) return;

        const snapshot = { ...settings };
        saving = true;
        saveConfigBtn.disabled = true;
        try {
            await chrome.storage.local.set(snapshot);
            cachedSettings = JSON.stringify(snapshot);
            saveConfigBtn.blur();
        } catch (error) {
            console.error("[Falcon] Failed to save settings", error);
        } finally {
            saving = false;
            saveConfigBtn.disabled = false;
            updateSaveBtn();
        }
    };

    accessTokenInput.oninput = (ev) => {
        if (!ev.isTrusted) return;
        settings.accessToken = accessTokenInput.value;
        updateSaveBtn();
    };

    versionSelector.oninput = (ev) => {
        if (!ev.isTrusted) return;
        settings.versionSelection = versionSelector.value;
        updateSaveBtn();
    };

    interface ScriptVersions {
        latest: string;
        versions: Record<string, string>;
    }

    async function updateVersions() {
        try {
            const res = await fetch(`${hostURL}/versions.json`, {
                signal: AbortSignal.timeout(8000),
                cache: "no-store"
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = (await res.json()) as ScriptVersions;
            if (!data?.versions || typeof data.versions !== "object") {
                throw new Error("Invalid versions response");
            }

            versionSelector.textContent = "";

            const latestOpt = document.createElement("option");
            latestOpt.value = "latest";
            latestOpt.textContent = "Latest Version";
            latestOpt.selected = settings.versionSelection === "latest";
            versionSelector.appendChild(latestOpt);

            for (const key in data.versions) {
                const val = data.versions[key];
                const opt = document.createElement("option");
                opt.value = val;
                opt.textContent = key;
                opt.selected = val === settings.versionSelection;
                versionSelector.appendChild(opt);
            }
        } catch (error) {
            console.warn("[Falcon] Could not load versions", error);
            const current = settings.versionSelection ?? "latest";
            versionSelector.replaceChildren(new Option("Latest Version", "latest"));
            if (current !== "latest") {
                versionSelector.add(new Option(current, current));
            }
            versionSelector.value = current;
        }
    }

    chrome.storage.local.get(["accessToken", "versionSelection"], (result: SettingsSchema) => {
        const accessToken = result.accessToken ?? "";
        const versionSelection = result.versionSelection ?? "latest";

        accessTokenInput.value = accessToken;

        settings.accessToken = accessToken;
        settings.versionSelection = versionSelection;

        if (versionSelection !== "latest") {
            versionSelector.innerHTML = `<option>Loading...</option>`;
        }

        cachedSettings = JSON.stringify(settings);
        updateSaveBtn();
        void updateVersions();
    });

    function updateSaveBtn() {
        if (JSON.stringify(settings) === cachedSettings) {
            saveConfigBtn.classList.add("disabled");
        } else {
            saveConfigBtn.classList.remove("disabled");
        }
    }

    document.addEventListener("DOMContentLoaded", () => {
        const urlParams = new URLSearchParams(window.location.search);
        const error = urlParams.get("error");

        if (error) {
            alert(error === "backend_offline"
                ? "Yerel backend çalışmıyor (npm run dev:start ile başlatın)."
                : error);
        }
    });
})();