import { ais } from "@constants/Ai";
import Player from "@constants/Player";
import Client from "@core/Client";
import PlayerManager from "@core/logic/players/PlayerManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import ModManager from "@core/ModManager";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import CameraManager from "@rendering/core/CameraManager";
import SpriteCache from "@rendering/core/SpriteCache";
import { mainContext } from "@rendering/RendererSystem";
import RendererUtils, { isOnScreen } from "@rendering/RendererUtils";
import drawCachedLabel from "./drawCachedLabel";

const DEFAULT_NAME_FONT = "30px Hammersmith One";
const PACKET_FONT = "13px Hammersmith One";
const OWNER_FONT = "14px Hammersmith One";
const SHAME_STRINGS = ["0", "1", "2", "3", "4", "5", "6", "7", "8"];
const SHAME_TENTH_STRINGS: string[] = [];

function getShameTenthText(ms: number): string {
    const tenths = Math.max(0, Math.round(ms / 100));
    let str = SHAME_TENTH_STRINGS[tenths];
    if (str === undefined) {
        str = (tenths / 10).toFixed(1);
        if (tenths <= 600) SHAME_TENTH_STRINGS[tenths] = str;
    }
    return str;
}

let cachedPacketCount = -1;
let cachedPacketText = "";
let cachedPacketColor = "";
let cachedPlacementHead = -1;
let cachedPlacementSample = "";
let cachedPlacementText = "";
type NameEntity = Player | (typeof ais.all)[number];

interface CachedEntityLabel {
    team: Player["team"];
    name: NameEntity["name"];
    scale: NameEntity["nameScale"];
    sid: number;
    text: string;
    font: string;
    sidText: string;
}

const entityLabels = new WeakMap<object, CachedEntityLabel>();
const nameWidthCache = {
    byFont: new Map<string, Map<string, number>>(),
    size: 0
};

function measureCachedNameWidth(font: string, text: string): number {
    let widths = nameWidthCache.byFont.get(font);
    const cached = widths?.get(text);
    if (cached !== undefined) return cached;

    if (nameWidthCache.size >= 256) {
        nameWidthCache.byFont.clear();
        nameWidthCache.size = 0;
        widths = undefined;
    }

    if (!widths) {
        widths = new Map<string, number>();
        nameWidthCache.byFont.set(font, widths);
    }

    const width = mainContext.measureText(text).width;
    widths.set(text, width);
    nameWidthCache.size++;
    return width;
}

function getLabel(entity: NameEntity, teamName: Player["team"]): CachedEntityLabel {
    const name = entity.name;
    const scale = entity.nameScale;
    let label = entityLabels.get(entity);

    if (!label) {
        label = {
            team: teamName,
            name,
            scale,
            sid: entity.isPlayer ? entity.sid : -1,
            text: `${teamName ? `[${teamName}] ` : ""}${name || ""}`,
            font: scale ? `${scale}px Hammersmith One` : DEFAULT_NAME_FONT,
            sidText: entity.isPlayer ? entity.sid.toString() : ""
        };
        entityLabels.set(entity, label);
        return label;
    }

    if (label.team !== teamName || label.name !== name) {
        label.team = teamName;
        label.name = name;
        label.text = `${teamName ? `[${teamName}] ` : ""}${name || ""}`;
    }

    if (label.scale !== scale) {
        label.scale = scale;
        label.font = scale ? `${scale}px Hammersmith One` : DEFAULT_NAME_FONT;
    }

    if (entity.isPlayer && label.sid !== entity.sid) {
        label.sid = entity.sid;
        label.sidText = entity.sid.toString();
    }
    return label;
}

function reloadFraction(value: number) {
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
}

const ownerDrawX: number[] = [];
const ownerDrawY: number[] = [];
const ownerDrawText: string[] = [];

