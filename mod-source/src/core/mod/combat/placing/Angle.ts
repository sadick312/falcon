const PIT_TRAP_ID = 15;

export default class Angle {
    isTrap: boolean;
    isSpike: boolean;

    grade = 0;
    priority = false;
    dontUse = false;

    // Ungraded player buffers never read these sets, so allocate each only on first access.
    #spikePush?: Set<number>;
    #pitSpike?: Set<number>;
    #kill?: Set<number>;

    get spikePush() { return this.#spikePush ??= new Set<number>(); }
    set spikePush(value: Set<number>) { this.#spikePush = value; }
    get pitSpike() { return this.#pitSpike ??= new Set<number>(); }
    set pitSpike(value: Set<number>) { this.#pitSpike = value; }
    get kill() { return this.#kill ??= new Set<number>(); }
    set kill(value: Set<number>) { this.#kill = value; }

    spikeTick = false;
    appleInsta = false;
    shameGrind = false;
    preplace = false;
    overlap = false;
    predict = false;
    replace = false;

    constructor(
        public x: number,
        public y: number,
        public scale: number,
        public angle: number,
        public id: number
    ) {
        const isTrap = id === PIT_TRAP_ID;
        this.isTrap = isTrap;
        this.isSpike = !isTrap;
    }

    redefine(
        x: number,
        y: number,
        scale: number,
        angle: number,
        id: number,
        isPreplacement = false,
        predict = false
    ) {
        this.x = x;
        this.y = y;
        this.scale = scale;
        this.angle = angle;
        this.id = id;

        const isTrap = id === PIT_TRAP_ID;
        this.isTrap = isTrap;
        this.isSpike = !isTrap;
        this.grade = 0;

        this.priority = false;
        this.dontUse = false;
        this.overlap = false;
        this.predict = predict;
        this.replace = false;

        // Most placement predictions skip grading, so these sets stay empty.
        if (this.#spikePush?.size) this.#spikePush.clear();
        if (this.#pitSpike?.size) this.#pitSpike.clear();
        if (this.#kill?.size) this.#kill.clear();

        this.spikeTick = false;
        this.appleInsta = false;
        this.shameGrind = false;
        this.preplace = isPreplacement;
    }
}
