import Menu, { type ChatLog } from "../Menu";

const rendered = new WeakMap<HTMLElement, ChatLog[]>();
let pendingScroll: HTMLElement | undefined;

function matches(row: ChatLog, log: ChatLog) {
    return row.time === log.time && row.type === log.type && row.msg === log.msg;
}

export default function drawChatLog() {
    if (!Menu.menuElement || Menu.menuElement.style.display === "none") return;
    const chatLogger = document.getElementById(`such_a_sigma_chat_logger`) || document.createElement("div");

    chatLogger.id = "such_a_sigma_chat_logger";
    chatLogger.classList.add("chatLogger");

    // Drop expired rows and reuse the matching prefix, even when the log changes while hidden.
    const logs = Menu.chatLogs;
    let rows = rendered.get(chatLogger);
    if (!rows || rows.length !== chatLogger.childNodes.length) {
        chatLogger.replaceChildren();
        rows = [];
        rendered.set(chatLogger, rows);
    }
    let expired = 0;
    while (expired < rows.length && (!logs.length || !matches(rows[expired], logs[0]))) expired++;
    if (expired) {
        rows.splice(0, expired);
        for (let i = 0; i < expired; i++) chatLogger.firstChild!.remove();
    }
    let keep = 0;
    while (keep < rows.length && keep < logs.length && matches(rows[keep], logs[keep])) keep++;
    while (rows.length > keep) {
        chatLogger.lastChild!.remove();
        rows.pop();
    }

    for (let i = keep; i < logs.length; i++) {
        const log = logs[i];
        const holder = document.createElement("div");
        const color = log.type === "leave" ? "#ff0000" : log.type === "death" ? "#ffa600" : log.type === "encounter" ? "#fff531" : "var(--generic-white)";

        const time = document.createElement("span");
        time.style.color = color;
        time.textContent = `[${log.time}]`;
        holder.appendChild(time);

        const msg = document.createElement("span");
        msg.style.color = color;
        msg.style.marginLeft = "4px";
        msg.textContent = log.msg;
        holder.appendChild(msg);

        chatLogger.appendChild(holder);
        rows.push({ time: log.time, type: log.type, msg: log.msg });
    }

    if (Menu.contentElement.lastChild !== chatLogger) Menu.contentElement.appendChild(chatLogger);

    // Read layout only once per burst, targeting the latest logger if the tab was recreated.
    if (!pendingScroll) window.requestAnimationFrame(() => {
        const target = pendingScroll!;
        pendingScroll = undefined;
        target.scrollTop = target.scrollHeight;
    });
    pendingScroll = chatLogger;
}
