import safeStorage from "@utils/storage/Storage";
import getElem from "@utils/dom/getElem";

const disclaimerHolder = getElem("disclaimer-holder");
const disclaimerBtn = getElem("disclaimer-btn");

export default class DisclaimerDisplay {
    static async check() {
        return safeStorage.get("falcon-is-first-join") === "ok3";
    }

    static async show() {
        const result = await this.check();
        if (result) return;

        disclaimerHolder.style.display = "flex";

        disclaimerBtn.onclick = () => {
            safeStorage.set("falcon-is-first-join", "ok3");
            disclaimerHolder.style.display = "none";
        };
    }
}
