const STORAGE_KEY = "ps_rental_billing_state_v5";
const AUTO_RESET_NEGATIVE_SECONDS = -25;

const stationsGrid = document.getElementById("stationsGrid");
const ps3DefaultRateInput = document.getElementById("ps3DefaultRate");
const ps4DefaultRateInput = document.getElementById("ps4DefaultRate");
const alarmAutoStopInput = document.getElementById("alarmAutoStopSec");
const wakeLockToggle = document.getElementById("wakeLockToggle");
const addPs3Btn = document.getElementById("addPs3Btn");
const addPs4Btn = document.getElementById("addPs4Btn");
const alarmTemplateSrc = document.getElementById("alarmTemplate").getAttribute("src");

const AUDIO_PRESETS = [
    { value: alarmTemplateSrc, label: "Default Alarm" },
    { value: "/MP3/PS4 TV1.mp3", label: "PS4 #1 — Waktu Habis" },
    { value: "/MP3/PS4 TV2.mp3", label: "PS4 #2 — Waktu Habis" },
    { value: "/MP3/PS3 TV3.mp3", label: "PS3 #3 — Waktu Habis" },
    { value: "/MP3/PS3 TV4.mp3", label: "PS3 #4 — Waktu Habis" },
    { value: "/MP3/PS3 TV5.mp3", label: "PS3 #5 — Waktu Habis" },
    { value: "/MP3/PS3 TV6.mp3", label: "PS3 #6 — Waktu Habis" },
    { value: "/MP3/PS3 TV7.mp3", label: "PS3 #7 — Waktu Habis" },
    { value: "/MP3/PS3 TV8.mp3", label: "PS3 #8 — Waktu Habis" },
    { value: "/MP3/PS3 TV9.mp3", label: "PS3 #9 — Waktu Habis" },
    { value: "/MP3/PS3 TV10.mp3", label: "PS3 #10 — Waktu Habis" }
];

const historyBody = document.getElementById("historyBody");
const clearHistoryBtn = document.getElementById("clearHistoryBtn");

const stations = new Map();
let stationCounter = 0;
let ps3Count = 0;
let ps4Count = 0;
let isInitializing = false;
let sessionHistory = [];
let incomeHistory = [];
let stationWakeLock = null;
let wakeLockErrorText = "";
let wakeLockEnabled = true;

function isWakeLockEnabled() {
    if (wakeLockToggle) return Boolean(wakeLockToggle.checked);
    return Boolean(wakeLockEnabled);
}

function hasAnyRunningStation() {
    for (const state of stations.values()) {
        if (state.isRunning) return true;
    }
    return false;
}

async function syncStationWakeLock() {
    if (!("wakeLock" in navigator)) {
        wakeLockErrorText = "unsupported";
        return;
    }

    const shouldKeepAwake = isWakeLockEnabled() && hasAnyRunningStation() && !document.hidden;

    if (!shouldKeepAwake) {
        if (stationWakeLock) {
            try {
                await stationWakeLock.release();
            } catch (_) {}
            stationWakeLock = null;
        }
        return;
    }

    try {
        if (stationWakeLock && !stationWakeLock.released) return;
        stationWakeLock = await navigator.wakeLock.request("screen");
        wakeLockErrorText = "";
        stationWakeLock.addEventListener("release", () => {
            stationWakeLock = null;
        });
    } catch (err) {
        wakeLockErrorText = `${err.name}: ${err.message}`;
        console.warn("Station wake lock unavailable:", err);
    }
}

function getDefaultRateForConsole(consoleType) {
    if (consoleType === "PS4") {
        return parseFloat(ps4DefaultRateInput.value) || 0;
    }
    return parseFloat(ps3DefaultRateInput.value) || 0;
}

