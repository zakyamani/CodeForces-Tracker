const TRACKER_UI_URL = "http://127.0.0.1:5173";

function getRankColor(rating) {
  if (rating < 1200) return "#a1a1aa";
  if (rating < 1400) return "#3cd070";
  if (rating < 1600) return "#03c9ba";
  if (rating < 1900) return "#5b8cff";
  if (rating < 2100) return "#d07aff";
  if (rating < 2300) return "#ff9c2a";
  if (rating < 2400) return "#ff8c00";
  return "#ff4d4d";
}

function formatCountdown(iso, phase) {
  if (phase === "CODING") return "Live now";
  const diffSec = Math.floor((new Date(iso).getTime() - Date.now()) / 1000);
  if (diffSec <= 0) return "Starting soon";
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return `In ${days}d ${hours}h`;
  if (hours > 0) return `In ${hours}h ${mins}m`;
  return `In ${Math.max(1, mins)}m`;
}

function sendMessage(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { ok: false, error: "No response from extension." });
    });
  });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function initPopup() {
  const dot = document.getElementById("status-dot");
  const ratingEl = document.getElementById("user-rating");
  const content = document.getElementById("content");

  const res = await sendMessage({ type: "GET_POPUP_DATA" });
  content.innerHTML = "";

  if (!res.ok) {
    dot.className = "dot offline";
    const box = el("div", "section");
    box.appendChild(el("div", "section-label", "Backend Offline"));
    box.appendChild(
      el("div", "error", res.error || "Start the backend on http://127.0.0.1:8000.")
    );
    const openBtn = el("a", "btn", "Open Tracker");
    openBtn.href = TRACKER_UI_URL;
    openBtn.target = "_blank";
    openBtn.rel = "noopener noreferrer";
    box.appendChild(openBtn);
    content.appendChild(box);
    return;
  }

  dot.className = "dot online";
  const { queue, syncState, contests } = res;

  if (syncState && typeof syncState.current_rating === "number") {
    ratingEl.textContent = String(syncState.current_rating);
    ratingEl.style.color = getRankColor(syncState.current_rating);
  }

  // Daily Queue section
  const queueBox = el("div", "section");
  queueBox.appendChild(el("div", "section-label", "Daily Queue"));
  const kpiRow = el("div", "kpi-row");
  kpiRow.appendChild(
    el("span", "kpi-value", `${queue.remaining_quota}/${queue.daily_review_cap}`)
  );
  kpiRow.appendChild(el("span", "muted", `${queue.reviewed_today} done today`));
  queueBox.appendChild(kpiRow);

  const queueRow = el("div", "row");
  const openQueue = el("a", "btn btn-primary", "Open Queue");
  openQueue.href = `${TRACKER_UI_URL}/queue`;
  openQueue.target = "_blank";
  openQueue.rel = "noopener noreferrer";
  queueRow.appendChild(openQueue);

  if (syncState?.handle) {
    const syncBtn = el("button", "btn", "Sync");
    syncBtn.type = "button";
    syncBtn.style.width = "72px";
    syncBtn.style.flexShrink = "0";
    const syncMsg = el("div", "status");
    syncBtn.addEventListener("click", async () => {
      syncBtn.disabled = true;
      syncBtn.textContent = "...";
      syncMsg.textContent = "";
      const sRes = await sendMessage({
        type: "TRIGGER_SYNC",
        handle: syncState.handle,
      });
      syncBtn.disabled = false;
      syncBtn.textContent = "Sync";
      if (sRes.ok) {
        syncMsg.textContent = `Synced ${sRes.result.new_upsolve_items} new problems.`;
        syncMsg.className = "status";
      } else {
        syncMsg.textContent = sRes.error || "Sync failed.";
        syncMsg.className = "error";
      }
    });
    queueRow.appendChild(syncBtn);
    queueBox.appendChild(queueRow);
    queueBox.appendChild(syncMsg);
  } else {
    queueBox.appendChild(queueRow);
  }
  content.appendChild(queueBox);

  // Next Upcoming Contest
  if (Array.isArray(contests) && contests.length > 0) {
    const next = contests[0];
    const contestBox = el("div", "section");
    contestBox.appendChild(el("div", "section-label", "Next Contest"));
    const cLink = el("a", "contest-name", next.name);
    cLink.href = next.url;
    cLink.target = "_blank";
    cLink.rel = "noopener noreferrer";
    contestBox.appendChild(cLink);
    contestBox.appendChild(
      el(
        "div",
        "muted",
        formatCountdown(next.start_time_iso, next.phase)
      )
    );
    const calBtn = el("a", "btn", "Add to Google Calendar");
    calBtn.href = next.google_calendar_url;
    calBtn.target = "_blank";
    calBtn.rel = "noopener noreferrer";
    contestBox.appendChild(calBtn);
    content.appendChild(contestBox);
  }

  // Preferences (Dark mode + Anti-spoiler tags)
  const prefBox = el("div", "section");
  prefBox.style.display = "flex";
  prefBox.style.flexDirection = "column";
  prefBox.style.gap = "8px";

  const darkLabel = el("label", "toggle-row");
  darkLabel.appendChild(el("span", "", "Codeforces dark mode"));
  const darkCheckbox = el("input");
  darkCheckbox.type = "checkbox";
  chrome.storage.local.get({ cfDarkMode: false }, (stored) => {
    darkCheckbox.checked = Boolean(stored.cfDarkMode);
  });
  darkCheckbox.addEventListener("change", () => {
    chrome.storage.local.set({ cfDarkMode: darkCheckbox.checked });
  });
  darkLabel.appendChild(darkCheckbox);
  prefBox.appendChild(darkLabel);

  const label = el("label", "toggle-row");
  label.appendChild(el("span", "", "Hide CF problem tags"));
  const checkbox = el("input");
  checkbox.type = "checkbox";
  chrome.storage.local.get({ hideCfTags: false }, (stored) => {
    checkbox.checked = Boolean(stored.hideCfTags);
  });
  checkbox.addEventListener("change", () => {
    chrome.storage.local.set({ hideCfTags: checkbox.checked });
  });
  label.appendChild(checkbox);
  prefBox.appendChild(label);
  content.appendChild(prefBox);
}

void initPopup();
