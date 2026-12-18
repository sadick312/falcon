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
import ComboTelemetry from "@core/utils/ComboTelemetry";
import Menu, { ChatLog } from "@menu/Menu";
import { SimulationResult } from "@simulation/MovementPhysicsSimulator";
import withinDist from "@utils/geometry/withinDist";

export default class AttackManager {
    static autoInstaToggle = false;
    private static _currentAttackActions: AttackAction[] = AttackQueuePool.createAttackSequence();
    private static _currentAttackAction: AttackAction | undefined;
    private static currentAttackActionHead = 3;
    private static followUpSid?: number;
    private static followUpTrapSid?: number;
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

    // name -> module, in run order (ties: lower cost, then order). Names are written out because the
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
        // Multi-target push can drive an enemy that is not the nearest one.
        const enemy = AutoPusher.targetEnemy ?? ModManager.enemyData.nearest;

        if (!enemy) return false; // shouldn't happen but to keep TS from screaming at me
        if (!theSpike) return false;
        return withinDist(enemy.real_position, theSpike, 36 + theSpike.scale);
    }

    static gradeAttackQueue(queue: AttackQueue, simResult: SimulationResult) {
        queue.grade += simResult.spikesHit;
        if (simResult.pitTrapped) queue.grade += 4;
        // N1: a kill by damage alone (e.g. ATOS insta with no spike) is still a kill, not grade 0.
        const enemyHealth = ModManager.enemyData.nearest?.health;
        if (simResult.oneTicked || (enemyHealth !== undefined && enemyHealth > 0 && simResult.totalDamage >= enemyHealth))
            queue.grade = Infinity;
    }

    static addAttackQueue(queue: AttackQueue) {
        // Dynamic plans (push, reverse insta, defensive knockback) now know their first hat.
        // Filter before ranking so a stale high-grade offer cannot bury a usable plan.
        // Infinity is the intentional grade for a lethal hit. Setup steps need no reload.
        const first = queue.sequence[0];
        const player = Client.player;
        const target = ModManager.enemyData.nearest;
        const skin = first.skinData;
        const rejected = first.dontUse || Number.isNaN(queue.grade) || !Number.isFinite(queue.cost) ? "invalidPlan"
            : !target || target.visible === false || target.health <= 0 ? "targetLost"
            : player.weapons[0] !== first.wpnId && player.weapons[1] !== first.wpnId ? "weaponLost"
            : !first.noAttack && player.reloads[first.wpnId] !== 1 ? "reloading"
            : first.aimType === "enemy-trap" && (!target.trap?.active || target.trap.isGhost) ? "trapLost"
            : !skin[1] && !HatSystem.canUseHat(skin[0]) ? "defenseHat" : "";
        if (rejected) {
            if (ComboTelemetry.enabled) ComboTelemetry.onReject(rejected);
            return;
        }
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
        this.antiBuller.consider = false;
        if (this.oneTicker.tapMode && (!Menu.getValue("dynamicOneTick") || !ModManager.enemyData.nearest))
            this.oneTicker.tapMode = false;
        this.placeIntent.retrap = false;
        this.placeIntent.appleInstaIntent = false;
    }

    // Keep the pooled sequence intact. Manual holds are sampled again from input.
    static deferCurrentHit() {
        const index = this.currentAttackActionHead - 1;
        if (index < 0 || index > 1 || this._currentAttackActions[index] !== this._currentAttackAction) return;
        // Give the missing packet one more tick, then let modules re-evaluate
        // the target instead of pinning the queue behind unavailable gear.
        if (this.deferredIndex === index) return this.stopAttackAction("equipTimeout");
        this.deferredIndex = index;
        this.currentAttackActionHead = index;
        this.followUpTick = ModManager.tick + 1;
        this._currentAttackAction = undefined;
    }

    /** `why` only labels the cancel for ComboTelemetry. */
    static stopAttackAction(why = "stopAttackAction") {
        if (ComboTelemetry.enabled) ComboTelemetry.onCancel(why);
        this.currentAttackActionHead = 3;
        this.deferredIndex = -1;
        this._currentAttackAction = undefined;
        this.followUpSid = undefined;
        this.followUpTrapSid = undefined;
        this.followUpTick = -1;
    }

    static placeIntent = {
        retrap: false,
        appleInstaIntent: false
    };

    private static probePlacements() {
        const intent = this.placeIntent;
        intent.retrap = false;
        intent.appleInstaIntent = false;

        const nearestEnemy = ModManager.enemyData.nearest;
        const trap = nearestEnemy?.trap;
        if (!nearestEnemy || !trap?.active || trap.isGhost) return;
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
        // CB1 (toggle "leanAppleInstaPeek"): the replacement peek below is a full AngleFinder + grading pass. Only
        // AppleInstakiller reads its result (appleInstaIntent), and only with Apple Insta on and a Great Hammer.
        // retrap is only read by AutoInstakiller, which already stops while the enemy is trapped (the only case here).
        if (Menu.getValue("leanAppleInstaPeek") &&
            (!Menu.getValue("appleInsta") || Client.player.weapons[1] !== WEAPON_ID_MAP.GREAT_HAMMER)) return;

        const replacements = PlacementSystem.AutoReplacer.execute(Client.player, trap, true);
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

        if (this.moduleFailedTick[i] !== ModManager.tick - 1) this.moduleErrorStreak[i] = 0;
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
        let preserveFollowUp = this.currentAttackActionHead < 2 && this.hasPendingAttack();
        if (preserveFollowUp) {
            const target = ModManager.enemyData.nearest;
            const next = this._currentAttackActions[this.currentAttackActionHead];
            const player = Client.player;
            // Keep the original first-match order and expose why the sequence ended.
            const cancelled = player.clowned ? "clowned"
                : !target || target.sid !== this.followUpSid || target.visible === false || target.health <= 0 ? "targetLost"
                : tick !== this.followUpTick ? "tickExpired"
                : !next.skinData[1] && !HatSystem.canUseHat(next.skinData[0]) ? "defenseHat"
                : next.reason === "oneTick" && (player.trap || !Menu.getValue("dynamicOneTick")) ? "oneTickBlocked"
                : next.aimType === "enemy-trap" && (!target.trap?.active || target.trap.isGhost || target.trap.sid !== this.followUpTrapSid) ? "trapLost"
                : !player.weapons.includes(next.wpnId) ? "weaponLost"
                : !next.noAttack && player.reloads[next.wpnId] !== 1 ? "reloading" : "";
            if (cancelled) {
                this.stopAttackAction(cancelled);
                preserveFollowUp = false;
            }
        }

        this.probePlacements();
        for (let i = 0; i < modulesLength; i++) {
            if (disabled[i]) continue;
            this.activeModule = i;
            try {
                const module = modules[i];
                module.init();
                module.update();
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
            } catch (error) {
                this.onModuleError(i, "run", error);
            }
        }
        this.activeModule = -1;

        let bestOwner = -1;
        let bestQueue: Readonly<AttackQueue> | undefined;
        if (!preserveFollowUp && attackQueue.length) {
            // Drop queues submitted by any module that threw during this tick.
            const owners = this.queueOwners;
            let write = 0;
            for (let i = 0, len = attackQueue.length; i < len; i++) {
                const owner = owners[i];
                if (owner >= 0 && this.moduleFailedTick[owner] === tick) continue;
                const queue = attackQueue[i];
                if (write !== i) {
                    attackQueue[write] = queue;
                    owners[write] = owner;
                }
                write++;

                // N3: equal grades (e.g. two kills) go to the cheaper plan; equal cost keeps module order.
                if (!bestQueue || queue.grade > bestQueue.grade ||
                    (queue.grade === bestQueue.grade && queue.cost < bestQueue.cost)) {
                    bestQueue = queue;
                    bestOwner = owner;
                }
            }
            if (write !== attackQueue.length) attackQueue.length = write;
        }

        if (bestQueue) {
            AttackQueuePool.copySequenceOver(bestQueue.sequence, this._currentAttackActions);
            this.currentAttackActionHead = 0;
            this.deferredIndex = -1;
            const target = ModManager.enemyData.nearest;
            this.followUpSid = target?.sid;
            this.followUpTrapSid = target?.trap?.sid;
            this.followUpTick = tick + 1;
            if (bestQueue.onSelect) {
                try {
                    bestQueue.onSelect();
                } catch (error) {
                    // A callback may have side effects. Never run another plan on that partial state.
                    this.stopAttackAction("selectionFailed");
                    if (ComboTelemetry.enabled) ComboTelemetry.onReject("selectionFailed");
                    if (bestOwner >= 0) this.onModuleError(bestOwner, "onSelect", error);
                    else throw error;
                    return;
                }
            }
            if (ComboTelemetry.enabled) ComboTelemetry.onQueueStart(this._currentAttackActions);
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
