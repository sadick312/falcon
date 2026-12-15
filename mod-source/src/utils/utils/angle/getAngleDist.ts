const TWO_PI = Math.PI * 2;

export default function getAngleDist(a: number, b: number) {
    let diff = Math.abs(a - b);
    if (diff >= TWO_PI) diff %= TWO_PI;
    return diff > Math.PI ? TWO_PI - diff : diff;
}