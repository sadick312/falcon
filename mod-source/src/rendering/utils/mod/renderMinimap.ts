import Client from "@core/Client";
import RendererUtils from "@rendering/RendererUtils";
import getElem from "@utils/dom/getElem";
import { at } from "@utils/array/at";
import ScriptConfig from "@utils/config/ScriptConfig";

const mapDisplay = getElem<"canvas">("map-canvas");
const mapContext = mapDisplay.getContext("2d")!;

mapDisplay.width = 300;
mapDisplay.height = 300;

const MIN_REDRAW_MS = 1000 / 20;
let lastDraw = -Infinity;
let drawnPlayer: unknown;
let drawnDeath: unknown;

/** Redraws at most 20 times a second (`now` is the render loop's clock), at once for a new player or a new death mark. Returns whether it drew. */
export default function renderMinimap(now = performance.now()) {
    const player = Client.player;

    if (player) {
        if (now - lastDraw < MIN_REDRAW_MS && player === drawnPlayer && Client.lastDeath === drawnDeath) return false;
        lastDraw = now;
        drawnPlayer = player;
        drawnDeath = Client.lastDeath;

        mapContext.clearRect(0, 0, mapDisplay.width, mapDisplay.height);

        mapContext.globalAlpha = 1;
        mapContext.fillStyle = "#fff";
        RendererUtils.drawCircle(
            (player.render_position.x / ScriptConfig.MAP_SIZE) * mapDisplay.width,
            (player.render_position.y / ScriptConfig.MAP_SIZE) * mapDisplay.height,
            mapContext,
            7,
            true
        );

        if (Client.lastDeath) {
            const lastDeath = Client.lastDeath;

            mapContext.fillStyle = "#fc5553";
            mapContext.font = "34px Hammersmith One";
            mapContext.textBaseline = "middle";
            mapContext.textAlign = "center";
            mapContext.fillText(
                "x",
                (lastDeath.x / ScriptConfig.MAP_SIZE) * mapDisplay.width,
                (lastDeath.y / ScriptConfig.MAP_SIZE) * mapDisplay.height
            );
        }

        const minimapData = Client.minimapData;
        if (player.team && minimapData.length) {
            for (let i = 0; i < minimapData.length; i += 2) {
                const x = at(minimapData, i);
                const y = at(minimapData, i + 1);
                mapContext.fillStyle = "rgba(255, 255, 255, 0.35)";

                RendererUtils.drawCircle(
                    (x / ScriptConfig.MAP_SIZE) * mapDisplay.width,
                    (y / ScriptConfig.MAP_SIZE) * mapDisplay.width,
                    mapContext,
                    7,
                    true
                );
            }
        }
        return true;
    }

    return false;
}
