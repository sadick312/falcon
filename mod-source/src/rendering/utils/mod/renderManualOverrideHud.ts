import CombatController from "@core/mod/combat/core/CombatController";
import Menu from "@menu/Menu";
import { mainContext } from "@rendering/RenderContext";
import RenderingConfig from "@rendering/RenderingConfig";

/** Visual → "Manual Override Indicator": a small "MANUAL" under the top edge while a hand-picked weapon pauses automation. */
export default function renderManualOverrideHud() {
    if (!Menu.getValue("manualOverrideIndicator") || !CombatController.peekManualOverride()) return;

    const ctx = mainContext;
    ctx.save();
    ctx.font = "16px Hammersmith One";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = "#ecec00";
    ctx.fillText("MANUAL", RenderingConfig.maxScreenWidth / 2, 24);
    ctx.restore();
}
