const API_BASE = "http://127.0.0.1:8000";
const BADGE_ALARM = "refresh-queue-badge";

async function apiFetch(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const data = await response.json();
      if (typeof data?.detail === "string") {
        detail = data.detail;
      }
    } catch {
      // Ignore non-JSON error responses.
    }
    const err = new Error(detail);
    err.status = response.status;
    throw err;
  }

  if (response.status === 204) {
    return null;
  }
  return response.json();
}

function normalizeCfProblemUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const path = parsed.pathname.replace(/\/+$/, "");

    const contestMatch = path.match(/^\/(contest|gym)\/(\d+)\/problem\/([A-Za-z0-9]+)$/i);
    if (contestMatch) {
      const kind = contestMatch[1].toLowerCase();
      const cid = contestMatch[2];
      const idx = contestMatch[3].toUpperCase();
      return {
        canonical: `${kind === "gym" ? "cfgym" : "cf"}:${cid}:${idx}`,
        url: `https://codeforces.com/${kind}/${cid}/problem/${idx}`,
      };
    }

    const psMatch = path.match(/^\/problemset\/problem\/(\d+)\/([A-Za-z0-9]+)$/i);
    if (psMatch) {
      const cid = psMatch[1];
      const idx = psMatch[2].toUpperCase();
      return {
        canonical: `cf:${cid}:${idx}`,
        url: `https://codeforces.com/problemset/problem/${cid}/${idx}`,
      };
    }
  } catch {
    // Fallback below
  }
  return { canonical: null, url: rawUrl };
}

async function updateQueueBadge() {
  try {
    const queue = await apiFetch("/queue");
    const count = Number(queue?.remaining_quota ?? 0);
    if (count > 0) {
      await chrome.action.setBadgeText({ text: String(count) });
      await chrome.action.setBadgeBackgroundColor({ color: "#22c55e" });
    } else {
      await chrome.action.setBadgeText({ text: "" });
    }
  } catch {
    await chrome.action.setBadgeText({ text: "" });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(BADGE_ALARM, { periodInMinutes: 5 });
  void updateQueueBadge();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(BADGE_ALARM, { periodInMinutes: 5 });
  void updateQueueBadge();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === BADGE_ALARM) {
    void updateQueueBadge();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      switch (message?.type) {
        case "GET_PROBLEM_STATUS": {
          const target = normalizeCfProblemUrl(message.url);
          if (!target.canonical) {
            sendResponse({ ok: true, item: null, canonicalUrl: target.url });
            return;
          }
          const items = await apiFetch("/items");
          const matched = items.find((item) => {
            const itemNorm = normalizeCfProblemUrl(item.url);
            return itemNorm.canonical === target.canonical;
          });
          sendResponse({
            ok: true,
            item: matched || null,
            canonicalUrl: target.url,
          });
          return;
        }

        case "ADD_ITEM": {
          const created = await apiFetch("/items", {
            method: "POST",
            body: JSON.stringify(message.payload),
          });
          void updateQueueBadge();
          sendResponse({ ok: true, item: created });
          return;
        }

        case "UPDATE_ITEM": {
          const updated = await apiFetch(`/items/${message.itemId}`, {
            method: "PATCH",
            body: JSON.stringify(message.payload),
          });
          void updateQueueBadge();
          sendResponse({ ok: true, item: updated });
          return;
        }

        case "GET_HINTS": {
          const hints = await apiFetch(`/items/${message.itemId}/hints`);
          sendResponse({ ok: true, hints });
          return;
        }

        case "ADD_HINT": {
          const hint = await apiFetch(`/items/${message.itemId}/hints`, {
            method: "POST",
            body: JSON.stringify(message.payload),
          });
          sendResponse({ ok: true, hint });
          return;
        }

        case "GET_POPUP_DATA": {
          const [queue, syncState, upcoming] = await Promise.all([
            apiFetch("/queue"),
            apiFetch("/sync/state"),
            apiFetch("/contests/upcoming?limit=3").catch(() => ({ contests: [] })),
          ]);
          const count = Number(queue?.remaining_quota ?? 0);
          await chrome.action.setBadgeText({ text: count > 0 ? String(count) : "" });
          if (count > 0) {
            await chrome.action.setBadgeBackgroundColor({ color: "#22c55e" });
          }
          sendResponse({
            ok: true,
            queue,
            syncState,
            contests: upcoming?.contests || [],
          });
          return;
        }

        case "TRIGGER_SYNC": {
          const result = await apiFetch("/sync", {
            method: "POST",
            body: JSON.stringify({ handle: message.handle }),
          });
          void updateQueueBadge();
          sendResponse({ ok: true, result });
          return;
        }

        default:
          sendResponse({ ok: false, error: "Unknown message type." });
      }
    } catch (error) {
      sendResponse({
        ok: false,
        error: error?.message || "Cannot reach local backend on http://127.0.0.1:8000.",
      });
    }
  })();

  return true;
});
