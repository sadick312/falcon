import Loader from "./ui/Loader";

declare global {
    interface Window {
        initFalconClient: () => void;
    }
}

let startup: Promise<void> | undefined;
window.initFalconClient = () => startup ??= Loader.main();
