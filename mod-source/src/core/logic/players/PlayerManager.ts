import EntityHandler from "@constants/EntityHandler";
import Player from "@constants/Player";
import PlayerEntityHandler from "@core/logic/players/PlayerEntityHandler";

interface IPlayers {
    handler: PlayerEntityHandler;
    visible: EntityHandler<Player>;
}

export default class PlayerManager {
    static players: IPlayers = {
        handler: new PlayerEntityHandler(),
        // slot type 1 (turretHandlerIndex): listHandlerIndex is already owned by PlayerEntityHandler
        visible: new EntityHandler(1)
    };

    static get(val: string | number) {
        return this.players.handler.get(val);
    }

    static add(player: Player) {
        this.players.handler.add(player);
    }

    static remove(player: Player) {
        this.players.handler.remove(player.id);
        this.players.visible.remove(player.sid);
    }

    static removeAll() {
        this.players.handler.removeAll();
        this.players.visible.removeAll();
    }
}