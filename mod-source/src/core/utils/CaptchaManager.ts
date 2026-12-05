import Client from "@core/Client";
import Socket, { MixKeyFunc } from "@core/socket/Socket";
import SocketListener from "@core/socket/SocketListener";

// Kept for type compatibility with PacketManager. moomodding.io does not use it.
export interface MooMooProtocol {
    BUILD_ID: string;
    BUILD_SALT: number;
    mixKey: MixKeyFunc;
}

/**
 * moomodding.io (MooMoo v1.8.2) has no captcha, join ticket or packet encryption.
 * Connecting is just opening a plain websocket to the server url.
 */
export default class CaptchaManager {
    static connect(wsUrl: string) {
        console.log(`[Falcon] Connecting to '${wsUrl}'`);
        Client.socket = new Socket(wsUrl);
        SocketListener.hookEvents(Client.socket);
    }

    static reset() { }
}
