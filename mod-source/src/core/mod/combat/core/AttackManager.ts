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
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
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
    private static followUpSid?: number;
    private static followUpTick = -1;
    private static deferredIndex = -1;

    private static attackQueue: Readonly<AttackQueue>[] = [];
    private static activeModule = -1;
    private static readonly queueOwners: number[] = [];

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
        // Dynamic plans (push, reverse insta, defensive knockback) now know their first hat.
        const skin = queue.sequence[0].skinData;
        if (!skin[1] && !HatSystem.canUseHat(skin[0])) return;
        const index = this.attackQueue.length;
        this.queueOwners[index] = this.activeModule;
        this.attackQueue.push(queue);
    }

    /** Hat our bull hit wears: Soldier with daggers, else Bull. */
    static getBullHitHat(primaryId: number) {
        return primaryId === WEAPON_ID_MAP.DAGGERS ? STORE_HAT_MAP.SOLDIER_HELMET : STORE_HAT_MAP.BULL_HELMET;
    }

    /** Melee damage of our bull hit: x1.5 only when Bull is really worn (storeEquip skips unowned hats; Soldier has no bonus). */
    static getBullHitDamage(dmg: number) {
        const player = Client.player;
        const wearsBull = !player.clowned && this.getBullHitHat(player.weapons[0]) === STORE_HAT_MAP.BULL_HELMET && !!player.skins[STORE_HAT_MAP.BULL_HELMET];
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

        firstAction.customAim = undefined;
        firstAction.tickMode = undefined;
        firstAction.noAttack = undefined;
        firstAction.wpnId = primaryId;
        firstAction.skinData[0] = attackHat;
        firstAction.skinData[1] = false;
        firstAction.aimType = "nearest";
        firstAction.reason = reason ?? "autoBullHit";
    }

    static hasCurrentAttack(): boolean {
        return this._currentAttackAction !== undefined;
    }

    static hasPendingAttack(): boolean {
        const head = this.currentAttackActionHead;
        return head < 2 && !this._currentAttackActions[head].dontUse;
    }

    static isAttacking() {
        return this.hasPendingAttack();
    }

    static setAttackAction(action: AttackAction) {
        if (this.isAttacking()) return;
        this._currentAttackAction = action;
    }

    static beginTick() {
        this._currentAttackAction = undefined;
        this.placeIntent.retrap = false;
        this.placeIntent.appleInstaIntent = false;
    }

    // Keep the pooled sequence intact. Manual holds are sampled again from input.
    static deferCurrentHit() {
        const index = this.currentAttackActionHead - 1;
        if (index < 0 || index > 1 || this._currentAttackActions[index] !== this._currentAttackAction) return;
        // Give the missing packet one more tick, then let modules re-evaluate
        // the target instead of pinning the queue behind unavailable gear.
        if (this.deferredIndex === index) return this.stopAttackAction();
        this.deferredIndex = index;
        this.currentAttackActionHead = index;
        this.followUpTick = ModManager.tick + 1;
        this._currentAttackAction = undefined;
    }

    static stopAttackAction() {
        this.currentAttackActionHead = 3;
        this.deferredIndex = -1;
        this._currentAttackAction = undefined;
        this.followUpSid = undefined;
        this.followUpTick = -1;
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
        if (!nearestEnemy.trap?.active || nearestEnemy.trap.isGhost) return;

        const intent = this.placeIntent;
        const preplacement = PlacementSystem.AutoPlacer.potentialPreplacements;

        if (preplacement.tick === ModManager.tick) {
            const placements = preplacement.placements;
            const count = Math.min(preplacement.count, placements.length);

            for (let i = 0; i < count; i++) {
                const item = placements[i];
                if (!item) continue;

                const itemData = items.list[item.id];
                if (!itemData) continue;

                const isSpike = itemData.dmg;
                const needsTrap = !intent.retrap && item.id === LIST_ID_MAP.PIT_TRAP;
                const needsApple = !intent.appleInstaIntent && isSpike && item.appleInsta;
                if (!needsTrap && !needsApple) continue;

                if (!withinDist(item, nearestEnemy.next_position, isSpike ? item.scale + 34 : 49)) continue;

                if (needsTrap) intent.retrap = true;
                if (needsApple) intent.appleInstaIntent = true;
                if (intent.retrap && intent.appleInstaIntent) break;
            }
        }

        if ((intent.retrap && intent.appleInstaIntent) || !Menu.getValue("autoPlacing") || !Menu.getValue("replacer")) return;

        const replacements = PlacementSystem.AutoReplacer.execute(Client.player, nearestEnemy.trap, true);
        if (replacements === undefined) return;

        for (let i = 0, len = replacements.length; i < len; i++) {
            const item = replacements[i];
            if (!item) continue;

            const isSpike = item.isSpike;
            const needsTrap = !intent.retrap && item.isTrap;
            const needsApple = !intent.appleInstaIntent && isSpike && item.appleInsta;
            if (!needsTrap && !needsApple) continue;

            if (!withinDist(item, nearestEnemy.next_position, isSpike ? item.scale + 34 : 49)) continue;

            if (needsTrap) intent.retrap = true;
            if (needsApple) intent.appleInstaIntent = true;
            if (intent.retrap && intent.appleInstaIntent) break;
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

        // Follow-ups and deferred hits belong to the same enemy on the next tick only.
        if (this.currentAttackActionHead < 2 && this.hasPendingAttack()) {
            const target = ModManager.enemyData.nearest;
            const next = this._currentAttackActions[this.currentAttackActionHead];
            const player = Client.player;
            if (player.clowned || !target || target.sid !== this.followUpSid || tick !== this.followUpTick ||
                !player.weapons.includes(next.wpnId) || (!next.noAttack && player.reloads[next.wpnId] !== 1))
                this.stopAttackAction();
        }

        const preserveFollowUp = this.currentAttackActionHead < 2 && this.hasPendingAttack();

        this.probePlacements();
        for (let i = 0; i < modulesLength; i++) {
            if (disabled[i]) continue;
            this.activeModule = i;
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
            this.activeModule = i;
            try {
                modules[i].run();
                this.moduleErrorStreak[i] = 0;
            } catch (error) {
                this.onModuleError(i, "run", error);
            }
        }
        this.activeModule = -1;

        if (!preserveFollowUp && attackQueue.length) {
            // Drop queues submitted by any module that threw during this tick.
            let write = 0;
            for (let i = 0; i < attackQueue.length; i++) {
                const owner = this.queueOwners[i];
                if (owner >= 0 && this.moduleFailedTick[owner] === tick) continue;
                attackQueue[write] = attackQueue[i];
                this.queueOwners[write] = owner;
                write++;
            }
            attackQueue.length = write;
        }

        if (!preserveFollowUp && attackQueue.length) {
            // Strict > preserves module order for equal grades.
            let bestQueue = attackQueue[0];
            let bestGrade = bestQueue.grade;

            for (let i = 1, len = attackQueue.length; i < len && bestGrade !== Infinity; i++) {
                const queue = attackQueue[i];
                if (queue.grade > bestGrade) {
                    bestQueue = queue;
                    bestGrade = queue.grade;
                }
            }

            AttackQueuePool.copySequenceOver(bestQueue.sequence, this._currentAttackActions)
            this.currentAttackActionHead = 0;
            this.deferredIndex = -1;
            this.followUpSid = ModManager.enemyData.nearest?.sid;
            this.followUpTick = tick + 1;
            bestQueue.onSelect?.();
        }

        const head = this.currentAttackActionHead;

        if (head < 2) {
            const action = this._currentAttackActions[head];
            this._currentAttackAction = action.dontUse ? undefined : action;
            this.currentAttackActionHead = head + 1;
            if (head === 0) this.followUpTick = tick + 1;
        } else {
            this._currentAttackAction = undefined;
        }
    }
}