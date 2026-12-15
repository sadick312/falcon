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

const ownerDrawX: number[] = [];
const ownerDrawY: number[] = [];
const ownerDrawText: string[] = [];

export default function renderNames() {
    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    const reloadBarToggle = Menu.getValue("reloadBars");
    const renderShameCount = Menu.getValue("renderShameCounter");
    const renderTurretReload = Menu.getValue("renderTurretReload");
    const renderPacketCounter = Menu.getValue("renderPacketCounter");
    const renderOwnership = Menu.getValue("renderOwnership");
    const renderNames = Menu.getValue("renderNames");
    const renderPlacementTime = Menu.getValue("renderPlacementTime");

    mainContext.strokeStyle = RendererUtils.darkOutlineColor;
    mainContext.textBaseline = "middle";
    mainContext.textAlign = "center";
    mainContext.lineJoin = "round";

    const players = PlayerManager.players.visible.all;
    const playersLen = players.length;
    const animals = ais.all;
    const totalLen = playersLen + animals.length;
    const crownPad = 35;
    const tmpS = 60;
    let currentFont = "";
    let ownerCount = 0;

    for (let i = 0; i < totalLen; i++) {
        const entity = i < playersLen
            ? players[i]
            : animals[i - playersLen];

        if (entity && entity.visible) {
            const screenX = entity.render_position.x - xOffset;
            const screenY = entity.render_position.y - yOffset;
            if (!isOnScreen(screenX, screenY, entity.scale + 160)) continue;

            const teamName = (entity as Player).team;
            let tmpName = "";
            let nameFont = DEFAULT_NAME_FONT;

            let label: CachedEntityLabel | undefined;

            if (renderNames || (renderShameCount && entity.isPlayer) || (renderOwnership && entity.isPlayer)) {
                const name = entity.name;
                const scale = entity.nameScale;
                label = entityLabels.get(entity);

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
                } else {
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
                }

                if (renderNames) tmpName = label.text;
                nameFont = label.font;
            }

            let nameWidth = -1;

            if (tmpName) {
                if (nameFont !== currentFont) {
                    currentFont = nameFont;
                    mainContext.font = nameFont;
                }
                mainContext.fillStyle = "#ffffff";
                mainContext.lineWidth = (entity.nameScale ? 11 : 8);
                const nameDrawY = screenY - entity.scale - RendererUtils.nameY;
                mainContext.strokeText(tmpName, screenX, nameDrawY);
                mainContext.fillText(tmpName, screenX, nameDrawY);

                if (entity.isPlayer && entity.isLeader && SpriteCache.iconSprites["crown"]?.isLoaded) {
                    if (nameWidth < 0) nameWidth = measureCachedNameWidth(nameFont, tmpName);
                    const tmpX = screenX - (tmpS / 2) - (nameWidth / 2) - crownPad;

                    mainContext.drawImage(
                        SpriteCache.iconSprites["crown"],
                        tmpX,
                        nameDrawY - (tmpS / 2) - 5,
                        tmpS,
                        tmpS
                    );
                }

                if (entity.isPlayer && entity.iconIndex == 1 && SpriteCache.iconSprites["skull"]?.isLoaded) {
                    if (nameWidth < 0) nameWidth = measureCachedNameWidth(nameFont, tmpName);
                    const tmpX = screenX - (tmpS / 2) + (nameWidth / 2) + crownPad;

                    mainContext.drawImage(
                        SpriteCache.iconSprites["skull"],
                        tmpX,
                        nameDrawY - (tmpS / 2) - 5,
                        tmpS,
                        tmpS
                    );
                }
            }

            if (entity.isPlayer && ModManager.enemyData.nearest?.sid === entity.sid) {
                if (AttackManager.oneTicker.tapMode && SpriteCache.iconSprites["oneTickCrosshair"]?.isLoaded) {
                    mainContext.drawImage(
                        SpriteCache.iconSprites["oneTickCrosshair"],
                        screenX - tmpS / 2,
                        screenY - tmpS / 2,
                        tmpS,
                        tmpS
                    );
                } else if (AttackManager.autoInstaToggle && SpriteCache.iconSprites["crosshair"]?.isLoaded) {
                    mainContext.drawImage(
                        SpriteCache.iconSprites["crosshair"],
                        screenX - tmpS / 2,
                        screenY - tmpS / 2,
                        tmpS,
                        tmpS
                    );
                }
            }

            if (renderShameCount && entity.isPlayer) {
                if (nameFont !== currentFont) {
                    currentFont = nameFont;
                    mainContext.font = nameFont;
                }
                mainContext.fillStyle = "#ff0000";
                mainContext.lineWidth = entity.nameScale ? 11 : 8;

                if (nameWidth < 0) nameWidth = tmpName ? measureCachedNameWidth(nameFont, tmpName) : 0;
                const shameXCoords = screenX + (nameWidth / 2) + crownPad + (entity.clowned ? crownPad * .5 : 0) + (entity.iconIndex == 1 ? crownPad * 1.5 : 0)
                const shameYCoords = screenY - 35 - RendererUtils.nameY;
                const text = entity.clowned
                    ? getShameTenthText(entity.shameTimer)
                    : (SHAME_STRINGS[entity.shameCount] ?? entity.shameCount.toString());

                mainContext.strokeText(
                    text,
                    shameXCoords,
                    shameYCoords
                );

                mainContext.fillText(
                    text,
                    shameXCoords,
                    shameYCoords
                );
            }

            if (entity.isPlayer && entity.sid === Client.mySID) {
                if (renderPacketCounter) {
                    if (PACKET_FONT !== currentFont) {
                        currentFont = PACKET_FONT;
                        mainContext.font = PACKET_FONT;
                    }
                    mainContext.lineWidth = 4;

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

                    const effectiveY = screenY - entity.scale - RendererUtils.nameY * 2;
                    mainContext.strokeText(cachedPacketText, screenX, effectiveY);
                    mainContext.fillText(cachedPacketText, screenX, effectiveY);
                }

                if (renderPlacementTime && Client.placementTime.length > 0) {
                    if (PACKET_FONT !== currentFont) {
                        currentFont = PACKET_FONT;
                        mainContext.font = PACKET_FONT;
                    }
                    mainContext.fillStyle = "#fff";
                    mainContext.lineWidth = 4;

                    const ptLen = Client.placementTime.length;
                    const ptHead = Client.placementTimeHead;
                    const ptSample = Client.placementTime[(ptHead + ptLen - 1) % ptLen];
                    if (ptHead !== cachedPlacementHead || ptSample !== cachedPlacementSample) {
                        cachedPlacementHead = ptHead;
                        cachedPlacementSample = ptSample;
                        cachedPlacementText = `[${Client.placementTime.join(", ")}]`;
                    }
                    const effectiveY = screenY - entity.scale - (RendererUtils.nameY / 2) + 5;

                    mainContext.strokeText(cachedPlacementText, screenX, effectiveY);
                    mainContext.fillText(cachedPlacementText, screenX, effectiveY);
                }
            }

            if (renderOwnership && entity.isPlayer) {
                ownerDrawX[ownerCount] = screenX;
                ownerDrawY[ownerCount] = screenY;
                ownerDrawText[ownerCount] = label?.sidText || entity.sid.toString();
                ownerCount++;
            }

            if (entity.health > 0) {
                const tmpWidth = RendererUtils.healthBarWidth;
                const pad = RendererUtils.healthBarPad;
                const baseY = (screenY + entity.scale) + RendererUtils.nameY;

                let hasSec = false;
                let hasPri = false;
                let hasTur = false;
                let primaryReloadPercent = 1;
                let secondaryReloadPercent = 1;
                let turretReloadPercent = 1;

                if (entity.isPlayer && reloadBarToggle) {
                    const rawPri = entity.getReload(0);
                    const rawSec = entity.getReload(1);
                    const rawTur = entity.getReload(2);
                    primaryReloadPercent = Number.isFinite(rawPri) ? Math.max(0, Math.min(1, rawPri)) : 1;
                    secondaryReloadPercent = Number.isFinite(rawSec) ? Math.max(0, Math.min(1, rawSec)) : 1;
                    turretReloadPercent = Number.isFinite(rawTur) ? Math.max(0, Math.min(1, rawTur)) : 1;
                    hasSec = secondaryReloadPercent !== 1;
                    hasPri = primaryReloadPercent !== 1;
                    hasTur = turretReloadPercent !== 1 && renderTurretReload;
                }

                // Batch all dark outline frames for this entity into a single beginPath + fill.
                mainContext.fillStyle = RendererUtils.darkOutlineColor;
                mainContext.beginPath();
                mainContext.roundRect(
                    screenX - tmpWidth - pad,
                    baseY,
                    tmpWidth * 2 + pad * 2,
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
                        screenX - tmpWidth - pad,
                        baseY + 14,
                        tmpWidth * 2 + pad * 2,
                        10,
                        6
                    );
                }
                mainContext.fill();

                // Health bar fill
                const hpRatio = entity.maxHealth > 0 ? Math.max(0, Math.min(1, entity.health / entity.maxHealth)) : 0;
                mainContext.fillStyle = (Client.player && (entity == Client.player || (teamName && teamName == Client.player.team))) ? "#8ecc51" : "#cc5151";
                mainContext.beginPath();
                mainContext.roundRect(
                    screenX - tmpWidth,
                    baseY + pad,
                    (tmpWidth * 2) * hpRatio,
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
                            screenX - tmpWidth,
                            baseY + 14 + pad / 2,
                            tmpWidth * 2 * turretReloadPercent,
                            14 - pad * 2,
                            5
                        );
                    }
                    mainContext.fill();
                }
            }
        }
    }

    if (ownerCount > 0) {
        if (OWNER_FONT !== currentFont) mainContext.font = OWNER_FONT;
        mainContext.fillStyle = "#fff";
        mainContext.lineWidth = 8;
        for (let i = 0; i < ownerCount; i++) {
            const text = ownerDrawText[i];
            const ox = ownerDrawX[i];
            const oy = ownerDrawY[i];
            mainContext.strokeText(text, ox, oy);
            mainContext.fillText(text, ox, oy);
        }
    }
}