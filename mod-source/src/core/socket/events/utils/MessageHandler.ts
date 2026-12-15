import FakeSocket from "@core/socket/FakeSocket";
import Socket from "@core/socket/Socket";
import { MOOMOO_SERVER_TO_CLIENT_MAP } from "@root/utils/socket/PacketMap";

export default abstract class MessageHandler<T extends keyof MOOMOO_SERVER_TO_CLIENT_MAP> {
    constructor(
        protected socket: Socket | FakeSocket
    ) {
    }

    abstract run(...args: MOOMOO_SERVER_TO_CLIENT_MAP[T]): any;
}