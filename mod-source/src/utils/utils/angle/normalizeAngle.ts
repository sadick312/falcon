const TWO_PI = Math.PI * 2;

export default function normalizeAngle(angle: number) {
    if (angle >= 0) {
        if (angle < TWO_PI) return angle + 0;
        const wrapped = angle - TWO_PI;
        if (wrapped < TWO_PI) return wrapped;
    } else if (angle > -TWO_PI) {
        const wrapped = angle + TWO_PI;
        return wrapped < TWO_PI ? wrapped : 0;
    }
    return ((angle % TWO_PI) + TWO_PI) % TWO_PI;
}