function buildAlarmSelectHtml(selectedSrc) {
    const knownValues = new Set(AUDIO_PRESETS.map((p) => p.value));
    const options = AUDIO_PRESETS.map(
        (preset) =>
            `<option value="${preset.value}" ${preset.value === selectedSrc ? "selected" : ""}>${preset.label}</option>`
    );

    if (selectedSrc && !knownValues.has(selectedSrc)) {
        options.unshift(`<option value="${selectedSrc}" selected>Custom (${selectedSrc})</option>`);
    }

    return `
        <div class="field-row">
            <label>Timeout Audio:</label>
            <select class="alarm-select">
                ${options.join("")}
            </select>
        </div>
    `;
}

function formatSignedHMS(sec) {
    const num = Number.isFinite(sec) ? Math.trunc(sec) : 0;
    const sign = num < 0 ? "-" : "";
    const absSec = Math.abs(num);
    const hrs = Math.floor(absSec / 3600);
    const mins = Math.floor((absSec % 3600) / 60);
    const secs = absSec % 60;
    return sign + [hrs, mins, secs].map((n) => String(n).padStart(2, "0")).join(":");
}

function formatSecondsHMS(sec) {
    const safeSec = Math.max(0, Math.floor(sec));
    const hrs = Math.floor(safeSec / 3600);
    const mins = Math.floor((safeSec % 3600) / 60);
    const secs = safeSec % 60;
    return [hrs, mins, secs].map((n) => String(n).padStart(2, "0")).join(":");
}

function formatRupiah(amount) {
    const num = Number.isFinite(amount) ? Math.round(amount) : 0;
    return `Rp ${num.toLocaleString("id-ID")}`;
}

function formatBillDisplay(billValue) {
    if (typeof billValue === "number") {
        return formatRupiah(billValue);
    }
    const text = String(billValue || "0").trim();
    if (/^rp\b/i.test(text)) {
        return text;
    }
    const digitsOnly = text.replace(/[^0-9-]/g, "");
    const parsed = parseInt(digitsOnly, 10);
    return Number.isFinite(parsed) ? formatRupiah(parsed) : `Rp ${text}`;
}

function syncCardBorderState(state) {
    const isOvertimeOrTimeUp = state.totalSeconds < 0 || state.isTimeUp;
    const isPaused =
        !state.isRunning &&
        !isOvertimeOrTimeUp &&
        ((state.elements.modeSelect.value === "countdown" &&
            state.totalSeconds !== state.initialCountdownSeconds) ||
            (state.elements.modeSelect.value === "open" && state.totalSeconds > 0));

    state.card.classList.toggle("is-running", Boolean(state.isRunning && !isOvertimeOrTimeUp));
    state.card.classList.toggle("is-paused", Boolean(isPaused));
    state.card.classList.toggle("time-up", Boolean(isOvertimeOrTimeUp));
}

function saveState() {
    if (isInitializing) return;

    const stationList = [];
    stations.forEach((state) => {
        stationList.push({
            id: state.id,
            consoleType: state.elements.consoleSelect.value,
            name: state.elements.nameInput.value,
            rate: parseFloat(state.elements.rateInput.value) || 0,
            mode: state.elements.modeSelect.value,
            alarmSrc: state.alarmSrc || alarmTemplateSrc,
            hrs: parseInt(state.elements.hrsInput.value, 10) || 0,
            mins: parseInt(state.elements.minsInput.value, 10) || 0,
            secs: parseInt(state.elements.secsInput.value, 10) || 0,
            totalSeconds: state.totalSeconds,
            initialCountdownSeconds: state.initialCountdownSeconds,
            isRunning: state.isRunning,
            isTimeUp: state.isTimeUp,
            alarmTriggered: state.alarmTriggered,
            lastTickTimestamp: state.isRunning ? Date.now() : null
        });
    });

    const payload = {
        stationCounter,
        ps3Count,
        ps4Count,
        ps3DefaultRate: parseFloat(ps3DefaultRateInput.value) || 5000,
        ps4DefaultRate: parseFloat(ps4DefaultRateInput.value) || 7000,
        alarmAutoStopSec: parseInt(alarmAutoStopInput.value, 10) || 10,
        wakeLockEnabled: isWakeLockEnabled(),
        stations: stationList,
        sessionHistory,
        incomeHistory
    };

    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (err) {
        console.warn("Storage write skipped:", err);
    }
}

