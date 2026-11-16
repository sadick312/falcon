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
