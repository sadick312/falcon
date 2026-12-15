import { Encoder } from "@msgpack/msgpack";
import PacketMap, { MOOMOO_CLIENT_TO_SERVER_MAP } from "@root/utils/socket/PacketMap";

export default class CustomEncoder {
    private static DATA_BUFFER = new Uint8Array(256);
    private static DATA_VIEW = new DataView(CustomEncoder.DATA_BUFFER.buffer);

    private static TEMP_ARRAY: any[] = [null, null];
    private static readonly encoder = new Encoder();
    // WebSocket.send consumes the bytes synchronously. As before, the fast
    // path returns a borrowed view, valid until the next encode.
    private static readonly views: Uint8Array<ArrayBuffer>[] = [];
    private static packetDataLength = {
        [PacketMap.CLIENT_TO_SERVER.SELECT_TO_BUILD]: 2,
        [PacketMap.CLIENT_TO_SERVER.MOVE]: 1,
        [PacketMap.CLIENT_TO_SERVER.SEND_HIT]: 2,
        [PacketMap.CLIENT_TO_SERVER.STORE]: 3,
        [PacketMap.CLIENT_TO_SERVER.SEND_AIM]: 1,
        [PacketMap.CLIENT_TO_SERVER.AUTO_GATHER]: 1,
        [PacketMap.CLIENT_TO_SERVER.PING_SOCKET]: 0,
        [PacketMap.CLIENT_TO_SERVER.PING_MAP]: 0
    };

    private static writeSmallInt(buf: Uint8Array, offset: number, val: number) {
        if (val >= 0 && val <= 127) {
            buf[offset++] = val;
        } else if (val > 127 && val <= 255) {
            buf[offset++] = 0xCC;
            buf[offset++] = val;
        } else if (val >= -32 && val < 0) {
            buf[offset++] = val & 0xFF;
        } else if (val > 255 && val <= 65535) {
            buf[offset++] = 0xCD;
            buf[offset++] = val >> 8;
            buf[offset++] = val & 0xFF;
        } else if (val >= -128 && val < -32) {
            buf[offset++] = 0xD0;
            buf[offset++] = val & 0xFF;
        } else if (val >= -32768 && val <= 32767) {
            buf[offset++] = 0xD1;
            this.DATA_VIEW.setInt16(offset, val, false);
            offset += 2;
        } else {
            buf[offset++] = 0xD2;
            this.DATA_VIEW.setInt32(offset, val, false);
            offset += 4;
        }
        return offset;
    }

    static encode(type: keyof MOOMOO_CLIENT_TO_SERVER_MAP, data: any[]) {
        let offset = 0;
        const buf = this.DATA_BUFFER;
        const view = this.DATA_VIEW;
        const dataLen = this.packetDataLength[type as keyof typeof CustomEncoder.packetDataLength];

        if (dataLen !== undefined && type.length === 1) {
            buf[offset++] = 0x92; // main array header: [type, data]

            // Each accelerated protocol ID is a single ASCII byte.
            buf[offset++] = 0xA1;
            buf[offset++] = type.charCodeAt(0);

            // data array header
            buf[offset++] = 0x90 | dataLen;

            if (
                type === PacketMap.CLIENT_TO_SERVER.SEND_AIM ||
                (type === PacketMap.CLIENT_TO_SERVER.MOVE && typeof data[0] === "number")
            ) {
                buf[offset++] = 0xCA;
                view.setFloat32(offset, data[0], false);
                offset += 4;
            } else if (type === PacketMap.CLIENT_TO_SERVER.SEND_HIT) {
                buf[offset++] = data[0] ? 1 : 0; // either 1 or 0

                buf[offset++] = 0xCA; // hit direction float
                view.setFloat32(offset, data[1], false);
                offset += 4;
            } else if (type === PacketMap.CLIENT_TO_SERVER.STORE) {
                // v1.8.2 client sends 0/1 ints here, not booleans
                buf[offset++] = data[0] ? 1 : 0; // isbuy
                offset = this.writeSmallInt(buf, offset, data[1]); // id
                buf[offset++] = data[2] ? 1 : 0; // is acc
            } else if (type === PacketMap.CLIENT_TO_SERVER.SELECT_TO_BUILD) {
                offset = this.writeSmallInt(buf, offset, data[0]); // id
                buf[offset++] = data[1] ? 0xC3 : 0xC2; // weapon or not
            } else if (type === PacketMap.CLIENT_TO_SERVER.AUTO_GATHER) {
                buf[offset++] = data[0] ? 1 : 0;
            } else if (type === PacketMap.CLIENT_TO_SERVER.MOVE) {
                buf[offset++] = 0xC0;
            }

            return this.views[offset] ??= buf.subarray(0, offset);
        }

        this.TEMP_ARRAY[0] = type;
        this.TEMP_ARRAY[1] = data;
        try {
            return this.encoder.encode(this.TEMP_ARRAY);
        } finally {
            this.TEMP_ARRAY[1] = null;
        }
    }
}