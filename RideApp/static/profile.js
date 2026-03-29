document.addEventListener("DOMContentLoaded", () => {
  const notif = document.getElementById("notification");
  const notifText = document.getElementById("notificationText");
  const notifIcon = document.getElementById("notifIcon");

  function showNotification(message, type="info") {
    notif.classList.remove("hidden", "success", "error", "info");
    notif.classList.add(type);
    notifText.textContent = message;

    if (type === "success") notifIcon.className = "fa-solid fa-circle-check";
    else if (type === "error") notifIcon.className = "fa-solid fa-triangle-exclamation";
    else notifIcon.className = "fa-solid fa-circle-info";

    setTimeout(() => notif.classList.add("hidden"), 3800);
  }

  const userId = localStorage.getItem("ridesyncUserId");
  if (!userId) {
    window.location.href = "/";
    return;
  }

  const logoutBtn = document.getElementById("logoutBtn");
  logoutBtn.addEventListener("click", () => {
    localStorage.removeItem("ridesyncUserId");
    localStorage.removeItem("ridesyncName");
    showNotification("Logged out.", "info");
    setTimeout(() => (window.location.href = "/"), 400);
  });

  const meName = document.getElementById("meName");
  const meEmail = document.getElementById("meEmail");
  const meGender = document.getElementById("meGender");
  const meAge = document.getElementById("meAge");
  const historyList = document.getElementById("historyList");
  const emptyState = document.getElementById("emptyState");
  const refreshBtn = document.getElementById("refreshBtn");

  refreshBtn.addEventListener("click", () => loadAll());

  function starRow(n) {
    let html = "";
    for (let i=1;i<=5;i++){
      html += `<i class="fa-solid fa-star star ${i<=n ? "on":""}"></i>`;
    }
    return `<div class="stars">${html}</div>`;
  }

  async function loadMe() {
    const res = await fetch(`/api/me?user_id=${encodeURIComponent(userId)}`);
    if (!res.ok) throw new Error("me failed");
    const me = await res.json();
    meName.textContent = me.name;
    meEmail.textContent = me.email;
    meGender.textContent = `Gender: ${me.gender}`;
    meAge.textContent = `Age: ${me.age}`;
  }

  async function loadHistory() {
    historyList.innerHTML = "";
    emptyState.classList.add("hidden");

    const res = await fetch(`/api/history?user_id=${encodeURIComponent(userId)}`);
    if (!res.ok) throw new Error("history failed");
    const rows = await res.json();

    if (!rows.length) {
      emptyState.classList.remove("hidden");
      return;
    }

    rows.forEach(r => {
      const badgeClass =
        r.status === "confirmed" ? "confirmed" :
        r.status === "waiting" ? "waiting" :
        r.status === "cancelled" ? "cancelled" : "waiting";

      const badgeText = r.status ? r.status.charAt(0).toUpperCase()+r.status.slice(1) : "Confirmed";

      const partnerBox = r.ride_type === "shared"
        ? `
          <div class="box">
            <div class="boxTitle">Matched with</div>
            <div class="boxValue">${r.partner_name}</div>
            <div class="meta">${r.partner_gender}, ${r.partner_age}</div>
          </div>
        `
        : `
          <div class="box">
            <div class="boxTitle">Ride Type</div>
            <div class="boxValue">Solo</div>
            <div class="meta">No partner</div>
          </div>
        `;

      const ratingBox = `
        <div class="box">
          <div class="boxTitle">Your rating</div>
          ${r.my_rating ? starRow(r.my_rating) : `<div class="meta">Not rated</div>`}
        </div>
      `;

      const fareBox = `
        <div class="box" style="grid-column:1/-1;">
          <div class="boxTitle">${r.ride_type === "shared" ? "Fare split" : "Fare"}</div>
          <div class="boxValue">₹${r.fare_display}</div>
        </div>
      `;

      const el = document.createElement("div");
      el.className = "item";
      el.innerHTML = `
        <div class="itemTop">
          <div>
            <div class="route">${r.pickup_name} → ${r.dropoff_name}</div>
            <div class="meta">${r.ride_date} • ${r.ride_time}</div>
          </div>
          <span class="badge ${badgeClass}">
            <i class="fa-solid fa-circle-check"></i> ${badgeText}
          </span>
        </div>

        <div class="itemBody">
          ${partnerBox}
          ${ratingBox}
          ${fareBox}
        </div>
      `;
      historyList.appendChild(el);
    });
  }

  async function loadAll() {
    try{
      await loadMe();
      await loadHistory();
    }catch(e){
      console.error(e);
      showNotification("Could not load profile data.", "error");
    }
  }

  loadAll();
});