function createStation(consoleType = "PS3", savedData = null, customName = null) {
    let id, normalizedType, name, initialRate;

    if (savedData) {
        id = savedData.id;
        normalizedType = savedData.consoleType === "PS4" ? "PS4" : "PS3";
        name = savedData.name;
        initialRate = savedData.rate;
    } else {
        stationCounter += 1;
        normalizedType = consoleType === "PS4" ? "PS4" : "PS3";
        if (normalizedType === "PS3") {
            ps3Count += 1;
        } else {
            ps4Count += 1;
        }
        id = `station-${stationCounter}`;
        name =
            customName ||
            (normalizedType === "PS3" ? `PS3 #${ps3Count}` : `PS4 #${ps4Count}`);
        initialRate = getDefaultRateForConsole(normalizedType);
    }

    const initialAlarmSrc = savedData && savedData.alarmSrc ? savedData.alarmSrc : alarmTemplateSrc;
    const audio = new Audio(initialAlarmSrc);
    audio.preload = "auto";
    audio.loop = true;

    const card = document.createElement("section");
    card.className = `station-card ${normalizedType === "PS4" ? "ps4-card" : "ps3-card"}`;
    card.dataset.stationId = id;

    const initialMode = savedData ? savedData.mode : "countdown";
    const initialHrs = savedData ? savedData.hrs : 1;
    const initialMins = savedData ? savedData.mins : 0;
    const initialSecs = savedData ? savedData.secs : 0;

    card.innerHTML = `
        <div class="station-header">
            <span class="console-badge ${normalizedType === "PS4" ? "badge-ps4" : "badge-ps3"}">${normalizedType}</span>
            <input type="text" class="station-name" value="${name}" aria-label="Station Name">
            <button type="button" class="btn-remove" title="Remove Station">✕</button>
        </div>

        <div class="field-row">
            <label>Console:</label>
            <select class="console-select">
                <option value="PS3" ${normalizedType === "PS3" ? "selected" : ""}>PlayStation 3</option>
                <option value="PS4" ${normalizedType === "PS4" ? "selected" : ""}>PlayStation 4</option>
            </select>
        </div>

        <div class="field-row">
            <label>Hourly Rate:</label>
            <input type="number" class="rate-input" value="${initialRate}" min="0" step="500">
        </div>

        <div class="field-row">
            <label>Mode:</label>
            <select class="mode-select">
                <option value="countdown" ${initialMode === "countdown" ? "selected" : ""}>Countdown</option>
                <option value="open" ${initialMode === "open" ? "selected" : ""}>Open Time</option>
            </select>
        </div>

        ${buildAlarmSelectHtml(initialAlarmSrc)}

        <div class="duration-box" style="display: ${initialMode === "countdown" ? "flex" : "none"};">
            <div class="duration-inputs">
                <label>Hrs:</label>
                <input type="number" class="hrs-input" value="${initialHrs}" min="0">
                <label>Min:</label>
                <input type="number" class="mins-input" value="${initialMins}" min="0" max="59">
                <label>Sec:</label>
                <input type="number" class="secs-input" value="${initialSecs}" min="0" max="59">
            </div>
            <div class="quick-add">
                <button type="button" class="sub-1h">-1h</button>
                <button type="button" class="add-30m">+30m</button>
                <button type="button" class="add-1h">+1h</button>
            </div>
        </div>

        <div class="readout">
            <div class="readout-line">
                <span>Status</span>
                <span class="status-text">Ready</span>
            </div>
            <div class="readout-line">
                <span>Time</span>
                <span class="time-display">01:00:00</span>
            </div>
            <div class="readout-line">
                <span>Bill</span>
                <span class="bill-display">${formatRupiah(initialRate)}</span>
            </div>
        </div>

        <div class="actions-grid">
            <button type="button" class="btn-start">Start</button>
            <button type="button" class="btn-pause">Pause</button>
            <button type="button" class="btn-finish">Finish</button>
            <button type="button" class="btn-reset">Reset</button>
            <button type="button" class="btn-stop-alarm">Stop Alarm</button>
        </div>
    `;

    const state = {
        id,
        card,
        audio,
        alarmSrc: initialAlarmSrc,
        intervalId: null,
        alarmTimeoutId: null,
        totalSeconds: savedData ? savedData.totalSeconds : 3600,
        initialCountdownSeconds: savedData ? savedData.initialCountdownSeconds : 3600,
        isRunning: false,
        isTimeUp: savedData ? Boolean(savedData.isTimeUp) : false,
        alarmTriggered: savedData ? Boolean(savedData.alarmTriggered) : false,
        elements: {
            badge: card.querySelector(".console-badge"),
            nameInput: card.querySelector(".station-name"),
            consoleSelect: card.querySelector(".console-select"),
            rateInput: card.querySelector(".rate-input"),
            modeSelect: card.querySelector(".mode-select"),
            alarmSelect: card.querySelector(".alarm-select"),
            durationBox: card.querySelector(".duration-box"),
            hrsInput: card.querySelector(".hrs-input"),
            minsInput: card.querySelector(".mins-input"),
            secsInput: card.querySelector(".secs-input"),
            statusText: card.querySelector(".status-text"),
            timeDisplay: card.querySelector(".time-display"),
            billDisplay: card.querySelector(".bill-display")
        }
    };

    stations.set(id, state);
    stationsGrid.appendChild(card);
    bindStationEvents(state);

    if (savedData) {
        restoreStationProgress(state, savedData);
    } else {
        syncFromInputs(state);
        syncCardBorderState(state);
        saveState();
    }
}

