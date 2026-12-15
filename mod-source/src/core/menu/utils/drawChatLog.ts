import Menu from "../Menu";

export default function drawChatLog() {
    if (!Menu.menuElement || Menu.menuElement.style.display === "none") return;
    const chatLogger = document.getElementById(`such_a_sigma_chat_logger`) || document.createElement("div");

    chatLogger.id = "such_a_sigma_chat_logger";
    chatLogger.innerHTML = "";
    chatLogger.classList.add("chatLogger");

    const frag = document.createDocumentFragment();
    for (let i = 0, len = Menu.chatLogs.length; i < len; i++) {
        const log = Menu.chatLogs[i];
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

        frag.appendChild(holder);
    }

    chatLogger.appendChild(frag);

    Menu.contentElement.appendChild(chatLogger);
    window.requestAnimationFrame(() => { chatLogger.scrollTop = chatLogger.scrollHeight; });
}