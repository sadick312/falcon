import EntityHandler from "@constants/EntityHandler";
import items, { WEAPON_ID_MAP, WEAPON_VARIANT_MAP } from "@constants/items";
import Player from "@constants/Player";
import Projectile from "@constants/Projectile";
import SimulationProjectile from "@constants/SimulationProjectile";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerManager from "@core/logic/players/PlayerManager";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import GameEventTracker from "@core/mod/utils/GameEventTracker";
import ModManager from "@core/ModManager";
import PacketMap from "@root/utils/socket/PacketMap";
import getDistSq from "@utils/geometry/getDistSq";
import withinDist from "@utils/geometry/withinDist";
import inRange from "@utils/math/inRange";

export default class ProjectileManager {
    static simulationProjectiles = new EntityHandler<SimulationProjectile>();
    static projectiles = new EntityHandler<Projectile>();

    static update() {
        const projectiles = this.simulationProjectiles.all;

        for (let i = projectiles.length - 1; i >= 0; i--) {
            const projectile = projectiles[i];
            if (projectile.active) {
                projectile.update();
            }
            if (!projectile.active) {
                this.simulationProjectiles.remove(projectile.sid);
            }
        }

        // Prevent unbounded visual projectile list growth during sustained fire or hidden tabs
        const visual = this.projectiles.all;
        if (visual.length > 64) {
            for (let i = visual.length - 1; i >= 0; i--) {
                const proj = visual[i];
                if (!proj || !proj.active) {
                    if (proj) this.projectiles.remove(proj.sid);
                }
            }
        }
    }

    private static readonly shotGeneration = new WeakMap<Player, number>();

    static resetShots(player: Player) {
        player.projFired = 0;
        this.shotGeneration.set(player, (this.shotGeneration.get(player) ?? 0) + 1);
    }

    // Shots expire after SHOT_LIFETIME_TICKS brain ticks (was a 4 x 111 ms wall-clock setTimeout, which background
    // tab throttling and replay speed changes stretched or shrank). FIFO: every shot gets the same lifetime.
    private static readonly SHOT_LIFETIME_TICKS = 4;
    private static readonly pendingShots: { source: Player; generation: number | undefined; expireTick: number }[] = [];
    private static pendingShotsHead = 0;

    static expireShots(tick: number) {
        const queue = this.pendingShots;
        let head = this.pendingShotsHead;
        while (head < queue.length && queue[head].expireTick <= tick) {
            const shot = queue[head++];
            if (this.shotGeneration.get(shot.source) === shot.generation && shot.source.projFired > 0) shot.source.projFired--;
        }
        if (head === queue.length) {
            queue.length = 0;
            head = 0;
        } else if (head >= 64) {
            queue.splice(0, head);
            head = 0;
        }
        this.pendingShotsHead = head;
    }

    static clearPendingShots() {
        this.pendingShots.length = 0;
        this.pendingShotsHead = 0;
    }

    private static bulletPositionBuffer = { x: 0, y: 0 };
    private static turretPositionBuffer = { x: 0, y: 0 };