function restoreStationProgress(state, savedData) {
    const mode = savedData.mode;

    if (savedData.isRunning && savedData.lastTickTimestamp) {
        const elapsedSec = Math.max(0, Math.floor((Date.now() - savedData.lastTickTimestamp) / 1000));

        if (mode === "countdown") {
            const wasPositive = savedData.totalSeconds > 0;
            state.totalSeconds = savedData.totalSeconds - elapsedSec;

            if (state.totalSeconds <= AUTO_RESET_NEGATIVE_SECONDS) {
                state.totalSeconds = AUTO_RESET_NEGATIVE_SECONDS;
                updateReadout(state);
                finishStation(state, true);
                return;
            }

            if (state.totalSeconds <= 0) {
                state.isTimeUp = true;
                setStatus(state, "TIME'S UP! (Overtime)", true);
                if (wasPositive && !state.alarmTriggered) {
                    state.alarmTriggered = true;
                    recordHistory(state, "Time Out");
                }
                triggerStationAlarm(state);
            } else {
                setStatus(state, "Playing", false);
            }

            updateReadout(state);
            startStation(state, true);
        } else {
            state.totalSeconds = savedData.totalSeconds + elapsedSec;
            updateReadout(state);
            startStation(state, true);
        }
    } else if (state.totalSeconds < 0 || savedData.isTimeUp) {
        state.isTimeUp = true;
        setStatus(state, state.totalSeconds < 0 ? "TIME'S UP! (Overtime)" : "TIME'S UP!", true);
        updateReadout(state);
        if (state.alarmTriggered) {
            triggerStationAlarm(state);
        }
    } else if (
        (mode === "countdown" && state.totalSeconds !== state.initialCountdownSeconds) ||
        (mode === "open" && state.totalSeconds > 0)
    ) {
        setStatus(state, "Paused", false);
        updateReadout(state);
    } else {
        setStatus(state, "Ready", false);
        updateReadout(state);
    }

    syncCardBorderState(state);
}

