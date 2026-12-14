const STORAGE_KEY = "ps_rental_billing_state_v5";
const IDLE_MINUTES_KEY = "ps_rental_income_idle_minutes_v1";
const WARNING_SECONDS = 15;

const idleMinutesInput = document.getElementById("idleMinutesInput");
const lockLogBtn = document.getElementById("lockLogBtn");

const todayIncomeEl = document.getElementById("todayIncome");
const totalIncomeEl = document.getElementById("totalIncome");
const totalSessionsEl = document.getElementById("totalSessions");
const dailyIncomeBody = document.getElementById("dailyIncomeBody");
const exportCsvBtn = document.getElementById("exportCsvBtn");
const backupJsonBtn = document.getElementById("backupJsonBtn");
const restoreJsonBtn = document.getElementById("restoreJsonBtn");
const restoreJsonInput = document.getElementById("restoreJsonInput");
const resetIncomeBtn = document.getElementById("resetIncomeBtn");

let idleTimeoutId = null;
let warningTimeoutId = null;
let countdownIntervalId = null;
let lockDeadline = null;
let toastEl = null;

function ensureToastElement() {
    if (toastEl) return toastEl;
    toastEl = document.createElement("div");
    toastEl.id = "idleLockToast";
    Object.assign(toastEl.style, {
        position: "fixed",
        right: "20px",
        bottom: "20px",
        zIndex: "9999",
        background: "#151b2b",
        color: "#f8fafc",
        border: "1px solid #38bdf8",
        borderLeft: "4px solid #f59e0b",
        borderRadius: "8px",
        padding: "12px 16px",
        fontSize: "0.9rem",
        fontWeight: "600",
        boxShadow: "0 10px 25px rgba(0, 0, 0, 0.5)",
        display: "none",
        maxWidth: "320px"
    });
    document.body.appendChild(toastEl);
    return toastEl;
}

function showIdleToast(message) {
    const el = ensureToastElement();
    el.textContent = message;
    el.style.display = "block";
}

function hideIdleToast() {
    if (toastEl) {
        toastEl.style.display = "none";
    }
}

function clearIdleTimers() {
    clearTimeout(idleTimeoutId);
    clearTimeout(warningTimeoutId);
    clearInterval(countdownIntervalId);
    idleTimeoutId = null;
    warningTimeoutId = null;
    countdownIntervalId = null;
    lockDeadline = null;
    hideIdleToast();
}

function lockIncomeLog() {
    clearIdleTimers();
    sessionStorage.removeItem("ps_rental_income_unlocked_v1");
    window.location.replace("login.html");
}

function startCountdownToast() {
    clearInterval(countdownIntervalId);
    const updateToast = () => {
        if (!lockDeadline) return;
        const secLeft = Math.max(0, Math.ceil((lockDeadline - Date.now()) / 1000));
        if (secLeft <= 0) {
            lockIncomeLog();
            return;
        }
        showIdleToast(`Idle timeout: locking log in ${secLeft}s... Move or click to stay.`);
    };
    updateToast();
    countdownIntervalId = setInterval(updateToast, 1000);
}

function resetIdleTimer() {
    clearIdleTimers();
    const rawMinutes = idleMinutesInput ? idleMinutesInput.value : localStorage.getItem(IDLE_MINUTES_KEY);
    const minutes = Math.max(0, parseFloat(rawMinutes) || 0);
    if (minutes <= 0) return;

    const totalMs = Math.round(minutes * 60 * 1000);
    const warnMs = Math.min(WARNING_SECONDS * 1000, totalMs);
    lockDeadline = Date.now() + totalMs;

    if (totalMs > warnMs) {
        warningTimeoutId = setTimeout(startCountdownToast, totalMs - warnMs);
    } else {
        startCountdownToast();
    }

    idleTimeoutId = setTimeout(lockIncomeLog, totalMs);
}

function parseBillNumber(billValue) {
    if (typeof billValue === "number") return Number.isFinite(billValue) ? billValue : 0;
    const digitsOnly = String(billValue || "0").replace(/[^0-9-]/g, "");
    const parsed = parseInt(digitsOnly, 10);
    return Number.isFinite(parsed) ? parsed : 0;
}

