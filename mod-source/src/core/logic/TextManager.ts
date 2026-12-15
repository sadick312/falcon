
export class Text {
    life: number = TextManager.LIFE;
    alpha: number = 1;

    private scale: number;
    private originalScale: number = TextManager.SIZE;
    maxScale: number;

    private color: string;

    constructor(
        public x: number,
        public y: number,
        public text: string | number,
        type: number,
        public id: number
    ) {
        if (typeof text === "string") {
            this.color = "#ffffff";
        } else {
            if (type === -1) {
                this.color = "#ee5551";
            } else {
                this.color = text >= 0 ? "#ffffff" : "#8ecc51";
            }
        }

        this.scale = this.originalScale;
        this.maxScale = this.originalScale * 1.25;
    }

    private static readonly fontBySize: string[] = [];

    private cachedFontSize = -1;
    private cachedFont = "";
    private cachedNumber = NaN;
    private cachedDigits = "";

    getFont(): string {
        const size = (this.scale + 0.5) | 0;
        if (this.cachedFontSize !== size) {
            this.cachedFontSize = size;
            let font = Text.fontBySize[size];
            if (!font) {
                font = `${size}px Hammersmith One`;
                Text.fontBySize[size] = font;
            }
            this.cachedFont = font;
        }
        return this.cachedFont;
    }

    getColor(): string {
        return this.color;
    }

    getLabel(): string {
        const label = this.text;
        if (typeof label === "number") {
            if (this.cachedNumber !== label) {
                this.cachedNumber = label;
                this.cachedDigits = String(Math.abs(label));
            }
            return this.cachedDigits;
        }
        return label;
    }

    render(mainContext: CanvasRenderingContext2D, x = 0, y = 0) {
        mainContext.font = this.getFont();
        mainContext.fillStyle = this.color;
        mainContext.fillText(this.getLabel(), x, y);
    }

    update(delta: number) {
        if (!Number.isFinite(delta) || delta <= 0) return;
        this.life -= delta;

        if (typeof this.text === "string") {
            this.scale = 30;
            return;
        }

        this.y -= delta * TextManager.TEXT_SPEED;

        if (this.scale < this.maxScale) {
            this.scale = Math.min(this.maxScale, this.scale + delta * TextManager.UPSCALE_SPEED);

            if (this.scale >= this.maxScale) {
                this.maxScale = this.originalScale;
            }
        } else {
            this.scale -= delta * TextManager.UPSCALE_SPEED;

            if (this.scale <= this.maxScale) {
                this.scale = this.maxScale;
            }
        }

        if (this.life <= 375) {
            this.alpha = Math.max(0, this.life / 375);
        }
    }
}

export default class TextManager {
    static UPSCALE_SPEED = .07;
    static TEXT_SPEED = .13;
    static LIFE = 1250;
    static SIZE = 50;

    static texts: Map<number, Text> = new Map();

    // Stacked Text: server damage/heal texts on the same spot in one tick, merged into one number
    // Most ticks have only a handful of labels. Keep the original insertion
    // order and healing/damage split without formatting a string key per hit.
    private static readonly stacked: { x: number, y: number, value: number, type: number }[] = [];
    private static count = 0;

    static stack(x: number, y: number, value: number, type: number) {
        if (!Number.isFinite(value) || !Number.isFinite(x) || !Number.isFinite(y)) return;

        const negative = value < 0;

        for (let i = this.count - 1; i >= 0; i--) {
            const entry = this.stacked[i];
            if (entry.x === x && entry.y === y && (entry.value < 0) === negative) {
                entry.value += value;
                return;
            }
        }
        const slot = this.count++;
        const entry = this.stacked[slot];
        if (entry) {
            entry.x = x;
            entry.y = y;
            entry.value = value;
            entry.type = type;
        } else this.stacked[slot] = { x, y, value, type };
    }

    static flushStacked() {
        for (let i = 0; i < this.count; i++) {
            const entry = this.stacked[i];
            this.add(entry.x, entry.y, Math.round(entry.value), entry.type);
        }
        this.count = 0;
    }

    static reset() {
        this.count = 0;
        this.stacked.length = 0;
        this.texts.clear();
    }

    // counter, not random: a repeated random id overwrote a live text in the map
    private static nextId = 0;

    // only the render loop deletes expired texts, but a hidden tab stops rendering while packets keep adding them
    private static readonly MAX_TEXTS = 200;

    static add(x: number, y: number, text: number | string, type: number) {
        if (this.texts.size >= this.MAX_TEXTS) {
            const oldest = this.texts.keys().next(); // insertion order: lowest id first
            if (!oldest.done) this.texts.delete(oldest.value);
        }

        const id = this.nextId++;
        this.texts.set(id, new Text(x, y, text, type, id));
    }
}