function bindStationEvents(state) {
    const { card, elements } = state;

    elements.nameInput.addEventListener("input", saveState);

    elements.consoleSelect.addEventListener("change", () => {
        const selected = elements.consoleSelect.value;
        const isPs4 = selected === "PS4";
        card.classList.toggle("ps4-card", isPs4);
        card.classList.toggle("ps3-card", !isPs4);
        elements.badge.textContent = selected;
        elements.badge.classList.toggle("badge-ps4", isPs4);
        elements.badge.classList.toggle("badge-ps3", !isPs4);

        if (!state.isRunning) {
            elements.rateInput.value = getDefaultRateForConsole(selected);
            updateReadout(state);
        }
        saveState();
    });

    elements.modeSelect.addEventListener("change", () => {
        const isCountdown = elements.modeSelect.value === "countdown";
        elements.durationBox.style.display = isCountdown ? "flex" : "none";
        resetStation(state, false);
    });

    elements.alarmSelect.addEventListener("change", () => {
        const nextSrc = elements.alarmSelect.value || alarmTemplateSrc;
        const wasPlaying = !state.audio.paused;

        stopStationAlarm(state);
        state.alarmSrc = nextSrc;
        state.audio.src = nextSrc;
        state.audio.load();

        if (wasPlaying) {
            triggerStationAlarm(state);
        }
        saveState();
    });

    const onDurationEdit = () => {
        if (!state.isRunning) syncFromInputs(state);
        saveState();
    };

    elements.hrsInput.addEventListener("input", onDurationEdit);
    elements.minsInput.addEventListener("input", onDurationEdit);
    elements.secsInput.addEventListener("input", onDurationEdit);

    elements.rateInput.addEventListener("input", () => {
        updateReadout(state);
        saveState();
    });

    card.querySelector(".sub-1h").addEventListener("click", () => addSeconds(state, -60 * 60));
    card.querySelector(".add-30m").addEventListener("click", () => addSeconds(state, 30 * 60));
    card.querySelector(".add-1h").addEventListener("click", () => addSeconds(state, 60 * 60));

    card.querySelector(".btn-start").addEventListener("click", () => startStation(state));
    card.querySelector(".btn-pause").addEventListener("click", () => pauseStation(state));
    card.querySelector(".btn-finish").addEventListener("click", () => finishStation(state, false));
    card.querySelector(".btn-reset").addEventListener("click", () => resetStation(state, true));
    card.querySelector(".btn-stop-alarm").addEventListener("click", () => stopStationAlarm(state));

    card.querySelector(".btn-remove").addEventListener("click", () => {
        const stationName = elements.nameInput.value || state.id;
        if (!confirm(`Remove ${stationName}?`)) return;

        stopStationInterval(state);
        stopStationAlarm(state);
        card.remove();
        stations.delete(state.id);
        saveState();
        syncStationWakeLock();
    });
}

function syncFromInputs(state) {
    const mode = state.elements.modeSelect.value;
    if (mode === "countdown") {
        const hrs = Math.max(0, parseInt(state.elements.hrsInput.value, 10) || 0);
        const mins = Math.min(59, Math.max(0, parseInt(state.elements.minsInput.value, 10) || 0));
        const secs = Math.min(59, Math.max(0, parseInt(state.elements.secsInput.value, 10) || 0));
        state.totalSeconds = hrs * 3600 + mins * 60 + secs;
        state.initialCountdownSeconds = state.totalSeconds;
    } else {
        state.totalSeconds = 0;
        state.initialCountdownSeconds = 0;
    }
    state.alarmTriggered = false;
    updateReadout(state);
    syncCardBorderState(state);
}

function addSeconds(state, secsToAdd) {
    if (state.elements.modeSelect.value !== "countdown") return;

    if (!state.isRunning && state.totalSeconds === state.initialCountdownSeconds) {
        const currentHrs = Math.max(0, parseInt(state.elements.hrsInput.value, 10) || 0);
        const currentMins = Math.max(0, parseInt(state.elements.minsInput.value, 10) || 0);
        const currentSecs = Math.max(0, parseInt(state.elements.secsInput.value, 10) || 0);
        const combinedSecs = Math.max(0, currentHrs * 3600 + currentMins * 60 + currentSecs + secsToAdd);

        state.elements.hrsInput.value = Math.floor(combinedSecs / 3600);
        state.elements.minsInput.value = Math.floor((combinedSecs % 3600) / 60);
        state.elements.secsInput.value = combinedSecs % 60;
        syncFromInputs(state);
    } else {
        state.totalSeconds = Math.max(0, state.totalSeconds + secsToAdd);
        state.initialCountdownSeconds = Math.max(0, state.initialCountdownSeconds + secsToAdd);
        if (state.totalSeconds > 0) {
            state.isTimeUp = false;
            state.alarmTriggered = false;
            stopStationAlarm(state);
            if (state.isRunning) {
                setStatus(state, "Playing", false);
            } else {
                setStatus(state, "Paused", false);
            }
        }
        updateReadout(state);
    }
    syncCardBorderState(state);
    saveState();
}

