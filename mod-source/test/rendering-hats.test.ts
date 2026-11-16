import { describe, expect, it, vi } from "vitest";
import RendererUtils from "@rendering/RendererUtils";

const ctx = () => ({ drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), rotate: vi.fn(), translate: vi.fn() }) as unknown as CanvasRenderingContext2D;

describe("renderSkin", () => {
    it("unknown hat id: draws nothing, does not throw", () => {
        const c = ctx();
        expect(() => RendererUtils.renderSkin(9999, c, { skinRot: 1 } as never)).not.toThrow();
        expect(c.drawImage).not.toHaveBeenCalled();
    });

    it("top sprite spins only when spinHats is on", () => {
        const old = RendererUtils.spinHats;
        for (const on of [true, false]) {
            RendererUtils.spinHats = on;
            const c = ctx();
            RendererUtils.renderSkin(11, c, { skinRot: 1 } as never); // Windmill Hat has a top sprite
            expect((c.rotate as ReturnType<typeof vi.fn>).mock.calls.length).toBe(on ? 1 : 0);
        }
        RendererUtils.spinHats = old;
    });
});

describe("renderTail", () => {
    it("spin tail (Sawblade) rotates only with spinHats on and an owner", () => {
        const old = RendererUtils.spinHats;
        RendererUtils.accessSprites[16] = { isLoaded: true } as never;
        const spins = (on: boolean, owner?: object) => {
            RendererUtils.spinHats = on;
            const c = ctx();
            RendererUtils.renderTail(16, c, owner as never);
            return (c.rotate as ReturnType<typeof vi.fn>).mock.calls.length;
        };
        expect(spins(true, { skinRot: 1 })).toBe(1);
        expect(spins(false, { skinRot: 1 })).toBe(0);
        expect(spins(true)).toBe(0);
        RendererUtils.spinHats = old;
    });
});
