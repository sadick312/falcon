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

export default function renderMinimap() {
    const player = Client.player;

    if (player) {
        mapContext.clearRect(0, 0, mapDisplay.width, mapDisplay.height);

        mapContext.globalAlpha = 1;
        mapContext.fillStyle = "#fff";
        RendererUtils.drawCircle(
            player.render_position.x * MAP_SCALE,
            player.render_position.y * MAP_SCALE,
            mapContext,
            7,
            true
        );

        if (Client.lastDeath) {
            const lastDeath = Client.lastDeath;

            mapContext.fillStyle = "#fc5553";
            mapContext.fillText(
                "x",
                lastDeath.x * MAP_SCALE,
                lastDeath.y * MAP_SCALE
            );
        }

        const minimapData = Client.minimapData;
        if (player.team && minimapData.length) {
            mapContext.fillStyle = "rgba(255, 255, 255, 0.35)";
            mapContext.beginPath();
            for (let i = 0; i < minimapData.length; i += 2) {
                const ax = minimapData[i] * MAP_SCALE;
                const ay = minimapData[i + 1] * MAP_SCALE;
                mapContext.moveTo(ax + 7, ay);
                mapContext.arc(ax, ay, 7, 0, TWO_PI);
            }
            mapContext.fill();
        }
    }
}