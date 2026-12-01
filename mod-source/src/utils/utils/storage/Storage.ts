/**
 * localStorage that never throws (L-03). It throws when the browser blocks site data (privacy settings, some
 * embedded frames) or is full; Falcon then runs with defaults instead of stopping halfway through startup.
 * Same key names as before: this only wraps the calls.
 */
const safeStorage = {
    get(key: string): string | null {
        try {
            return localStorage.getItem(key);
        } catch {
            return null;
        }
    },
    set(key: string, value: string) {
        try {
            localStorage.setItem(key, value);
        } catch (err) {
            console.warn(`[Falcon] Couldn't save '${key}' (browser storage blocked or full).`, err);
        }
    },
    remove(key: string) {
        try {
            localStorage.removeItem(key);
        } catch {
            // Nothing stored that we could reach, so nothing to remove.
        }
    }
};

export default safeStorage;
