export default class Stack<T> {
    private items: T[] = [];

    push(item: T) {
        if (typeof item === "undefined") return;
        this.items.push(item);
    }

    pop(): T | undefined {
        return this.items.pop();
    }

    isEmpty() {
        return this.items.length === 0;
    }

    clear() {
        this.items.length = 0;
    }
}