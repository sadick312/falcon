import { Entity } from "@constants/Entity";
import GameObject from "@constants/GameObject";
import items from "@constants/items";
import Player from "@constants/Player";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerManager from "@core/logic/players/PlayerManager";
import ScriptConfig from "@utils/config/ScriptConfig";
import getDistSq from "@utils/geometry/getDistSq";
import lineInRect from "@utils/geometry/lineInRect";

export default class SimulationProjectile implements Entity {
    turretHandlerIndex: number = -1;

    dmg: number;
    scale: number;
    active = true;
    private cosDir: number;
    private sinDir: number;

    constructor(
        public sid: number,
        public indx: number,
        public x: number, public y: number,
        public dir: number,
        public speed: number,
        public range: number,
        public layer: number,
        public ownerSID: number
    ) {
        const data = items.projectiles[indx];
        this.dmg = data.dmg;
        this.scale = data.scale;
        this.cosDir = Math.cos(dir);
        this.sinDir = Math.sin(dir);
    }

    init(
        indx: number,
        x: number, y: number,
        dir: number,
        speed: number,
        range: number,
        layer: number,
        ownerSID: number
    ) {
        this.indx = indx;
        this.x = x;
        this.y = y;
        this.dir = dir;
        this.cosDir = Math.cos(dir);
        this.sinDir = Math.sin(dir);
        this.speed = speed;
        this.range = range;
        this.layer = layer;
        this.ownerSID = ownerSID;
        this.active = true;

        const data = items.projectiles[indx];
        this.dmg = data.dmg;
        this.scale = data.scale;
    }

    listHandlerIndex = -1;
    private static readonly hitBuffer: (GameObject | Player)[] = [];

    private handleMovement(dt: number) {
        const tmpSpeed = this.speed * dt;

        this.x += tmpSpeed * this.cosDir;
        this.y += tmpSpeed * this.sinDir;
        this.range -= tmpSpeed;

        if (this.range <= 0) {
            this.x += this.range * this.cosDir;
            this.y += this.range * this.sinDir;
            this.range = 0;
            this.active = false;
        }
    }

    private gatherCollisions(tmpSpeed: number) {
        const hitList = SimulationProjectile.hitBuffer;
        hitList.length = 0;
        const endX = this.x + tmpSpeed * this.cosDir;
        const endY = this.y + tmpSpeed * this.sinDir;
        const players = PlayerManager.players.visible.all;
        const gameObjects = ObjectManager.pool.closeObjects;

        for (let i = 0, len = players.length; i < len; i++) {
            const player = players[i];
            if (!player) continue;
            const playerPos = player.real_position;
            const playerNext = player.next_position;
            const isEnemy = this.ownerSID === -1 ? Client.isFriendly(player.sid) : !Client.isTeam(player, this.ownerSID);

            if (isEnemy) {
                if (player.sid === Client.mySID && lineInRect(
                    playerNext.x - 35, playerNext.y - 35,
                    playerNext.x + 35, playerNext.y + 35,
                    this.x, this.y,
                    endX,
                    endY,
                )) {
                    hitList.push(player);
                    continue;
                }

                if (lineInRect(
                    playerPos.x - 35, playerPos.y - 35,
                    playerPos.x + 35, playerPos.y + 35,
                    this.x, this.y,
                    endX,
                    endY,
                )) {
                    hitList.push(player);
                }
            }
        }

        for (let i = 0, len = gameObjects.length; i < len; i++) {
            const gameObject = gameObjects[i];
            if (!gameObject?.active || gameObject.isGhost || this.layer > gameObject.layer || gameObject.ignoreCollision) continue;
            const tmpScale = gameObject.getScale();

            if (lineInRect(
                gameObject.x - tmpScale, gameObject.y - tmpScale,
                gameObject.x + tmpScale, gameObject.y + tmpScale,
                this.x, this.y,
                endX,
                endY
            )) {
                hitList.push(gameObject);
            }
        }

        return hitList;
    }

    private resolveCollisions(hitList: (GameObject | Player)[]) {
        if (hitList.length === 0) return;

        let hitObj: GameObject | Player = hitList[0];
        let shortDistSq = Infinity;

        for (let i = 0, len = hitList.length; i < len; i++) {
            const obj = hitList[i];
            const distSq = obj instanceof Player ?
                obj.sid === Client.mySID ?
                    Math.min(getDistSq(this, obj.next_position), getDistSq(this, obj.real_position)) :
                    getDistSq(this, obj.real_position) : getDistSq(this, obj);

            if (distSq <= shortDistSq) {
                shortDistSq = distSq;
                hitObj = obj;
            }
        }

        if (hitObj instanceof Player) {
            hitObj.projDamages.push(this.dmg);
        }

        hitList.length = 0;
        this.active = false;
        this.range = 0;
    }

    /**
     * The server checks [P0, P0+s] on the spawn update without moving (skipMov), so by the time the add packet
     * arrives that segment is done. Moving once here makes the next update() check the segment the server checks
     * next, so projDamages predicts the next update instead of one update late.
     */
    skipSpawnSegment(dt: number = ScriptConfig.SERVER_UPDATE_SPEED) {
        if (this.active && Number.isFinite(dt) && dt > 0) this.handleMovement(dt);
    }

    update(dt: number = ScriptConfig.SERVER_UPDATE_SPEED) {
        if (!this.active || !Number.isFinite(dt) || dt <= 0) return;
        const travel = Math.min(this.range, this.speed * dt);
        if (!(travel > 0) || !Number.isFinite(travel)) {
            this.active = false;
            return;
        }
        const hitList = this.gatherCollisions(travel);
        this.resolveCollisions(hitList);
        if (this.active) this.handleMovement(dt);
    }
}