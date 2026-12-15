import Client from "@core/Client";
import RendererUtils from "@rendering/RendererUtils";
import getElem from "@utils/dom/getElem";
import ScriptConfig from "@utils/config/ScriptConfig";

const mapDisplay = getElem<"canvas">("map-canvas");
const mapContext = mapDisplay.getContext("2d")!;

mapDisplay.width = 300;
mapDisplay.height = 300;
mapContext.font = "34px Hammersmith One";
mapContext.textBaseline = "middle";
mapContext.textAlign = "center";

const MAP_SCALE = mapDisplay.width / ScriptConfig.MAP_SIZE;
const TWO_PI = Math.PI * 2;

let lastPx = Number.NaN;
let lastPy = Number.NaN;
let lastDeathX = Number.NaN;
let lastDeathY = Number.NaN;
let lastHasTeam = false;
let lastMinimapLen = -1;
const lastMinimapData: number[] = [];

function sameMinimap(data: number[], length: number): boolean {
    if (length !== lastMinimapLen) return false;
    for (let i = 0; i < length; i++) {
        if (!Object.is(data[i], lastMinimapData[i])) return false;
    }
    return true;
}

export default function renderMinimap() {
    const player = Client.player;
    if (!player) return;

    const px = Math.round(player.render_position.x * MAP_SCALE * 4) * 0.25;
    const py = Math.round(player.render_position.y * MAP_SCALE * 4) * 0.25;
    const lastDeath = Client.lastDeath;
    const deathX = lastDeath ? lastDeath.x : Number.NaN;
    const deathY = lastDeath ? lastDeath.y : Number.NaN;
    const hasTeam = Boolean(player.team);
    const minimapData = Client.minimapData;
    const mmLen = hasTeam ? minimapData.length : 0;

    if (
        px === lastPx &&
        py === lastPy &&
        hasTeam === lastHasTeam &&
        sameMinimap(minimapData, mmLen) &&
        (deathX === lastDeathX || (Number.isNaN(deathX) && Number.isNaN(lastDeathX))) &&
        (deathY === lastDeathY || (Number.isNaN(deathY) && Number.isNaN(lastDeathY)))
    ) {
        return;
    }

    lastPx = px;
    lastPy = py;
    lastDeathX = deathX;
    lastDeathY = deathY;
    lastHasTeam = hasTeam;
    lastMinimapLen = mmLen;
    lastMinimapData.length = mmLen;
    for (let i = 0; i < mmLen; i++) {
        lastMinimapData[i] = minimapData[i];
    }

    mapContext.clearRect(0, 0, mapDisplay.width, mapDisplay.height);

    mapContext.globalAlpha = 1;
    mapContext.fillStyle = "#fff";
    RendererUtils.drawCircle(px, py, mapContext, 7, true);

    if (lastDeath) {
        mapContext.fillStyle = "#fc5553";
        mapContext.fillText(
            "x",
            deathX * MAP_SCALE,
            deathY * MAP_SCALE
        );
    }

    if (mmLen) {
        mapContext.fillStyle = "rgba(255, 255, 255, 0.35)";
        mapContext.beginPath();
        for (let i = 0; i + 1 < mmLen; i += 2) {
            const ax = minimapData[i] * MAP_SCALE;
            const ay = minimapData[i + 1] * MAP_SCALE;
            mapContext.moveTo(ax + 7, ay);
            mapContext.arc(ax, ay, 7, 0, TWO_PI);
        }
        mapContext.fill();
    }
}
