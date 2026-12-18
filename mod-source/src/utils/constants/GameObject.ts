import { Entity } from "@constants/Entity";
import items from "@constants/items";
import { GameObjectSimulationState } from "@simulation/SimulationStates";

export default class GameObject implements Entity {
    isFakeObject = false;

    sid: number = -1;
    listHandlerIndex: number = -1;
    turretHandlerIndex: number = -1;

    name: string;
    id: number;

    xWiggle: number = 0;
    yWiggle: number = 0;

    // Keep the simulation snapshot stable until the next sync.
    private simulationDirty = false;
    private _active = true;
    get active() { return this._active; }
    set active(v: boolean) {
        this._active = v;
        this.simulationDirty = true;
    }

    blocker: number;
    layer: number = 0;

    isItem: boolean;

    ignoreCollision: boolean;
    hideFromEnemy: boolean;
    private _isGhost = false;
    get isGhost() { return this._isGhost; }
    set isGhost(v: boolean) {
        this._isGhost = v;
        this.simulationDirty = true;
    }
    private _willBreak = false;
    get willBreak() { return this._willBreak; }
    set willBreak(v: boolean) {
        this._willBreak = v;
        this.simulationDirty = true;
    }
    totalDamagePotential = 0;
    isBreaking = false;

    dmg: number;
    pDmg: number;
    projDmg: boolean;
    colDiv: number;

    trap: boolean;
    zIndex: number;

    pps: number;
    turnSpeed: number;

    healCol: number;
    teleport: boolean;
    boostSpeed: number;
    projectile: number;
    shootRange: number;
    shootRate: number;
    spawnPoint: boolean;
    hasHealth: boolean;

    ownerSID: number | undefined;
    reload = 1;

    isGameObject: true = true;

    private _health = 0;
    get health() { return this._health; }
    set health(v: number) {
        this._health = v;
        this.simulationDirty = true;
    }
    maxHealth: number;
    globalAlphaDelta = 1;
    playerDamageDealt = 0;

    private _dir = 0;
    get dir() { return this._dir; }
    set dir(v: number) {
        this._dir = v;
        this.simulationDirty = true;
    }

    constructor(
        public x: number,
        public y: number,
        dir: number,
        public scale: number,
        public type: number,
        itemId: number,
        ownerSID?: number
    ) {
        this._dir = dir;
        const data = items.list[itemId] || {};
        const group = data.group;

        this.layer = 2;

        if (group) {
            this.layer = group.layer;
        } else if (this.type === 0) {
            this.layer = 3;
        } else if (this.type === 2) {
            this.layer = 0;
        } else if (this.type === 4) {
            this.layer = -1;
        }

        this.ownerSID = ownerSID;

        this.isItem = typeof itemId === "number";

        this.id = data.id!;
        this.blocker = data.blocker ?? 0;

        this._health = data.health ?? Infinity;
        this.maxHealth = data.health ?? Infinity;
        this.hasHealth = isFinite(this.health);

        this.name = data.name ?? "";
        this.colDiv = data.colDiv ?? 1;
        this.ignoreCollision = data.ignoreCollision ?? false;
        this.hideFromEnemy = data.hideFromEnemy ?? false;
        this.projDmg = data.projDmg ?? false;
        this.dmg = data.dmg ?? 0;
        this.pDmg = data.pDmg ?? 0;
        this.pps = data.pps ?? 0;
        this.zIndex = data.zIndex ?? 0;
        this.turnSpeed = data.turnSpeed ?? 0;
        this.trap = data.trap ?? false;
        this.healCol = data.healCol ?? 0;
        this.teleport = data.teleport ?? false;
        this.boostSpeed = data.boostSpeed ?? 0;
        this.projectile = data.projectile ?? -1;
        this.shootRange = data.shootRange ?? 0;
        this.shootRate = data.shootRate ?? 0;
        this.spawnPoint = data.spawnPoint ?? false;

        this.simpleScale = this.isItem ||
            (type >= 2 && type <= 4 && (type | 0) === type);

        this.cachedScale = this.scale * (this.simpleScale ? 1 : 0.6) * this.colDiv;
        this.placementScale = this.blocker || this.getScale(.6, this.isItem);
        this.placementRadius = Math.max(
            this.blocker || this.scale,
            this.placementScale
        );

        this.simulationState = {
            active: this.active,
            sid: this.sid,
            x,
            y,
            scale: this.cachedScale,
            type,
            dmg: this.dmg,
            teleport: this.teleport,
            boostSpeed: this.boostSpeed,
            ignoreCollision: this.ignoreCollision,
            trap: this.trap,
            health: this.health,
            ownerSID,
            dir,
            willBreak: this.willBreak
        };
    }

    private readonly simpleScale: boolean;
    readonly cachedScale: number;
    readonly placementScale: number;
    readonly placementRadius: number;
    private readonly simulationState: GameObjectSimulationState;

    getScale(sM = 1, ig = false): number {
        if (sM === 1 && !ig) return this.cachedScale;

        const base = this.scale * (this.simpleScale ? 1 : 0.6 * sM);
        return ig ? base : base * this.colDiv;
    }

    deactivate() {
        this.active = false;
        this.simulationState.active = false;
    }

    syncSimulationState(): void {
        if (!this.simulationDirty) return;
        this.simulationDirty = false;
        const state = this.simulationState;
        state.active = this.isGhost ? false : this.active;
        state.dir = this.dir;
        state.health = this.health;
        state.willBreak = this.willBreak;
    }

    getSimulationState(): Readonly<GameObjectSimulationState> {
        this.simulationState.sid = this.sid;
        this.syncSimulationState();
        return this.simulationState;
    }

    update(delta: number) {
        if (this.xWiggle || this.yWiggle) {
            const decay = Math.pow(0.99, delta);
            if (this.xWiggle) {
                this.xWiggle *= decay;
                if (this.xWiggle > -0.01 && this.xWiggle < 0.01) this.xWiggle = 0;
            }
            if (this.yWiggle) {
                this.yWiggle *= decay;
                if (this.yWiggle > -0.01 && this.yWiggle < 0.01) this.yWiggle = 0;
            }
        }
        if (this.turnSpeed) this.dir += this.turnSpeed * delta;
    }
}