function startStation(state, isResumingFromRefresh = false) {
    if (state.isRunning) return;

    const mode = state.elements.modeSelect.value;
    if (mode === "countdown" && state.totalSeconds === 0 && !state.isTimeUp) {
        syncFromInputs(state);
        if (state.totalSeconds <= 0) {
            if (!isResumingFromRefresh) {
                alert("Set hours, minutes, or seconds above 0 first.");
            }
            return;
        }
    }

    if (state.totalSeconds > 0) {
        stopStationAlarm(state);
        state.isTimeUp = false;
        state.alarmTriggered = false;
        setStatus(state, "Playing", false);
    } else {
        setStatus(state, "TIME'S UP! (Overtime)", true);
        triggerStationAlarm(state);
    }

    state.isRunning = true;
    syncCardBorderState(state);
    saveState();
    syncStationWakeLock();

    state.intervalId = setInterval(() => {
        if (mode === "countdown") {
            state.totalSeconds -= 1;

            if (state.totalSeconds <= AUTO_RESET_NEGATIVE_SECONDS) {
                updateReadout(state);
                finishStation(state, true);
                return;
            }

            if (state.totalSeconds <= 0 && !state.alarmTriggered) {
                state.alarmTriggered = true;
                state.isTimeUp = true;
                setStatus(state, "TIME'S UP! (Overtime)", true);
                triggerStationAlarm(state);
                recordHistory(state, "Time Out");
            } else if (state.totalSeconds < 0) {
                setStatus(state, "TIME'S UP! (Overtime)", true);
                if (state.audio.paused) {
                    triggerStationAlarm(state);
                }
            }

            updateReadout(state);
            syncCardBorderState(state);
            saveState();
        } else {
            state.totalSeconds += 1;
            updateReadout(state);
            syncCardBorderState(state);
            saveState();
        }
    }, 1000);
}

function pauseStation(state) {
    if (!state.isRunning) return;
    stopStationInterval(state);
    state.isRunning = false;
    setStatus(state, state.totalSeconds < 0 ? "Paused (Overtime)" : "Paused", state.totalSeconds < 0);
    syncCardBorderState(state);
    recordHistory(state, state.totalSeconds < 0 ? "Paused (Overtime)" : "Paused", {
        includeRemainingOnPause: true
    });
    saveState();
    syncStationWakeLock();
}

function hasActiveSessionProgress(state) {
    return (
        state.isRunning ||
        state.isTimeUp ||
        state.totalSeconds < 0 ||
        (state.elements.modeSelect.value === "countdown" &&
            state.totalSeconds !== state.initialCountdownSeconds) ||
        (state.elements.modeSelect.value === "open" && state.totalSeconds > 0)
    );
}

function clearStationToReady(state) {
    stopStationInterval(state);
    stopStationAlarm(state);
    state.isRunning = false;
    state.isTimeUp = false;
    state.alarmTriggered = false;
    setStatus(state, "Ready", false);
    syncFromInputs(state);
    syncCardBorderState(state);
    saveState();
    syncStationWakeLock();
}

function finishStation(state, isAutoReset = false) {
    const hadActivity = hasActiveSessionProgress(state);

    if (hadActivity) {
        const label = isAutoReset
            ? "Auto-Reset (-25s)"
            : state.totalSeconds < 0
            ? "Finished (With Overtime)"
            : "Finished";
        recordHistory(state, label, { countTowardIncome: true });
    }

    clearStationToReady(state);
}

