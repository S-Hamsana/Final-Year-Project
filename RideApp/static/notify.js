window.showNotification = function(message, type = "info") {
  const bar = document.getElementById("notification");
  const text = document.getElementById("notificationText");
  if (!bar || !text) {
    // fallback if page doesn't have notification bar
    console.log("[Notification]", message);
    return;
  }
  text.textContent = message;
  bar.classList.remove("hidden");
  bar.setAttribute("data-type", type);
  clearTimeout(window.__notifTimer);
  window.__notifTimer = setTimeout(() => bar.classList.add("hidden"), 3500);
};
