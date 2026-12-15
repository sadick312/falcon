import items, { IProjectile } from "@constants/items";
import Projectile from "@constants/Projectile";
import ProjectileManager from "@core/logic/ProjectileManager";
import ModManager from "@core/ModManager";
import CameraManager from "@rendering/core/CameraManager";
import WindowResizer from "@rendering/core/WindowResizer";
import { mainContext } from "@rendering/RendererSystem";
import RendererUtils, { isOnScreen } from "@rendering/RendererUtils";

const projectileSprites: Record<string, HTMLImageElement> = {};

export function renderProjectile(x: number, y: number, obj: Projectile | IProjectile, ctx: CanvasRenderingContext2D) {
    if (obj.src) {
        const tmpSrc = items.projectiles[obj.indx]?.src;
        if (!tmpSrc) return;
        let tmpSprite = projectileSprites[tmpSrc];

        if (!tmpSprite) {
            tmpSprite = new Image();
            tmpSprite.crossOrigin = "anonymous";

            tmpSprite.onload = () => {
                tmpSprite.isLoaded = true;
            }

            tmpSprite.src = `../../img/weapons/${tmpSrc}.png`;
            projectileSprites[tmpSrc] = tmpSprite;
        }

        if (tmpSprite.isLoaded) {
            ctx.drawImage(
                tmpSprite,
                x - (obj.scale / 2),
                y - (obj.scale / 2),
                obj.scale,
                obj.scale
            );
        }
    } else if (obj.indx == 1) {
        ctx.fillStyle = "#939393";
        RendererUtils.drawCircle(x, y, ctx, obj.scale);
    }
}

let lastCleanupTick = -1;

export default function renderProjectiles(delta: number, layer: number) {
    const projectiles = ProjectileManager.projectiles.all;
    const len = projectiles.length;
    if (len === 0) return;

    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    let drewAny = false;
    for (let i = 0; i < len; i++) {
        const proj = projectiles[i];

        if (proj && proj.active && proj.layer == layer) {
            proj.update(delta);
            if (!proj.active) continue;

            const tmpX = proj.x - xOffset;
            const tmpY = proj.y - yOffset;

            if (isOnScreen(tmpX, tmpY, proj.scale)) {
                if (drewAny) WindowResizer.resetTransform(mainContext);
                drewAny = true;
                mainContext.translate(tmpX, tmpY);
                mainContext.rotate(proj.dir);

                renderProjectile(0, 0, proj, mainContext);
            }
        }
    }
    if (drewAny) WindowResizer.resetTransform(mainContext);

    const tick = ModManager.tick;
    if (layer === 1 && tick !== lastCleanupTick && tick % 90 === 0) {
        lastCleanupTick = tick;
        for (let i = 0; i < len; i++) {
            const proj = projectiles[i];

            if (proj?.active) return;
        }

        ProjectileManager.projectiles.removeAll();
        ProjectileManager.simulationProjectiles.removeAll();
    }
}