function formatRupiah(amount) {
    const num = Number.isFinite(amount) ? Math.round(amount) : 0;
    return `Rp ${num.toLocaleString("id-ID")}`;
}

function formatLocalDateKey(dateObj) {
    const year = dateObj.getFullYear();
    const month = String(dateObj.getMonth() + 1).padStart(2, "0");
    const day = String(dateObj.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function getDateKeyFromRecord(row) {
    if (row && typeof row.timestamp === "number" && Number.isFinite(row.timestamp)) {
        return formatLocalDateKey(new Date(row.timestamp));
    }
    const parsedDate = new Date(row && row.loggedAt);
    if (!Number.isNaN(parsedDate.getTime())) {
        return formatLocalDateKey(parsedDate);
    }
    return String((row && row.loggedAt) || "Unknown Date").split(",")[0].trim();
}

function getTodayKey() {
    return formatLocalDateKey(new Date());
}

function isFinalSessionEvent(eventLabel) {
    const label = String(eventLabel || "").toLowerCase();
    return label.includes("finished") || label.includes("auto-reset");
}

function getStoredIncomeRecords() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed.incomeHistory)) {
                return parsed.incomeHistory;
            }
            if (Array.isArray(parsed.sessionHistory)) {
                return parsed.sessionHistory;
            }
        }
    } catch (err) {
        console.warn("Failed to read income history:", err);
    }
    return [];
}

function saveIncomeRecords(nextIncomeHistory) {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        parsed.incomeHistory = nextIncomeHistory;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
    } catch (err) {
        console.warn("Failed to save income history:", err);
    }
}

