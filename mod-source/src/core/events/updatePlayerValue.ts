import Client from "@core/Client";
import getElem from "@utils/dom/getElem";
import kFormat from "@utils/math/kFormat";

const foodDisplay = getElem("food-display");
const scoreDisplay = getElem("score-display");
const woodDisplay = getElem("wood-display");
const stoneDisplay = getElem("stone-display");
const killDisplay = getElem("kill-display");

let lastFood = NaN;
let lastWood = NaN;
let lastStone = NaN;
let lastPoints = NaN;
let lastKills = NaN;

export default function updatePlayerValue() {
    const player = Client.player;
    if (!player) return;

    if (player.food !== lastFood) {
        lastFood = player.food;
        foodDisplay.textContent = kFormat(player.food);
    }
    if (player.wood !== lastWood) {
        lastWood = player.wood;
        woodDisplay.textContent = kFormat(player.wood);
    }
    if (player.stone !== lastStone) {
        lastStone = player.stone;
        stoneDisplay.textContent = kFormat(player.stone);
    }
    if (player.points !== lastPoints) {
        lastPoints = player.points;
        scoreDisplay.textContent = kFormat(player.points);
    }
    if (player.kills !== lastKills) {
        lastKills = player.kills;
        killDisplay.textContent = kFormat(player.kills);
    }
}