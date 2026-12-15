const TWO_PI = Math.PI * 2;

export default function lerpAngle(a: number, b: number, t: number) {
    let shifted = b - a + Math.PI;
    if (shifted < 0 || shifted >= TWO_PI) {
        shifted = ((shifted % TWO_PI) + TWO_PI) % TWO_PI;
    }
    return a + (shifted - Math.PI) * t;
}