function buildDailySummary(records) {
    const grouped = new Map();

    records.forEach((row) => {
        if (!isFinalSessionEvent(row.eventLabel)) {
            return;
        }

        const amount = parseBillNumber(row.bill);
        const dateKey = getDateKeyFromRecord(row);
        const isPs4 = /ps4/i.test(row.stationName || "");

        if (!grouped.has(dateKey)) {
            grouped.set(dateKey, {
                dateKey,
                sessions: 0,
                ps3Total: 0,
                ps4Total: 0,
                total: 0
            });
        }

        const entry = grouped.get(dateKey);
        entry.sessions += 1;
        if (isPs4) {
            entry.ps4Total += amount;
        } else {
            entry.ps3Total += amount;
        }
        entry.total += amount;
    });

    return Array.from(grouped.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
}

function renderIncomeLog() {
    const records = getStoredIncomeRecords();
    const dailyRows = buildDailySummary(records);
    const todayKey = getTodayKey();

    let grandTotal = 0;
    let todayTotal = 0;
    let completedSessionsCount = 0;

    dailyRows.forEach((day) => {
        grandTotal += day.total;
        completedSessionsCount += day.sessions;
        if (day.dateKey === todayKey) {
            todayTotal += day.total;
        }
    });

    todayIncomeEl.textContent = formatRupiah(todayTotal);
    totalIncomeEl.textContent = formatRupiah(grandTotal);
    totalSessionsEl.textContent = completedSessionsCount.toLocaleString("id-ID");

    if (dailyRows.length === 0) {
        dailyIncomeBody.innerHTML = `
            <tr>
                <td colspan="5">No income records yet.</td>
            </tr>
        `;
        return;
    }

    dailyIncomeBody.innerHTML = dailyRows
        .map(
            (day) => `
            <tr>
                <td>${day.dateKey}</td>
                <td>${day.sessions}</td>
                <td>${formatRupiah(day.ps3Total)}</td>
                <td>${formatRupiah(day.ps4Total)}</td>
                <td class="bill-display">${formatRupiah(day.total)}</td>
            </tr>
        `
        )
        .join("");
}

function exportCsv(dailyRows) {
    const grandSessions = dailyRows.reduce((sum, r) => sum + r.sessions, 0);
    const grandPs3 = dailyRows.reduce((sum, r) => sum + r.ps3Total, 0);
    const grandPs4 = dailyRows.reduce((sum, r) => sum + r.ps4Total, 0);
    const grandTotal = dailyRows.reduce((sum, r) => sum + r.total, 0);

    const lines = [
        "sep=,",
        `"PlayStation Rental - Daily Income Log"`,
        `"Exported At","${new Date().toLocaleString()}"`,
        "",
        ["Date", "Sessions", "PS3 Income (Rp)", "PS4 Income (Rp)", "Daily Total (Rp)"].join(","),
        ...dailyRows.map((r) =>
            [r.dateKey, r.sessions, r.ps3Total, r.ps4Total, r.total].join(",")
        ),
        ["TOTAL", grandSessions, grandPs3, grandPs4, grandTotal].join(",")
    ];

    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
        type: "text/csv;charset=utf-8;"
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ps-rental-pemasukan-${getTodayKey()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
}

function backupStateJson() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const stateObj = raw
            ? JSON.parse(raw)
            : { incomeHistory: [], sessionHistory: [], stations: [] };
        const blob = new Blob([JSON.stringify(stateObj, null, 2)], {
            type: "application/json;charset=utf-8;"
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `ps-rental-backup-${getTodayKey()}.json`;
        link.click();
        URL.revokeObjectURL(url);
    } catch (err) {
        alert("Failed to create backup file.");
        console.error("Backup error:", err);
    }
}

function restoreStateJson(file) {
    if (!file) return;
    const reader = new FileReader();

    reader.onload = (event) => {
        try {
            const parsed = JSON.parse(event.target.result);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                throw new Error("Invalid backup file.");
            }
            if (
                !Array.isArray(parsed.incomeHistory) &&
                !Array.isArray(parsed.sessionHistory) &&
                !Array.isArray(parsed.stations)
            ) {
                throw new Error("Missing rental billing data in JSON.");
            }

            if (!confirm("Restore this JSON backup and overwrite current data on this address?")) {
                return;
            }

            localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
            renderIncomeLog();
            alert("Backup restored.");
        } catch (err) {
            alert(`Restore failed: ${err.message}`);
            console.error("Restore error:", err);
        } finally {
            restoreJsonInput.value = "";
        }
    };

    reader.readAsText(file);
}

if (exportCsvBtn) {
    exportCsvBtn.addEventListener("click", () => {
        const records = getStoredIncomeRecords();
        exportCsv(buildDailySummary(records));
    });
}

if (backupJsonBtn) {
    backupJsonBtn.addEventListener("click", backupStateJson);
}

if (restoreJsonBtn && restoreJsonInput) {
    restoreJsonBtn.addEventListener("click", () => {
        restoreJsonInput.click();
    });
    restoreJsonInput.addEventListener("change", (e) => {
        restoreStateJson(e.target.files[0]);
    });
}

if (resetIncomeBtn) {
    resetIncomeBtn.addEventListener("click", () => {
        const confirmed = confirm(
            "Reset all saved Daily Income Log records? This will not clear your live Session History table."
        );
        if (!confirmed) return;

        saveIncomeRecords([]);
        renderIncomeLog();
    });
}

if (lockLogBtn) {
    lockLogBtn.addEventListener("click", lockIncomeLog);
}

const savedMinutes = localStorage.getItem(IDLE_MINUTES_KEY);
if (idleMinutesInput && savedMinutes !== null && !Number.isNaN(parseFloat(savedMinutes))) {
    idleMinutesInput.value = savedMinutes;
}

if (idleMinutesInput) {
    idleMinutesInput.addEventListener("input", () => {
        const cleaned = Math.max(0, parseFloat(idleMinutesInput.value) || 0);
        localStorage.setItem(IDLE_MINUTES_KEY, String(cleaned));
        resetIdleTimer();
    });
}

["mousemove", "mousedown", "keydown", "touchstart", "scroll", "click"].forEach((evt) => {
    window.addEventListener(evt, resetIdleTimer, { passive: true });
});

document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
        resetIdleTimer();
    }
});

renderIncomeLog();
resetIdleTimer();