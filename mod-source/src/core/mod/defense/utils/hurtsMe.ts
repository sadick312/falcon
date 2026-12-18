import GameObject from "@constants/GameObject";
import Client from "@core/Client";
import ScriptConfig from "@utils/config/ScriptConfig";

const DESERT_TOP = ScriptConfig.MAP_SIZE - ScriptConfig.SNOW_BIOME_TOP;

/** Touching it costs our player health: a spike that is not ours or an ally's, or a desert cactus (hurts everyone). */
export default function hurtsMe(gameObject: GameObject) {
    if (gameObject.type === 1 && gameObject.y >= DESERT_TOP) return true;
    return gameObject.dmg > 0 && !Client.isFriendly(gameObject.ownerSID ?? -1);
}
