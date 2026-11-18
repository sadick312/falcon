import Loader from "./ui/Loader";
// Puts connect/reconnect on Client (see core/Connection.ts).
import "./core/Connection";

declare global {
    interface Window {
        /** Called once by the loader (falcon-launcher/src/gameLoader.ts), which then deletes it. */
        initFalconClient?: () => void;
        /** The official page's HTML, saved by the loader before it replaces the document. */
        oldHTML?: string;
        /** The src attributes of the game scripts remove.js took out (extension and userscript), for the version check. */
        falconRemovedScripts?: string[];
    }
}

window.initFalconClient = () => Loader.main(); // Glorious index.ts file
