import AntiBuller from "@combat-modules/AntiBuller";
import AppleInstakiller from "@combat-modules/AppleInstakiller";
import AutoAttacker from "@combat-modules/AutoAttacker";
import AutoInstakiller from "@combat-modules/AutoInstakiller";
import AutoMeleeSyncer from "@combat-modules/AutoMeleeSyncer";
import AutoPusherStriker from "@combat-modules/AutoPushStriker";
import BarbarianKnockbacker from "@combat-modules/BarbarianKnockbacker";
import OneTicker from "@combat-modules/OneTicker";
import ProjectileSyncer from "@combat-modules/ProjectileSyncer";
import ShameGrinder from "@combat-modules/ShameGrinder";
import SpikeTicker from "@combat-modules/SpikeTicker";
import TurretAPAssister from "@combat-modules/TurretAPAssister";
import TurretGearKnockbacker from "@combat-modules/TurretGearKnockbacker";
import VelocityAttacker from "@combat-modules/VelocityAttacker";
import items, { LIST_ID_MAP, WEAPON_ID_MAP } from "@constants/items";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import AttackQueuePool, { AttackAction, AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import DefensiveKnockbacker from "@core/mod/defense/modules/DefensiveKnockbacker";
import ModModule from "@core/mod/utils/ModModule";
import ModManager from "@core/ModManager";
import Menu, { ChatLog } from "@menu/Menu";
import { SimulationResult } from "@simulation/MovementPhysicsSimulator";
import withinDist from "@utils/geometry/withinDist";

export default class AttackManager {
    static autoInstaToggle = false;
    private static _currentAttackActions: AttackAction[] = AttackQueuePool.createAttackSequence();
    private static _currentAttackAction: AttackAction | undefined;
    private static currentAttackActionHead = 3;

    private static attackQueue: Readonly<AttackQueue>[] = [];

    static spikeTicker = new SpikeTicker();
    static appleInstakiller = new AppleInstakiller();
    static shameGrinder = new ShameGrinder();
    static antiBuller = new AntiBuller();
    static oneTicker = new OneTicker();

    // name -> module, in run order (order is the grade tie-breaker). Names are written out because the
    // build minifies class names, and error logs / safe mode need readable ones.
    static modules: Record<string, ModModule> = {
        AntiBuller: this.antiBuller,
        AutoInstakiller: new AutoInstakiller(),
        AutoAttacker: new AutoAttacker(),
        ProjectileSyncer: new ProjectileSyncer(),
        AutoPusherStriker: new AutoPusherStriker(),
        TurretAPAssister: new TurretAPAssister(),
        VelocityAttacker: new VelocityAttacker(),
        DefensiveKnockbacker: new DefensiveKnockbacker(),
        AutoMeleeSyncer: new AutoMeleeSyncer(),
        TurretGearKnockbacker: new TurretGearKnockbacker(),
        BarbarianKnockbacker: new BarbarianKnockbacker(),
        // before Apple Insta: while it grinds the enemy's shame, Apple Insta waits (holdsAppleInsta)
        ShameGrinder: this.shameGrinder,
        AppleInstakiller: this.appleInstakiller,
        SpikeTicker: this.spikeTicker,
        OneTicker: this.oneTicker
    };
    private static readonly moduleList = Object.values(this.modules);
    private static readonly moduleNames = Object.keys(this.modules);

    // Per-module error isolation, same rule as ModManager.safe: one throwing module no longer skips the
    // others; after SAFE_MODE_THRESHOLD failing ticks in a row only that module is turned off (until death).
    private static readonly moduleErrorCount = new Uint32Array(this.moduleList.length);
    private static readonly moduleErrorStreak = new Uint32Array(this.moduleList.length);
    private static readonly moduleFailedTick = new Float64Array(this.moduleList.length).fill(-1);
    private static readonly moduleDisabled = new Uint8Array(this.moduleList.length);

    static get currentAttackActions(): Readonly<AttackAction>[] {
        return this._currentAttackActions;
    }

    static get currentAttackAction(): Readonly<AttackAction | undefined> {
        return this._currentAttackAction;
    }

    static checkForAutoPushingStatus() {
        if (!AutoPusher.autoPushing) return false;

        const theSpike = AutoPusher.theSpike;
        const enemy = ModManager.enemyData.nearest;

        if (!enemy) return false; // shouldn't happen but to keep TS from screaming at me
        if (!theSpike) return false;
        return withinDist(enemy.real_position, theSpike, 36 + theSpike.scale);
    }

    static gradeAttackQueue(queue: AttackQueue, simResult: SimulationResult) {
        queue.grade += simResult.spikesHit;
        if (simResult.pitTrapped) queue.grade += 4;
        if (simResult.oneTicked) queue.grade = Infinity;
    }

    static addAttackQueue(queue: AttackQueue) {
        this.attackQueue.push(queue);
    }

    /** Hat our bull hit wears: Soldier with daggers, else Bull. */
    static getBullHitHat(primaryId: number) {
        return primaryId === WEAPON_ID_MAP.DAGGERS ? STORE_HAT_MAP.SOLDIER_HELMET : STORE_HAT_MAP.BULL_HELMET;
    }

    /** Melee damage of our bull hit: x1.5 only when Bull is really worn (storeEquip skips unowned hats; Soldier has no bonus). */
    static getBullHitDamage(dmg: number) {
        const player = Client.player;
        const wearsBull = this.getBullHitHat(player.weapons[0]) === STORE_HAT_MAP.BULL_HELMET && !!player.skins[STORE_HAT_MAP.BULL_HELMET];
        return wearsBull ? dmg * 1.5 : dmg;
    }

    static prepareBullHitSequence(seq: AttackAction[], reason?: string) {
        const player = Client.player;
        const primaryId = player.weapons[0];
        const attackHat = this.getBullHitHat(primaryId);

        const firstAction = seq[0];
        const secondAction = seq[1];

        firstAction.dontUse = false;
        secondAction.dontUse = true;

        firstAction.wpnId = primaryId;
        firstAction.skinData[0] = attackHat;
        firstAction.skinData[1] = false;
        firstAction.aimType = "nearest";
        firstAction.reason = reason ?? "autoBullHit";
    }

    static isAttacking() {
        return this.currentAttackActionHead < 2 && !this._currentAttackActions[this.currentAttackActionHead].dontUse;
    }

    static setAttackAction(action: AttackAction) {
        if (this.isAttacking()) return;
        this._currentAttackAction = action;
    }

    static stopAttackAction() {
        this.currentAttackActionHead = 3;
        this._currentAttackAction = undefined;
    }

    static placeIntent = {
        retrap: false,
        appleInstaIntent: false
    };

    private static probePlacements() {
        const nearestEnemy = ModManager.enemyData.nearest;
        this.placeIntent.retrap = false;
        this.placeIntent.appleInstaIntent = false;

        if (!nearestEnemy) return;
        if (!nearestEnemy.trap) return;

        const spikeCollisionScale = items.list[Client.player.items[2]].scale + 34;
        const preplacement = PlacementSystem.AutoPlacer.potentialPreplacements;

        for (let i = 0; i < preplacement.count; i++) {
            const item = preplacement.placements[i];
            const itemData = items.list[item.id];

            const isTrap = item.id === LIST_ID_MAP.PIT_TRAP;
            const isSpike = itemData.dmg;
            const isOverlapping = withinDist(item, nearestEnemy.next_position, isSpike ? spikeCollisionScale : 49);

            if (!isOverlapping) continue;
            if (isTrap) this.placeIntent.retrap = true;
            if (isSpike && item.appleInsta) this.placeIntent.appleInstaIntent = true;
        }

        const replacements = PlacementSystem.AutoReplacer.execute(Client.player, nearestEnemy.trap, true);
        if (replacements === undefined) return;

        for (let i = 0; i < replacements.length; i++) {
            const item = replacements[i];
            const isTrap = item.isTrap;
            const isSpike = item.isSpike;
            const isOverlapping = withinDist(item, nearestEnemy.next_position, isSpike ? spikeCollisionScale : 49);

            if (!isOverlapping) continue;
            if (isTrap) this.placeIntent.retrap = true;
            if (isSpike && item.appleInsta) this.placeIntent.appleInstaIntent = true;
        }
    }

    static resetModuleErrors() {
        this.moduleErrorStreak.fill(0);
        this.moduleFailedTick.fill(-1);
        this.moduleDisabled.fill(0);
    }

    private static onModuleError(i: number, phase: string, error: unknown) {
        const name = this.moduleNames[i];
        const count = ++this.moduleErrorCount[i];
        // first error, then every 100th, so a broken module cannot flood the console
        if (count === 1 || count % 100 === 0)
            console.error(`[Falcon] combat module "${name}" ${phase} threw (x${count}, tick ${ModManager.tick}):`, error);

        this.moduleFailedTick[i] = ModManager.tick;
        if (++this.moduleErrorStreak[i] < ModManager.SAFE_MODE_THRESHOLD) return;

        this.moduleDisabled[i] = 1;
        const msg = `Safe mode: combat module "${name}" failed ${ModManager.SAFE_MODE_THRESHOLD} ticks in a row and was turned off until you respawn.`;
        console.error(`[Falcon] ${msg}`);
        Menu.addChatLog(new ChatLog(msg));
    }

    static main() {
        const attackQueue = this.attackQueue;
        const modules = this.moduleList;
        const modulesLength = modules.length;
        const disabled = this.moduleDisabled;
        const tick = ModManager.tick;
        attackQueue.length = 0;

        this.probePlacements();
        for (let i = 0; i < modulesLength; i++) {
            if (disabled[i]) continue;
            try {
                modules[i].init();
                modules[i].update();
            } catch (error) {
                this.onModuleError(i, "update", error);
            }
        }

        for (let i = 0; i < modulesLength; i++) {
            // a module whose update threw this tick is half-updated: don't let it act on that state
            if (disabled[i] || this.moduleFailedTick[i] === tick) continue;
            try {
                modules[i].run();
                this.moduleErrorStreak[i] = 0;
            } catch (error) {
                this.onModuleError(i, "run", error);
            }
        }

        if (attackQueue.length) {
            // pick the highest grade; strict > keeps module order as the tie-breaker
            let bestQueue = attackQueue[0];
            for (let i = 1, len = attackQueue.length; i < len; i++) {
                if (attackQueue[i].grade > bestQueue.grade) bestQueue = attackQueue[i];
            }

            AttackQueuePool.copySequenceOver(bestQueue.sequence, this._currentAttackActions)
            this.currentAttackActionHead = 0;
            bestQueue.onSelect?.();
        }

        if (this.currentAttackActionHead < 2) {
            this._currentAttackAction = this.currentAttackActions[this.currentAttackActionHead];
            if (this._currentAttackAction.dontUse) this._currentAttackAction = undefined;
        } else {
            this._currentAttackAction = undefined;
        }

        if (this.currentAttackActionHead < 2) {
            this.currentAttackActionHead++;
        }
    }
}