function resetStation(state, shouldLogHistory = true) {
    const hadActivity = hasActiveSessionProgress(state);

    if (shouldLogHistory && hadActivity) {
        recordHistory(state, "Reset (Cancelled)", { countTowardIncome: false });
    }

    clearStationToReady(state);
}

function stopStationInterval(state) {
    if (state.intervalId !== null) {
        clearInterval(state.intervalId);
        state.intervalId = null;
    }
}

function triggerStationAlarm(state) {
    if (state.alarmTimeoutId !== null) {
        clearTimeout(state.alarmTimeoutId);
        state.alarmTimeoutId = null;
    }

    const desiredSrc = state.alarmSrc || alarmTemplateSrc;
    if (desiredSrc && state.audio.getAttribute("src") !== desiredSrc && state.audio.src !== desiredSrc) {
        state.audio.src = desiredSrc;
    }

    state.audio.loop = true;
    if (state.audio.paused) {
        state.audio.currentTime = 0;
        state.audio.play().catch((err) => {
            console.log(`Audio playback blocked/failed for ${state.id}:`, err);
        });
    }
}

function stopStationAlarm(state) {
    if (state.alarmTimeoutId !== null) {
        clearTimeout(state.alarmTimeoutId);
        state.alarmTimeoutId = null;
    }
    state.audio.loop = false;
    state.audio.pause();
    state.audio.currentTime = 0;
    syncCardBorderState(state);
}

function setStatus(state, text, isAlert) {
    state.elements.statusText.textContent = text;
    state.elements.statusText.classList.toggle("alert", isAlert);
    syncCardBorderState(state);
}

function updateReadout(state) {
    state.elements.timeDisplay.textContent = formatSignedHMS(state.totalSeconds);

    const rate = parseFloat(state.elements.rateInput.value) || 0;
    const mode = state.elements.modeSelect.value;
    const billableSeconds =
        mode === "countdown"
            ? Math.max(0, state.initialCountdownSeconds)
            : Math.max(0, state.totalSeconds);
    const cost = Math.round((billableSeconds / 3600) * rate);

    state.elements.billDisplay.textContent = formatRupiah(cost);
}

function createDefaultStations() {
    isInitializing = true;
    stationsGrid.innerHTML = "";
    stations.clear();
    stationCounter = 0;
    ps3Count = 0;
    ps4Count = 0;

    // 1st and 2nd: PS4
    for (let i = 0; i < 2; i += 1) {
        createStation("PS4");
    }

    // 3rd to 10th: PS3
    for (let i = 0; i < 8; i += 1) {
        createStation("PS3", null, `PS3 #${i + 3}`);
    }

    isInitializing = false;
    saveState();
}

ps3DefaultRateInput.addEventListener("input", saveState);
ps4DefaultRateInput.addEventListener("input", saveState);
alarmAutoStopInput.addEventListener("input", saveState);

if (wakeLockToggle) {
    wakeLockToggle.addEventListener("change", () => {
        wakeLockEnabled = wakeLockToggle.checked;
        saveState();
        syncStationWakeLock();
    });
}

function initApp() {
    localStorage.removeItem("ps_rental_billing_state_v1");
    localStorage.removeItem("ps_rental_billing_state_v2");
    localStorage.removeItem("ps_rental_billing_state_v3");
    localStorage.removeItem("ps_rental_billing_state_v4");

    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
        try {
            const saved = JSON.parse(raw);
            if (saved && Array.isArray(saved.stations) && saved.stations.length >= 1) {
                isInitializing = true;
                stationCounter = saved.stationCounter || 0;
                ps3Count = saved.ps3Count || 0;
                ps4Count = saved.ps4Count || 0;
                ps3DefaultRateInput.value = saved.ps3DefaultRate ?? 5000;
                ps4DefaultRateInput.value = saved.ps4DefaultRate ?? 7000;
                alarmAutoStopInput.value = saved.alarmAutoStopSec ?? 10;
                wakeLockEnabled = saved.wakeLockEnabled ?? true;
                if (wakeLockToggle) {
                    wakeLockToggle.checked = wakeLockEnabled;
                }
                sessionHistory = Array.isArray(saved.sessionHistory) ? saved.sessionHistory : [];
                incomeHistory = Array.isArray(saved.incomeHistory) ? saved.incomeHistory : [];

                saved.stations.forEach((st) => createStation(st.consoleType, st));
                isInitializing = false;
                renderHistory();
                saveState();
                syncStationWakeLock();
                return;
            }
        } catch (e) {
            console.warn("Could not parse saved station data, loading defaults:", e);
        }
    }

    if (wakeLockToggle) {
        wakeLockToggle.checked = wakeLockEnabled;
    }
    createDefaultStations();
    renderHistory();
    syncStationWakeLock();
}

