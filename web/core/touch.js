// The fingers that are on a surface: how far apart the first two are, and the middle between them.

export class Fingers {
    #at = new Map();

    // Only a touch is a finger; a mouse or a pen is not counted
    down(event) {
        if (event.pointerType !== 'touch') return false;
        this.#at.set(event.pointerId, [event.clientX, event.clientY]);
        return true;
    }

    move(event) {
        if (!this.#at.has(event.pointerId)) return false;
        this.#at.set(event.pointerId, [event.clientX, event.clientY]);
        return true;
    }

    up(event) {
        this.#at.delete(event.pointerId);
    }

    get count() {
        return this.#at.size;
    }

    get pair() {
        const [[ax, ay], [bx, by]] = [...this.#at.values()];
        return { distance: Math.hypot(bx - ax, by - ay), x: (ax + bx) / 2, y: (ay + by) / 2 };
    }
}
