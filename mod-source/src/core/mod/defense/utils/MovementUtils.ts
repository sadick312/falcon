import ScriptConfig from "@utils/config/ScriptConfig";

export default class MovementUtils {
    private static cachedDelta = ScriptConfig.SERVER_UPDATE_SPEED;
    private static cachedR = Math.pow(0.993, MovementUtils.cachedDelta);
    private static cachedLogR = Math.log(MovementUtils.cachedR);
    private static cachedInvOneMinusR = 1 / (1 - MovementUtils.cachedR);

    static getFrictionMult(accelX: number, accelY: number, delta: number) {
        if (!(delta > 0) || !Number.isFinite(delta)) return 0;
        let r = this.cachedR;
        let logR = this.cachedLogR;
        let invOneMinusR = this.cachedInvOneMinusR;

        if (delta !== this.cachedDelta) {
            r = Math.pow(0.993, delta);
            logR = Math.log(r);
            invOneMinusR = 1 / (1 - r);
            this.cachedDelta = delta;
            this.cachedR = r;
            this.cachedLogR = logR;
            this.cachedInvOneMinusR = invOneMinusR;
        }

        if (r === 1) return 0;

        const accelMagSq = accelX * accelX + accelY * accelY;

        let frictionMult = 0;

        if (accelMagSq >= .0001) {
            const n = Math.ceil(Math.log(.0001 / accelMagSq) / logR);
            frictionMult = (1 - Math.pow(r, n)) * invOneMinusR;
        }

        return frictionMult;
    }
}