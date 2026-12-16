import ScriptConfig from "@utils/config/ScriptConfig";

export default class MovementUtils {
    private static cachedDelta = ScriptConfig.SERVER_UPDATE_SPEED;
    private static cachedR = Math.pow(0.993, MovementUtils.cachedDelta);
    private static cachedLogR = Math.log(MovementUtils.cachedR);
    private static cachedInvOneMinusR = 1 / (1 - MovementUtils.cachedR);

    private static lastMagnitudeSq = NaN;
    private static lastMultiplier = 0;

    static getFrictionMult(accelX: number, accelY: number, delta: number) {
        if (!(delta > 0) || !Number.isFinite(delta)) return 0;
        const accelMagSq = accelX * accelX + accelY * accelY;
        if (!(accelMagSq >= .0001)) return 0;

        if (delta !== this.cachedDelta) {
            this.cachedDelta = delta;
            this.cachedR = Math.pow(0.993, delta);
            this.cachedLogR = Math.log(this.cachedR);
            this.cachedInvOneMinusR = 1 / (1 - this.cachedR);
            this.lastMagnitudeSq = NaN;
        }
        if (accelMagSq === this.lastMagnitudeSq) {
            return this.lastMultiplier;
        }

        const r = this.cachedR;
        if (r === 1) return 0;
        const n = Math.ceil(Math.log(.0001 / accelMagSq) / this.cachedLogR);
        this.lastMagnitudeSq = accelMagSq;
        this.lastMultiplier = (1 - Math.pow(r, n)) * this.cachedInvOneMinusR;
        return this.lastMultiplier;
    }
}