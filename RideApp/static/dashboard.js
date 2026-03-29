document.addEventListener("DOMContentLoaded", () => {
  let currentEmail = "";

  // Google Apps Script OTP URL
  const API_URL = "https://script.google.com/macros/s/AKfycbzxZQM3EzdsQWp0K6_CNZhagj17dBBS0VNClj0D5RC-2HAbD5ZSE-_m7MopoP00HA6aKg/exec";

  // Navbar buttons
  const navLoginBtn = document.getElementById("navLoginBtn");
  const navRegisterBtn = document.getElementById("navRegisterBtn");
  const navLogoutBtn = document.getElementById("navLogoutBtn");

  // Auth section + cards
  const authSection = document.getElementById("authSection");
  const loginCard = document.getElementById("loginCard");
  const signupCard = document.getElementById("signupCard");
  const otpCard = document.getElementById("otpCard");

  // Forms
  const loginForm = document.getElementById("loginForm");
  const signupForm = document.getElementById("signupForm");
  const otpForm = document.getElementById("otpForm");

  // Notification
  const notificationElement = document.getElementById("notification");
  const notificationText = document.getElementById("notificationText");

  function showNotification(message, type = "info") {
    if (!notificationElement) return alert(message);
    notificationText.textContent = message;
    notificationElement.classList.remove("hidden");
    notificationElement.dataset.type = type;
    setTimeout(() => notificationElement.classList.add("hidden"), 4000);
  }

  function showAuthCard(card) {
    [loginCard, signupCard, otpCard].forEach(c => c.classList.add("hidden"));
    authSection.classList.remove("hidden");
    card.classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Close auth popup
  document.querySelectorAll(".close-btn").forEach(btn => {
    btn.addEventListener("click", () => authSection.classList.add("hidden"));
  });

  function setLoggedInUI(isLoggedIn) {
    navLoginBtn.classList.toggle("hidden", isLoggedIn);
    navRegisterBtn.classList.toggle("hidden", isLoggedIn);
    navLogoutBtn.classList.toggle("hidden", !isLoggedIn);
  }

  // Initial login state
  const storedUserId = localStorage.getItem("ridesyncUserId");
  const storedName = localStorage.getItem("ridesyncName");
  setLoggedInUI(!!(storedUserId && storedName));

  // NAV actions
  navLoginBtn.addEventListener("click", () => {
    showAuthCard(loginCard);
  });

  navRegisterBtn.addEventListener("click", () => {
    showAuthCard(signupCard);
  });

  navLogoutBtn.addEventListener("click", () => {
    localStorage.removeItem("ridesyncUserId");
    localStorage.removeItem("ridesyncName");
    setLoggedInUI(false);
    showNotification("Logged out.");
  });

  // ---------------- SIGNUP (NO OTP) ----------------
  signupForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const email = document.getElementById("signupEmail").value.trim().toLowerCase();
    const name = document.getElementById("signupName").value.trim();
    const age = document.getElementById("signupAge").value.trim();
    const gender = document.getElementById("signupGender").value;

    if (!email || !name || !age || !gender) {
      showNotification("Please fill all signup details.", "error");
      return;
    }

    // Check if already registered
    const checkRes = await fetch(`/api/check_email?email=${encodeURIComponent(email)}`);
    const checkData = await checkRes.json();
    if (checkData.exists) {
      showNotification("This email is already registered. Please Login.", "error");
      showAuthCard(loginCard);
      return;
    }

    // Save profile to SQLite
    try {
      const res = await fetch("/api/save_profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, name, age, gender })
      });

      const data = await res.json();
      if (data.status === "ok") {
        showNotification("Signup successful! Please login to receive OTP.", "info");

        // Auto switch to login
        document.getElementById("loginEmail").value = email;
        showAuthCard(loginCard);
      } else {
        showNotification(data.message || "Signup failed.", "error");
      }
    } catch (err) {
      console.error(err);
      showNotification("Server error during signup.", "error");
    }
  });

  // ---------------- LOGIN: SEND OTP ----------------
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    currentEmail = document.getElementById("loginEmail").value.trim().toLowerCase();
    if (!currentEmail) {
      showNotification("Please enter your email.", "error");
      return;
    }

    // Must exist in SQLite
    const checkRes = await fetch(`/api/check_email?email=${encodeURIComponent(currentEmail)}`);
    const checkData = await checkRes.json();
    if (!checkData.exists) {
      showNotification("Email not registered. Please Sign Up first.", "error");
      showAuthCard(signupCard);
      return;
    }

    // Send OTP via Apps Script
    try {
      showNotification(`Sending OTP to ${currentEmail}...`);

      const response = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "sendOtp", email: currentEmail }),
        redirect: "follow"
      });

      const text = await response.text();
      let result = JSON.parse(text);

      if (result.success) {
        showNotification("OTP sent! Check your email.", "info");
        showAuthCard(otpCard);
      } else {
        showNotification("Failed to send OTP. Check Apps Script.", "error");
      }
    } catch (err) {
      console.error(err);
      showNotification("OTP server error (Apps Script).", "error");
    }
  });

  // ---------------- OTP VERIFY (ONLY ONCE) ----------------
  otpForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const otp = [...document.querySelectorAll(".otp-input")].map(i => i.value).join("");
    if (otp.length !== 6) {
      showNotification("Please enter the 6-digit OTP.", "error");
      return;
    }

    try {
      const response = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "verifyOtp", email: currentEmail, otp }),
        redirect: "follow"
      });

      const text = await response.text();
      const result = JSON.parse(text);

      if (!result.success) {
        showNotification("Invalid OTP. Try again.", "error");
        return;
      }

      // OTP verified -> login_success (get user_id + name)
      const backendRes = await fetch("/api/login_success", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: currentEmail })
      });

      const backendData = await backendRes.json();
      if (backendData.status === "ok") {
        localStorage.setItem("ridesyncUserId", backendData.user_id);
        localStorage.setItem("ridesyncName", backendData.name);

        setLoggedInUI(true);
        authSection.classList.add("hidden");
        showNotification(`Welcome, ${backendData.name}!`, "info");

        window.location.href = "/autowait";
      } else {
        showNotification(backendData.message || "Login failed.", "error");
      }
    } catch (err) {
      console.error(err);
      showNotification("OTP verification server error.", "error");
    }
  });

  // OTP auto focus
  document.querySelectorAll(".otp-input").forEach((input, index, arr) => {
    input.addEventListener("input", () => {
      input.value = input.value.replace(/[^0-9]/g, "");
      if (input.value && index < arr.length - 1) arr[index + 1].focus();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Backspace" && !input.value && index > 0) arr[index - 1].focus();
    });
  });
});
