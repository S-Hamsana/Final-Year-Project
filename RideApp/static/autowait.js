document.addEventListener("DOMContentLoaded", () => {
  // ---------- Notification ----------
  const notif = document.getElementById("notification");
  const notifText = document.getElementById("notificationText");
  const notifIcon = document.getElementById("notifIcon");

  function showNotification(message, type = "info") {
    notif.classList.remove("hidden", "success", "error", "info");
    notif.classList.add(type);
    notifText.textContent = message;

    if (type === "success") notifIcon.className = "fa-solid fa-circle-check";
    else if (type === "error") notifIcon.className = "fa-solid fa-triangle-exclamation";
    else notifIcon.className = "fa-solid fa-circle-info";

    setTimeout(() => notif.classList.add("hidden"), 3800);
  }

  // ---------- Auth Guard ----------
  const userId = localStorage.getItem("ridesyncUserId");
  const userName = localStorage.getItem("ridesyncName");
  if (!userId) {
    window.location.href = "/";
    return;
  }

  // Hero greeting
  const heroTitle = document.getElementById("heroTitle");
  if (heroTitle && userName) heroTitle.textContent = `Hi ${userName}, book your ride`;

  // Logout
  const logoutBtn = document.getElementById("logoutBtn");
  logoutBtn.addEventListener("click", () => {
    localStorage.removeItem("ridesyncUserId");
    localStorage.removeItem("ridesyncName");
    showNotification("Logged out.", "info");
    setTimeout(() => (window.location.href = "/"), 400);
  });

  // ---------- Tabs ----------
  const tabBtns = document.querySelectorAll(".tab-btn");
  const tabContents = document.querySelectorAll(".tab-content");
  tabBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      tabBtns.forEach(b => b.classList.remove("active"));
      tabContents.forEach(c => c.classList.remove("active"));

      btn.classList.add("active");
      document.getElementById(btn.dataset.tab).classList.add("active");
    });
  });

  // ---------- Modals ----------
  const matchModal = document.getElementById("matchModal");
  const matchText = document.getElementById("matchText");
  const acceptMatchBtn = document.getElementById("acceptMatchBtn");
  const rejectMatchBtn = document.getElementById("rejectMatchBtn");

  const paymentModal = document.getElementById("paymentModal");
  const paymentText = document.getElementById("paymentText");
  const paymentAmount = document.getElementById("paymentAmount");
  const payNowBtn = document.getElementById("payNowBtn");
  const cancelPaymentBtn = document.getElementById("cancelPaymentBtn");

  const ratingModal = document.getElementById("ratingModal");
  const starsWrap = document.getElementById("stars");
  const submitRatingBtn = document.getElementById("submitRatingBtn");
  const skipRatingBtn = document.getElementById("skipRatingBtn");

  function openModal(el) { el.classList.remove("hidden"); }
  function closeModal(el) { el.classList.add("hidden"); }

  // Shared wait UI
  const waitHint = document.getElementById("waitHint");
  const decisionPanel = document.getElementById("decisionPanel");
const wait30Btn = document.getElementById("wait30Btn");
const switchSoloBtn = document.getElementById("switchSoloBtn");

let pollTimer = null;
let pollRideId = null;

