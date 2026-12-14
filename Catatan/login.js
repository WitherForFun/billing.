const PIN_HASH_KEY = "ps_rental_income_pin_hash_v1";
const AUTH_SESSION_KEY = "ps_rental_income_unlocked_v1";

const loginCard = document.getElementById("loginCard");
const loginTitle = document.getElementById("loginTitle");
const loginSubtitle = document.getElementById("loginSubtitle");
const pinLabel = document.getElementById("pinLabel");
const pinInput = document.getElementById("pinInput");
const confirmField = document.getElementById("confirmField");
const confirmPinInput = document.getElementById("confirmPinInput");
const loginError = document.getElementById("loginError");
const submitBtn = document.getElementById("submitBtn");
const loginForm = document.getElementById("loginForm");
const wrongPasswordAudio = document.getElementById("wrongPasswordAudio");


        let stopAudioTimer = null;

        function playWrongPasswordSound() {
            if (!wrongPasswordAudio) return;
            try {
                if (stopAudioTimer) {
                    clearTimeout(stopAudioTimer);
                    stopAudioTimer = null;
                }
                wrongPasswordAudio.pause();
                wrongPasswordAudio.currentTime = 0;
                wrongPasswordAudio.play().catch((err) => {
                    console.warn("MP3 playback blocked/failed:", err);
                });
                stopAudioTimer = setTimeout(() => {
                    wrongPasswordAudio.pause();
                    wrongPasswordAudio.currentTime = 0;
                }, 5500);
            } catch (err) {
                console.warn("Error sound failed:", err);
            }
        }

        function triggerWrongAttemptFeedback(message) {
            loginError.textContent = message;
            playWrongPasswordSound();
            loginCard.classList.remove("login-shake");
            void loginCard.offsetWidth;
            loginCard.classList.add("login-shake");
        }

        async function hashText(text) {
            if (window.crypto && window.crypto.subtle) {
                const data = new TextEncoder().encode(text);
                const digest = await window.crypto.subtle.digest("SHA-256", data);
                return Array.from(new Uint8Array(digest))
                    .map((b) => b.toString(16).padStart(2, "0"))
                    .join("");
            }
            return btoa(unescape(encodeURIComponent(text)));
        }

        const savedHash = localStorage.getItem(PIN_HASH_KEY);
        const isFirstSetup = !savedHash;

        if (isFirstSetup) {
            loginTitle.textContent = "Set Income Log PIN";
            loginSubtitle.textContent = "Create a PIN or password to protect your Daily Income Log.";
            pinLabel.textContent = "New PIN / Password";
            confirmField.style.display = "flex";
            confirmPinInput.required = true;
            submitBtn.textContent = "Save & Unlock";
        } else if (sessionStorage.getItem(AUTH_SESSION_KEY) === "true") {
            window.location.replace("income.html");
        }

        loginForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            loginError.textContent = "";

            const entered = pinInput.value.trim();
            if (!entered) {
                triggerWrongAttemptFeedback("Please enter a PIN or password.");
                return;
            }

            if (isFirstSetup) {
                if (entered.length < 4) {
                    triggerWrongAttemptFeedback("Use at least 4 characters.");
                    return;
                }
                if (entered !== confirmPinInput.value.trim()) {
                    triggerWrongAttemptFeedback("PIN / Password does not match.");
                    return;
                }
                const newHash = await hashText(entered);
                localStorage.setItem(PIN_HASH_KEY, newHash);
                sessionStorage.setItem(AUTH_SESSION_KEY, "true");
                window.location.replace("income.html");
                return;
            }

            const enteredHash = await hashText(entered);
            if (enteredHash === savedHash) {
                sessionStorage.setItem(AUTH_SESSION_KEY, "true");
                window.location.replace("income.html");
            } else {
                triggerWrongAttemptFeedback("Wrong PIN or password.");
                pinInput.value = "";
                pinInput.focus();
            }
        });

function lockIncomeLog() {
    sessionStorage.removeItem("ps_rental_income_unlocked_v1");
    window.location.replace("login.html");
}

function resetIdleTimer() {
    if (idleTimerId !== null) {
        clearTimeout(idleTimerId);
        idleTimerId = null;
    }
    const minutes = Math.max(0, parseFloat(idleMinutesInput.value) || 0);
    if (minutes > 0) {
        idleTimerId = setTimeout(lockIncomeLog, Math.round(minutes * 60 * 1000));
    }
}

const savedMinutes = localStorage.getItem(IDLE_MINUTES_KEY);
if (savedMinutes !== null && !Number.isNaN(parseFloat(savedMinutes))) {
    idleMinutesInput.value = savedMinutes;
}

idleMinutesInput.addEventListener("input", () => {
    const cleaned = Math.max(0, parseFloat(idleMinutesInput.value) || 0);
    localStorage.setItem(IDLE_MINUTES_KEY, String(cleaned));
    resetIdleTimer();
});

document.getElementById("lockLogBtn").addEventListener("click", lockIncomeLog);

["mousemove", "mousedown", "keydown", "touchstart", "scroll", "click"].forEach((evt) => {
    window.addEventListener(evt, resetIdleTimer, { passive: true });
});

document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
        resetIdleTimer();
    }
});

resetIdleTimer();