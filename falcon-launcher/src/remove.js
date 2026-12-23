const observer = new MutationObserver((mutations) => {
    for (let i = 0; i < mutations.length; i++) {
        const mutation = mutations[i];

        mutation.addedNodes.forEach((node) => {
            if (node.nodeName === "SCRIPT" && (node.src || (node.textContent || "").toLowerCase().includes("frvr"))) {
                if (node.parentNode) node.parentNode.removeChild(node);
            }
        });
    }
});

observer.observe(document, {
    childList: true,
    subtree: true
});