    static add(x: number, y: number, dir: number, range: number, speed: number, indx: number, layer: number, sid: number) {
        if (!Number.isInteger(indx) || !items.projectiles[indx] || !Number.isFinite(dir) ||
            !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(speed) || !Number.isFinite(range)) return;
        const tick = ModManager.tick;
        const visiblePlayers = PlayerManager.players.visible.all;
        const bulletPosition = this.bulletPositionBuffer;
        const turretPosition = this.turretPositionBuffer;

        const turretSpeed = speed === 1.5;
        let bulletPositionReady = false;

        if (turretSpeed) {
            turretPosition.x = x;
            turretPosition.y = y;
        }

        let source: Player | null = null;
        let isTurret = false;

        for (let i = 0, len = visiblePlayers.length; i < len; i++) {
            const player = visiblePlayers[i];
            if (!player) continue;
            const realPosition = player.real_position;

            if (turretSpeed && (withinDist(realPosition, turretPosition, 35) || withinDist(player.next_position, turretPosition, 35))) {
                source = player;
                isTurret = true;
                break;
            }

            const secondary = items.weapons[player.weaponData.secondary];
            if (!secondary || typeof secondary.projectile !== "number") continue;

            if (!bulletPositionReady) {
                bulletPosition.x = x - Math.cos(dir) * 70;
                bulletPosition.y = y - Math.sin(dir) * 70;
                bulletPositionReady = true;
            }

            if (withinDist(realPosition, bulletPosition, 35)) {
                source = player;
                break;
            }
        }

        let owner = -1;

        if (source) {
            GameEventTracker.updateTracker(source.sid, PacketMap.SERVER_TO_CLIENT.ADD_PROJECTILE);
            owner = source.sid;
            const hostile = !isTurret && !Client.isFriendly(source.sid);
            if (hostile) {
                source.projFired++;

                if (source.projFired > 1) {
                    DefenseSystem.isBeingBowInstaed = true;
                }

                this.pendingShots.push({ source, generation: this.shotGeneration.get(source), expireTick: tick + this.SHOT_LIFETIME_TICKS });
            }

            if (isTurret) {
                source.reloads[53] = 0;
                source.weaponData.lastTurretTickHit = tick;
            } else {
                const weaponID = speed == 1.6 ? 9 : speed == 2.5 ? 12 : speed == 2 ? 13 : 15;

                if (hostile && Client.player && ModManager.enemyData.rangedInstaThreats > 0 &&
                    (weaponID === WEAPON_ID_MAP.CROSSBOW || weaponID === WEAPON_ID_MAP.REPEATER_CROSSBOW)) {
                    const weaponData = source.weaponData;

                    if (weaponData.primary === WEAPON_ID_MAP.POLEARM && weaponData.primaryVariant >= WEAPON_VARIANT_MAP.DIAMOND &&
                        inRange(getDistSq(source.real_position, Client.player.real_position), 90000, 136900)) {
                        DefenseSystem.isBeingBowInstaed = true;
                        DefenseSystem.forceSoldierTicks += 3;
                        source.ignoreDamageConsideration = true;
                    }
                }

                source.reloads[weaponID] = 0;
                source.pendingHitWeapons.push(weaponID);
                source.weaponData.secondary = weaponID;
                source.weaponData.secondaryConfirmed = true;
                source.weaponData.lastSecondaryTickHit = tick;
            }

        } else if (speed === 1.5) {
            const allTurrets = ObjectManager.allTurrets.all;

            for (let i = 0, len = allTurrets.length; i < len; i++) {
                const gameObject = allTurrets[i];
                if (getDistSq(turretPosition, gameObject) > 5) continue;

                // turret object always has ownerSID defined (at least it should)
                owner = gameObject.ownerSID ?? -1;
                break;
            }
        }

        // did not assign source to projectile so just assume it is enemy
        let simProj = this.simulationProjectiles.get(sid);
        if (!simProj) {
            simProj = new SimulationProjectile(sid, indx, x, y, dir, speed, range, layer, owner);
            this.simulationProjectiles.add(simProj);
        } else {
            simProj.init(indx, x, y, dir, speed, range, layer, owner);
        }
        // Only shots that can hit us: our own and allied shots keep the timing ProjectileSyncer is tuned to.
        if (owner === -1 || !Client.isFriendly(owner)) simProj.skipSpawnSegment();

        const hadProj = this.projectiles.get(sid);
        if (hadProj) {
            hadProj.init(x, y, dir, range, speed, layer, indx);
        } else {
            const proj = new Projectile(x, y, dir, range, speed, sid, layer, indx);
            this.projectiles.add(proj);
        }
    }

    static remove(sid: number, range: number) {
        const proj = this.projectiles.get(sid);
        const simProj = this.simulationProjectiles.get(sid);

        if (proj) proj.range = range;
        if (simProj) simProj.active = false;
    }
}