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
            const image = new Image();
            image.crossOrigin = "anonymous";
            image.onload = () => {
                image.isLoaded = true;
            };
            image.src = `../../img/weapons/${tmpSrc}.png`;
            tmpSprite = projectileSprites[tmpSrc] = image;
        }

        if (!tmpSprite.isLoaded) return;
        const scale = obj.scale;
        const half = scale / 2;
        ctx.drawImage(tmpSprite, x - half, y - half, scale, scale);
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

    for (let i = 0; i < len; i++) {
        const proj = projectiles[i];
        if (!proj?.active || proj.layer != layer) continue;
        proj.update(delta);
        if (!proj.active) continue;

        const tmpX = proj.x - xOffset;
        const tmpY = proj.y - yOffset;
        if (!isOnScreen(tmpX, tmpY, proj.scale)) continue;

        mainContext.translate(tmpX, tmpY);
        mainContext.rotate(proj.dir);
        renderProjectile(0, 0, proj, mainContext);
        WindowResizer.resetTransform(mainContext);
    }

    if (layer !== 1) return;
    const tick = ModManager.tick;
    if (tick !== lastCleanupTick && tick % 90 === 0) {
        lastCleanupTick = tick;
        for (let i = 0; i < len; i++) {
            const proj = projectiles[i];

            if (proj?.active) return;
        }

        ProjectileManager.projectiles.removeAll();
        ProjectileManager.simulationProjectiles.removeAll();
    }
}