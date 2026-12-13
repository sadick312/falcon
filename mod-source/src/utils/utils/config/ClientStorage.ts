// A blocked origin or full quota should never interrupt startup or a Join click.
// Only failed writes are shadowed, so other keys continue using persistent storage.
export default class ClientStorage {
    private static readonly pending = new Map<string, string>();
    private static warned = false;

    private static warn() {
        if (this.warned) return;
        this.warned = true;
        console.warn("[Falcon] Browser storage unavailable. Some changes may last only until reload.");
    }

    static getItem(key: string) {
        const fallback = this.pending.get(key);
        if (fallback !== undefined) return fallback;
        try {
            return localStorage.getItem(key);
        } catch {
            this.warn();
            return null;
        }
    }

    static setItem(key: string, value: string) {
        try {
            localStorage.setItem(key, value);
            this.pending.delete(key);
        } catch {
            this.pending.set(key, value);
            this.warn();
        }
    }
}