// helper show/hide
function showDecisionPanel(show){
  decisionPanel.style.display = show ? "block" : "none";
}

  // ---------- Rating UI ----------
  let selectedRating = 0;
  function setStars(n) {
    selectedRating = n;
    submitRatingBtn.disabled = selectedRating === 0;
    document.querySelectorAll(".star").forEach(star => {
      const v = Number(star.dataset.v);
      star.classList.toggle("on", v <= selectedRating);
    });
  }
  starsWrap.addEventListener("click", (e) => {
    const star = e.target.closest(".star");
    if (!star) return;
    setStars(Number(star.dataset.v));
  });

  // ---------- Forms ----------
  const soloForm = document.getElementById("solo-form");
  const sharedForm = document.getElementById("shared-form");

  // We keep these to know which ride to rate
  let lastRideIdToRate = null;
  let pendingMatch = null; // {match_id, my_ride_id, partner_user_name, share_per_user, ...}
  let pendingConfirmRideId = null; // my ride id (for rating)

  // SOLO BOOK
  soloForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const pickup_id = form.elements["pickup"].value;
    const dropoff_id = form.elements["dropoff"].value;
    const date = form.elements["date"].value;
    const time = form.elements["time"].value;

    if (pickup_id === dropoff_id) {
      showNotification("Pickup and Drop-off cannot be the same.", "error");
      return;
    }

    showNotification("Booking solo ride…", "info");

    try {
      const res = await fetch("/api/book_solo_ride", {
        method: "POST",
        headers: {"Content-Type":"application/json"},
        body: JSON.stringify({ user_id: userId, pickup_id, dropoff_id, date, time })
      });
      const data = await res.json();

      if (data.status !== "ok") {
        showNotification(data.message || "Could not book solo ride.", "error");
        return;
      }

      // Payment + rating UI
      lastRideIdToRate = data.ride_id;
      paymentText.textContent = "Please complete payment to confirm your solo ride.";
      paymentAmount.textContent = `₹${data.fare}`;
      openModal(paymentModal);

    } catch (err) {
      console.error(err);
      showNotification("Server error while booking solo ride.", "error");
    }
  });

  cancelPaymentBtn.addEventListener("click", () => {
    closeModal(paymentModal);
    showNotification("Payment cancelled.", "info");
  });

  payNowBtn.addEventListener("click", () => {
    closeModal(paymentModal);
    showNotification("Payment successful (dummy).", "success");
    // Open rating modal
    setStars(0);
    openModal(ratingModal);
  });

  skipRatingBtn.addEventListener("click", () => {
    closeModal(ratingModal);
    showNotification("Ride booked successfully!", "success");
    setTimeout(() => (window.location.href = "/profile"), 600);
  });

  submitRatingBtn.addEventListener("click", async () => {
    if (!lastRideIdToRate || selectedRating === 0) return;

    try {
      await fetch("/api/rate_ride", {
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body: JSON.stringify({
          ride_id: lastRideIdToRate,
          user_id: userId,
          rating: selectedRating,
          comment: ""
        })
      });
      closeModal(ratingModal);
      showNotification("Thanks! Rating submitted.", "success");
      setTimeout(() => (window.location.href = "/profile"), 600);
    } catch (err) {
      console.error(err);
      showNotification("Could not submit rating.", "error");
    }
  });

  // SHARED BOOK
  sharedForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const pickup_id = form.elements["pickup"].value;
    const dropoff_id = form.elements["dropoff"].value;
    const date = form.elements["date"].value;
    const time = form.elements["time"].value;
    const passengers = form.elements["passengers"].value;
    const buddy_pref = form.elements["buddy-preference"].value;

    if (pickup_id === dropoff_id) {
      showNotification("Pickup and Drop-off cannot be the same.", "error");
      return;
    }

    showNotification("Looking for a buddy match…", "info");
    waitHint.style.display = "flex";

    try {
      const res = await fetch("/api/book_shared_ride", {
        method: "POST",
        headers: {"Content-Type":"application/json"},
        body: JSON.stringify({ user_id: userId, pickup_id, dropoff_id, date, time, passengers, buddy_pref })
      });
      const data = await res.json();

      if (data.status === "matched") {
        waitHint.style.display = "none";
        pendingMatch = data.match;
        pendingConfirmRideId = data.match.my_ride_id;

        matchText.textContent =
          `Matched with ${data.match.partner_name} (${data.match.partner_gender}, ${data.match.partner_age}). ` +
          `Your fare share: ₹${data.match.share_per_user}. Do you accept?`;
        openModal(matchModal);
        return;
      }

if (data.status === "waiting") {
  pollRideId = data.ride_id;

  // stop spinner, show decision
  waitHint.style.display = "none";
  showDecisionPanel(true);
  showNotification("No immediate match found.", "info");

  // save values to reuse if user switches to solo
  const sharedValues = { pickup_id, dropoff_id, date, time };

  // WAIT 30 mins => start polling
  wait30Btn.onclick = () => {
    showDecisionPanel(false);
    waitHint.style.display = "flex";
    showNotification("Okay! We’ll keep searching for up to 30 minutes…", "info");

    if (pollTimer) clearInterval(pollTimer);

    pollTimer = setInterval(async () => {
      try {
        const r2 = await fetch(`/api/waitlist_status?ride_id=${pollRideId}`);
        const st = await r2.json();

        if (st.status === "matched") {
          clearInterval(pollTimer);
          pollTimer = null;

          waitHint.style.display = "none";
          pendingMatch = st.match;
          pendingConfirmRideId = st.match.my_ride_id;

          matchText.textContent =
            `Matched with ${st.match.partner_name} (${st.match.partner_gender}, ${st.match.partner_age}). ` +
            `Your fare share: ₹${st.match.share_per_user}. Do you accept?`;
          openModal(matchModal);
        }

        if (st.status === "expired") {
          clearInterval(pollTimer);
          pollTimer = null;
          waitHint.style.display = "none";
          showNotification("No match found in 30 minutes. Try again or book solo.", "error");
        }
      } catch (err) {
        console.error("poll error:", err);
      }
    }, 5000);
  };

  // SWITCH TO SOLO => switch tab + fill solo form
  switchSoloBtn.onclick = () => {
    showDecisionPanel(false);
    showNotification("Switching to Solo Ride…", "info");

    // switch tab UI
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach(c => c.classList.remove("active"));

    document.querySelector('[data-tab="soloTab"]').classList.add("active");
    document.getElementById("soloTab").classList.add("active");

    // fill solo form
    const soloFormEl = document.getElementById("solo-form");
    soloFormEl.elements["pickup"].value = sharedValues.pickup_id;
    soloFormEl.elements["dropoff"].value = sharedValues.dropoff_id;
    soloFormEl.elements["date"].value = sharedValues.date;
    soloFormEl.elements["time"].value = sharedValues.time;
  };

  return;
}



      waitHint.style.display = "none";
      showNotification("Unexpected server response.", "error");

    } catch (err) {
      console.error(err);
      waitHint.style.display = "none";
      showNotification("Server error while booking shared ride.", "error");
    }
  });

  rejectMatchBtn.addEventListener("click", async () => {
    closeModal(matchModal);
    if (!pendingMatch) return;

    try {
      await fetch("/api/confirm_match", {
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body: JSON.stringify({
          match_id: pendingMatch.match_id,
          user_id: userId,
          accepted: false
        })
      });
      showNotification("You rejected the match.", "info");
    } catch (err) {
      console.error(err);
      showNotification("Could not send rejection.", "error");
    }
  });

  acceptMatchBtn.addEventListener("click", async () => {
    closeModal(matchModal);
    if (!pendingMatch) return;

    try {
      const res = await fetch("/api/confirm_match", {
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body: JSON.stringify({
          match_id: pendingMatch.match_id,
          user_id: userId,
          accepted: true
        })
      });
      const out = await res.json();

      if (out.status === "pending_other_user") {
        showNotification("Accepted! Waiting for the other user…", "info");
        // poll match confirmation
        const interval = setInterval(async () => {
          const r = await fetch(`/api/match_status?match_id=${pendingMatch.match_id}`);
          const s = await r.json();
          if (s.status === "confirmed") {
            clearInterval(interval);
            showNotification("Match confirmed 🎉 Proceed to payment.", "success");

            lastRideIdToRate = pendingConfirmRideId;
            paymentText.textContent = "Shared ride confirmed. Please complete your payment.";
            paymentAmount.textContent = `₹${pendingMatch.share_per_user}`;
            openModal(paymentModal);
          }
          if (s.status === "cancelled") {
            clearInterval(interval);
            showNotification("Match cancelled (other user rejected).", "error");
          }
        }, 3000);
        return;
      }

      if (out.status === "confirmed") {
        showNotification("Match confirmed 🎉 Proceed to payment.", "success");
        lastRideIdToRate = pendingConfirmRideId;
        paymentText.textContent = "Shared ride confirmed. Please complete your payment.";
        paymentAmount.textContent = `₹${pendingMatch.share_per_user}`;
        openModal(paymentModal);
        return;
      }

      if (out.status === "cancelled") {
        showNotification("Match cancelled (other user rejected).", "error");
        return;
      }

      showNotification("Unexpected match response.", "error");

    } catch (err) {
      console.error(err);
      showNotification("Could not confirm match.", "error");
    }
  });
});
