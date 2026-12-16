import type GameObject from "@constants/GameObject";
import type Player from "@constants/Player";
import type { WeaponFetchData } from "@core/logic/players/core/PlayerCombatManager";
import ModManager from "@core/ModManager";
import getDir from "@utils/angle/getDir";

export interface PushStrikeContext {
    player: Player;
    primary: WeaponFetchData;
    nearestEnemy: Player;
    spike: GameObject;
    scale: number;
    tick: number;
}

export default abstract class PushSpikeMethod {
    protected static customAim(enemy: Player, player: Player) {
        return enemy === ModManager.enemyData.nearest ? undefined : getDir(enemy.real_position, player.real_position);
    }

    abstract initialize(): void;
    abstract execute(ctx: PushStrikeContext): void;
}