function recordHistory(state, eventLabel, options = {}) {
    const stationName = state.elements.nameInput.value || state.id;
    const rate = parseFloat(state.elements.rateInput.value) || 0;
    const mode = state.elements.modeSelect.value;
    const overtimeSec = state.totalSeconds < 0 ? Math.abs(state.totalSeconds) : 0;

    const setDurationSec =
        mode === "countdown"
            ? Math.max(0, state.initialCountdownSeconds)
            : Math.max(0, state.totalSeconds);

    const bill = formatRupiah((setDurationSec / 3600) * rate);
    const baseDurationText = formatSecondsHMS(setDurationSec);

    const durationText =
        overtimeSec > 0
            ? `${baseDurationText} (Overtime: ${formatSecondsHMS(overtimeSec)})`
            : baseDurationText;

    const remainingText =
        options.includeRemainingOnPause && mode === "countdown"
            ? formatSignedHMS(state.totalSeconds)
            : "-";

    const now = new Date();
    const entry = {
        timestamp: now.getTime(),
        loggedAt: now.toLocaleString(),
        stationName,
        eventLabel,
        duration: durationText,
        remaining: remainingText,
        bill
    };

    sessionHistory.unshift(entry);
    if (sessionHistory.length > 200) {
        sessionHistory.pop();
    }

    if (options.countTowardIncome) {
        incomeHistory.unshift(entry);
    }

    renderHistory();
    saveState();
}

function renderHistory() {
    if (!historyBody) return;
    historyBody.innerHTML = sessionHistory
        .map(
            (row) => `
            <tr>
                <td>${row.loggedAt}</td>
                <td>${row.stationName}</td>
                <td>${row.eventLabel}</td>
                <td>${row.duration}</td>
                <td>${row.remaining || "-"}</td>
                <td>${formatBillDisplay(row.bill)}</td>
            </tr>
        `
        )
        .join("");
}

if (clearHistoryBtn) {
    clearHistoryBtn.addEventListener("click", () => {
        sessionHistory = [];
        renderHistory();
        saveState();
    });
}

document.addEventListener("visibilitychange", () => {
    syncStationWakeLock();
});

document.addEventListener("pointerdown", () => {
    if (isWakeLockEnabled() && hasAnyRunningStation() && (!stationWakeLock || stationWakeLock.released)) {
        syncStationWakeLock();
    }
}, { passive: true });

if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch((err) => {
            console.error("Service worker registration failed:", err);
        });
    });
}

addPs3Btn.addEventListener("click", () => createStation("PS3"));
addPs4Btn.addEventListener("click", () => createStation("PS4"));

initApp();

// ### Verification
// 1. Reload `index.html` and confirm the **Wake Lock** checkbox appears next to **Auto-Stop (sec)** and is checked by default[cite: 7, 8].
// 2. Uncheck **Wake Lock**, refresh the page, and confirm it stays unchecked (`wakeLockEnabled` persisted in `ps_rental_billing_state_v5`)[cite: 7, 8].
// 3. Re-check **Wake Lock**, start a station, and verify `pointerdown` / `visibilitychange` still call `syncStationWakeLock()` when a timer is running[cite: 7, 8].