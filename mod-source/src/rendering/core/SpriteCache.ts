import GameObject from "@constants/GameObject";
import items, { ListItem } from "@constants/items";
import randFloat from "@utils/random/randFloat";
import ScriptConfig from "@utils/config/ScriptConfig";
import Client from "../../core/Client";
import Menu from "../../core/menu/Menu";
import RendererUtils, { itemRenderers, resRenderers } from "../RendererUtils";

export default class SpriteCache {
    private static gameResSprites = new Map<number, HTMLCanvasElement>();

    static reset() {
        this.gameResSprites.clear();
        this.itemSpritesNormal.length = 0;
        this.itemSpritesRed.length = 0;
    }

    static getResSprite(obj: GameObject) {
        const { type, scale, y } = obj;
        const snowTop = ScriptConfig.SNOW_BIOME_TOP;
        const biomeID = y >= ScriptConfig.MAP_SIZE - snowTop ? 2 : y <= snowTop ? 1 : 0;
        const key = ((type & 0xff) << 14) | ((scale & 0xfff) << 2) | biomeID;

        const cached = this.gameResSprites.get(key);
        if (cached)
            return cached;

        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = (scale * 2.1) + RendererUtils.outlineWidth;

        const tmpContext = canvas.getContext("2d");
        if (!tmpContext) return canvas;

        tmpContext.translate((canvas.width / 2), (canvas.height / 2));
        tmpContext.rotate(randFloat(0, Math.PI));

        tmpContext.strokeStyle = RendererUtils.outlineColor;
        tmpContext.lineWidth = RendererUtils.outlineWidth;

        const renderer = resRenderers[type];
        if (renderer) renderer(obj, tmpContext, biomeID);

        this.gameResSprites.set(key, canvas);
        return canvas;
    }

    private static itemSpritesNormal: (HTMLCanvasElement | undefined)[] = [];
    private static itemSpritesRed: (HTMLCanvasElement | undefined)[] = [];

    static getItemSprite(obj: GameObject | ListItem, asIcon?: boolean, buildingOverlay?: boolean) {
        const id = obj.id;
        const isRedOverlay = obj.isGameObject && (obj.dmg || obj.trap) &&
            (buildingOverlay !== undefined ? buildingOverlay : Menu.getValue("buildingOverlay")) &&
            !Client.isFriendly(obj.ownerSID ?? -1);

        const bucket = isRedOverlay ? this.itemSpritesRed : this.itemSpritesNormal;
        if (!asIcon) {
            const cached = bucket[id];
            if (cached) return cached;
        }

        const objData = items.list[id];
        if (!objData) {
            const empty = document.createElement("canvas");
            empty.width = empty.height = 1;
            return empty;
        }

        const scale = obj.scale;
        const padding = (objData.spritePadding || 0);
        const size = (scale * 2.5) + RendererUtils.outlineWidth + padding;

        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;

        const tmpContext = canvas.getContext("2d");
        if (!tmpContext) return canvas;

        tmpContext.translate(size / 2, size / 2);
        if (!asIcon) tmpContext.rotate(Math.PI / 2);

        tmpContext.strokeStyle = RendererUtils.outlineColor;
        tmpContext.lineWidth = RendererUtils.outlineWidth * (asIcon ? (size / 81) : 1);

        const renderer = itemRenderers[obj.name];
        if (renderer) {
            const objId = isRedOverlay ? `${id} red-overlay` : `${id}`;
            renderer(obj, tmpContext, objId);
        }

        if (!asIcon) bucket[id] = canvas;
        return canvas;
    }

    private static icons: string[] = ["crosshair", "oneTickCrosshair", "crown", "skull"];
    static iconSprites: Record<string, HTMLImageElement> = {};

    static renderIcons() {
        for (const icon of this.icons) {
            const img = document.createElement("img");
            if (icon === "oneTickCrosshair" || icon === "crosshair") {
                img.crossOrigin = "anonymous";
                img.src = icon === "oneTickCrosshair"
                    ? "https://i.imgur.com/0bpFKDO.png"
                    : "https://upload.wikimedia.org/wikipedia/commons/9/95/Crosshairs_Red.svg";
            } else {
                img.src = `../../img/icons/${icon}.png`;
            }

            img.onload = () => {
                img.isLoaded = true;
            };

            this.iconSprites[icon] = img;
        }
    }
}