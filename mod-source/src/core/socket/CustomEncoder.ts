import { encode } from "@msgpack/msgpack";
import PacketMap, { MOOMOO_CLIENT_TO_SERVER_MAP } from "@root/utils/socket/PacketMap";

export default class CustomEncoder {
    private static DATA_BUFFER = new Uint8Array(256);
    private static DATA_VIEW = new DataView(CustomEncoder.DATA_BUFFER.buffer);

    private static TEMP_ARRAY: any[] = [null, null];
    private static textEncoder = new TextEncoder();

    private static stringByteCache: Record<string, Uint8Array> = {};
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
        } else {
            buf[offset++] = 0xD0;
            buf[offset++] = val & 0xFF;
        }
        return offset;
    }

    static encode(type: keyof MOOMOO_CLIENT_TO_SERVER_MAP, data: any[]) {
        let offset = 0;
        const buf = this.DATA_BUFFER;
        const view = this.DATA_VIEW;
        const dataLen = this.packetDataLength[type as keyof typeof CustomEncoder.packetDataLength];

        if (dataLen !== undefined) {
            buf[offset++] = 0x92; // main array header: [type, data]

            // packet id (fixstr)
            let bytes = this.stringByteCache[type];
            if (!bytes) {
                bytes = this.textEncoder.encode(type);
                this.stringByteCache[type] = bytes;
            }

            buf[offset++] = 0xA0 | bytes.length;
            buf.set(bytes, offset);
            offset += bytes.length;

            // data array header
            buf[offset++] = 0x90 | dataLen;

            if (type === PacketMap.CLIENT_TO_SERVER.STORE) {
                // v1.8.2 client sends 0/1 ints here, not booleans
                buf[offset++] = data[0] ? 1 : 0; // isbuy
                offset = this.writeSmallInt(buf, offset, data[1]); // id
                buf[offset++] = data[2] ? 1 : 0; // is acc
            } else if (type === PacketMap.CLIENT_TO_SERVER.SELECT_TO_BUILD) {
                offset = this.writeSmallInt(buf, offset, data[0]); // id
                buf[offset++] = data[1] ? 0xC3 : 0xC2; // weapon or not
            } else if (type === PacketMap.CLIENT_TO_SERVER.SEND_HIT) {
                buf[offset++] = data[0]; // either 1 or 0

                buf[offset++] = 0xCA; // hit direction float
                view.setFloat32(offset, data[1], false);
                offset += 4;
            } else if (type === PacketMap.CLIENT_TO_SERVER.SEND_AIM) {
                buf[offset++] = 0xCA;
                view.setFloat32(offset, data[0], false);
                offset += 4;
            } else if (type === PacketMap.CLIENT_TO_SERVER.AUTO_GATHER) {
                buf[offset++] = data[0] ? 1 : 0;
            } else if (type === PacketMap.CLIENT_TO_SERVER.MOVE) {
                if (typeof data[0] === "number") {
                    buf[offset++] = 0xCA; // moveDir
                    view.setFloat32(offset, data[0], false);
                    offset += 4;
                } else {
                    buf[offset++] = 0xC0;
                }
            }

            return buf.subarray(0, offset);
        }

        this.TEMP_ARRAY[0] = type;
        this.TEMP_ARRAY[1] = data;
        return encode(this.TEMP_ARRAY);
    }
}