import CameraManager from "@rendering/core/CameraManager";
import RenderingConfig from "@rendering/RenderingConfig";
import ScriptConfig from "@utils/config/ScriptConfig";

interface IBiome {
    top: number;
    bottom: number;
    color: string;
}

let biomes: IBiome[] | undefined;

function getBiomes() {
    if (biomes) return biomes;
    const snow = ScriptConfig.SNOW_BIOME_TOP;
    const size = ScriptConfig.MAP_SIZE;
    biomes = [
        { top: 0, bottom: snow, color: "#ffffff" },
        { top: snow, bottom: size - snow, color: "#b6db66" },
        { top: size - snow, bottom: size, color: "#dbc666" }
    ];
    return biomes;
}

export default function renderBackground(mainContext: CanvasRenderingContext2D) {
    const viewTop = CameraManager.getOffset()[1];
    const { maxScreenWidth: width, maxScreenHeight: height } = RenderingConfig;
    const viewBottom = viewTop + height;
    const mapHeight = ScriptConfig.MAP_SIZE;
    const regions = getBiomes();

    for (let i = 0; i < regions.length; i++) {
        const { top, bottom, color } = regions[i];
        if (!(viewBottom > top && viewTop < bottom)) continue;

        mainContext.fillStyle = color;
        if ((top === 0 || viewTop >= top) && (bottom === mapHeight || viewBottom <= bottom)) {
            mainContext.fillRect(0, 0, width, height);
        } else if (top === 0 && viewTop < 0) {
            mainContext.fillRect(0, 0, width, bottom - viewTop);
        } else {
            const y = Math.max(0, top - viewTop);
            const visibleHeight = bottom === mapHeight && viewBottom > mapHeight
                ? height - y
                : Math.min(bottom, viewBottom) - Math.max(top, viewTop);
            mainContext.fillRect(0, y, width, visibleHeight);
        }
    }
}