export default function renderNames() {
    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    mainContext.strokeStyle = RendererUtils.darkOutlineColor;
    mainContext.textBaseline = "middle";
    mainContext.textAlign = "center";
    mainContext.lineJoin = "round";

    const players = PlayerManager.players.visible.all;
    const playersLen = players.length;
    const animals = ais.all;
    const totalLen = playersLen + animals.length;
    if (!totalLen) return;

    const reloadBarToggle = Menu.getValue("reloadBars");
    const renderShameCount = Menu.getValue("renderShameCounter");
    const renderTurretReload = reloadBarToggle && Menu.getValue("renderTurretReload");
    const renderPacketCounter = Menu.getValue("renderPacketCounter");
    const renderOwnership = Menu.getValue("renderOwnership");
    const renderNames = Menu.getValue("renderNames");
    const cacheTextLabels = Menu.getValue("cacheTextLabels");
    const renderPlacementTime = Menu.getValue("renderPlacementTime");

    const player = Client.player;
    const mySID = Client.mySID;
    const nearestSid = ModManager.enemyData.nearest?.sid;
    const icons = SpriteCache.iconSprites;
    const halfWidth = RendererUtils.healthBarWidth;
    const pad = RendererUtils.healthBarPad;
    const barWidth = halfWidth * 2;
    const outerWidth = barWidth + pad * 2;
    const nameY = RendererUtils.nameY;
    const crownPad = 35;
    const iconSize = 60;
    let currentFont = "";
    let currentLineWidth = 0;
    let ownerCount = 0;

    for (let i = 0; i < totalLen; i++) {
        const entity = i < playersLen
            ? players[i]
            : animals[i - playersLen];

        if (!entity?.visible) continue;
        const screenX = entity.render_position.x - xOffset;
        const screenY = entity.render_position.y - yOffset;
        if (!isOnScreen(screenX, screenY, entity.scale + 160)) continue;

        const teamName = (entity as Player).team;
        const showShame = entity.isPlayer && !!renderShameCount;
        const label = renderNames || showShame || (renderOwnership && entity.isPlayer)
            ? getLabel(entity, teamName) : undefined;
        const tmpName = renderNames && label ? label.text : "";
        let nameWidth = -1;

        if (label && (tmpName || showShame)) {
            const font = label.font;
            if (font !== currentFont) {
                currentFont = font;
                mainContext.font = font;
            }
            const width = entity.nameScale ? 11 : 8;
            if (width !== currentLineWidth) {
                currentLineWidth = width;
                mainContext.lineWidth = width;
            }
        }

        if (tmpName) {
            mainContext.fillStyle = "#ffffff";
            const nameDrawY = screenY - entity.scale - nameY;
            if (!cacheTextLabels || !drawCachedLabel(mainContext, tmpName, screenX, nameDrawY,
                currentFont, "#fff", RendererUtils.darkOutlineColor)) {
                mainContext.strokeText(tmpName, screenX, nameDrawY);
                mainContext.fillText(tmpName, screenX, nameDrawY);
            }

            if (entity.isPlayer && entity.isLeader && icons.crown?.isLoaded) {
                nameWidth = measureCachedNameWidth(currentFont, tmpName);
                const tmpX = screenX - (iconSize / 2) - (nameWidth / 2) - crownPad;

                mainContext.drawImage(
                    icons.crown,
                    tmpX,
                    nameDrawY - (iconSize / 2) - 5,
                    iconSize,
                    iconSize
                );
            }

            if (entity.isPlayer && entity.iconIndex == 1 && icons.skull?.isLoaded) {
                if (nameWidth < 0) nameWidth = measureCachedNameWidth(currentFont, tmpName);
                const tmpX = screenX - (iconSize / 2) + (nameWidth / 2) + crownPad;

                mainContext.drawImage(
                    icons.skull,
                    tmpX,
                    nameDrawY - (iconSize / 2) - 5,
                    iconSize,
                    iconSize
                );
            }
        }

        if (entity.isPlayer && nearestSid === entity.sid) {
            const crosshair = AttackManager.oneTicker.tapMode && icons.oneTickCrosshair?.isLoaded
                ? icons.oneTickCrosshair
                : AttackManager.autoInstaToggle && icons.crosshair?.isLoaded ? icons.crosshair : undefined;
            if (crosshair) mainContext.drawImage(crosshair, screenX - iconSize / 2, screenY - iconSize / 2, iconSize, iconSize);
        }

        if (showShame) {
            mainContext.fillStyle = "#ff0000";
            if (nameWidth < 0) nameWidth = tmpName ? measureCachedNameWidth(currentFont, tmpName) : 0;
            const shameXCoords = screenX + (nameWidth / 2) + crownPad
                + (entity.clowned ? crownPad * .5 : 0) + (entity.iconIndex == 1 ? crownPad * 1.5 : 0);
            const shameYCoords = screenY - 35 - nameY;
            const text = entity.clowned
                ? getShameTenthText(entity.shameTimer)
                : (SHAME_STRINGS[entity.shameCount] ?? entity.shameCount.toString());

            mainContext.strokeText(text, shameXCoords, shameYCoords);
            mainContext.fillText(text, shameXCoords, shameYCoords);
        }

        if (entity.isPlayer && entity.sid === mySID) {
            const showPlacement = renderPlacementTime && Client.placementTime.length > 0;
            if (renderPacketCounter || showPlacement) {
                if (PACKET_FONT !== currentFont) {
                    currentFont = PACKET_FONT;
                    mainContext.font = PACKET_FONT;
                }
                currentLineWidth = 4;
                mainContext.lineWidth = 4;
            }

            if (renderPacketCounter) {
                const packets = PacketTracker.getCurrent();

                if (packets !== cachedPacketCount) {
                    cachedPacketCount = packets;
                    cachedPacketText = packets.toString();

                    const minPackets = 30;
                    const maxPackets = 120;
                    const ratio = Math.min(1, Math.max(0, (packets - minPackets) / (maxPackets - minPackets)));
                    const gbValue = Math.round(255 * (1 - ratio));

                    cachedPacketColor = `rgb(255, ${gbValue}, ${gbValue})`;
                }

                mainContext.fillStyle = cachedPacketColor;

                const effectiveY = screenY - entity.scale - nameY * 2;
                mainContext.strokeText(cachedPacketText, screenX, effectiveY);
                mainContext.fillText(cachedPacketText, screenX, effectiveY);
            }

            if (showPlacement) {
                mainContext.fillStyle = "#fff";
                const ptLen = Client.placementTime.length;
                const ptHead = Client.placementTimeHead;
                const ptSample = Client.placementTime[(ptHead + ptLen - 1) % ptLen];
                if (ptHead !== cachedPlacementHead || ptSample !== cachedPlacementSample) {
                    cachedPlacementHead = ptHead;
                    cachedPlacementSample = ptSample;
                    cachedPlacementText = `[${Client.placementTime.join(", ")}]`;
                }
                const effectiveY = screenY - entity.scale - (nameY / 2) + 5;

                mainContext.strokeText(cachedPlacementText, screenX, effectiveY);
                mainContext.fillText(cachedPlacementText, screenX, effectiveY);
            }
        }

        if (renderOwnership && entity.isPlayer && label) {
            ownerDrawX[ownerCount] = screenX;
            ownerDrawY[ownerCount] = screenY;
            ownerDrawText[ownerCount] = label.sidText;
            ownerCount++;
        }

        if (entity.health > 0) {
            const baseY = (screenY + entity.scale) + nameY;

            const reloads = entity.isPlayer && !!reloadBarToggle;
            const primaryReloadPercent = reloads ? reloadFraction(entity.getReload(0)) : 1;
            const secondaryReloadPercent = reloads ? reloadFraction(entity.getReload(1)) : 1;
            const turretReloadPercent = reloads && renderTurretReload ? reloadFraction(entity.getReload(2)) : 1;
            const hasPri = primaryReloadPercent !== 1;
            const hasSec = secondaryReloadPercent !== 1;
            const hasTur = turretReloadPercent !== 1;

            // Batch all dark outline frames for this entity into a single beginPath + fill.
            mainContext.fillStyle = RendererUtils.darkOutlineColor;
            mainContext.beginPath();
            mainContext.roundRect(
                screenX - halfWidth - pad,
                baseY,
                outerWidth,
                17,
                8
            );
            if (hasSec) {
                mainContext.roundRect(
                    screenX + 2 - pad,
                    baseY - 13,
                    47 + 2 * pad,
                    17,
                    10
                );
            }
            if (hasPri) {
                mainContext.roundRect(
                    screenX - 50 - pad,
                    baseY - 13,
                    47 + 2 * pad,
                    17,
                    10
                );
            }
            if (hasTur) {
                mainContext.roundRect(
                    screenX - halfWidth - pad,
                    baseY + 14,
                    outerWidth,
                    10,
                    6
                );
            }
            mainContext.fill();

            // Health bar fill
            const hpRatio = entity.maxHealth > 0 ? Math.max(0, Math.min(1, entity.health / entity.maxHealth)) : 0;
            mainContext.fillStyle = (player && (entity == player || (teamName && teamName == player.team))) ? "#8ecc51" : "#cc5151";
            mainContext.beginPath();
            mainContext.roundRect(
                screenX - halfWidth,
                baseY + pad,
                barWidth * hpRatio,
                17 - pad * 2,
                7
            );
            mainContext.fill();

            // Batch all active reload bar fills into a single beginPath + fill.
            if (hasSec || hasPri || hasTur) {
                mainContext.fillStyle = "#a5974c";
                mainContext.beginPath();
                if (hasSec) {
                    mainContext.roundRect(
                        screenX + 2,
                        baseY - 13 + pad,
                        47 * secondaryReloadPercent,
                        16 - 2 * pad,
                        10
                    );
                }
                if (hasPri) {
                    mainContext.roundRect(
                        screenX - 50,
                        baseY - 13 + pad,
                        47 * primaryReloadPercent,
                        16 - 2 * pad,
                        10
                    );
                }
                if (hasTur) {
                    mainContext.roundRect(
                        screenX - halfWidth,
                        baseY + 14 + pad / 2,
                        barWidth * turretReloadPercent,
                        14 - pad * 2,
                        5
                    );
                }
                mainContext.fill();
            }
        }
    }

    if (ownerCount > 0) {
        if (OWNER_FONT !== currentFont) mainContext.font = OWNER_FONT;
        mainContext.fillStyle = "#fff";
        if (currentLineWidth !== 8) mainContext.lineWidth = 8;
        for (let i = 0; i < ownerCount; i++) {
            const text = ownerDrawText[i];
            const ox = ownerDrawX[i];
            const oy = ownerDrawY[i];
            if (!cacheTextLabels || !drawCachedLabel(mainContext, text, ox, oy,
                OWNER_FONT, "#fff", RendererUtils.darkOutlineColor)) {
                mainContext.strokeText(text, ox, oy);
                mainContext.fillText(text, ox, oy);
            }
        }
    }
}
