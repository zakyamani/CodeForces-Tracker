(function () {
  const TRACKER_UI_URL = "http://127.0.0.1:5173";
  const ROOT_CAUSE_OPTIONS = [
    { value: "", label: "Not specified" },
    { value: "observation", label: "Observation" },
    { value: "edge_case", label: "Edge Case" },
    { value: "implementation", label: "Implementation" },
    { value: "algorithm_gap", label: "Algorithm Gap" },
    { value: "math_proof", label: "Math Proof" },
    { value: "time_management", label: "Time Management" },
  ];
  const STATUS_LABELS = {
    to_upsolve: "To Upsolve",
    reviewing: "Reviewing",
    mastered: "Mastered",
    archived: "Archived",
  };
  const HINT_TYPE_LABELS = {
    observation: "Observation",
    key_idea: "Key Idea",
    complexity: "Complexity",
    solution_outline: "Solution Outline",
  };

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

  function parseProblemMetadata() {
    const titleEl = document.querySelector(".problem-statement .header .title");
    let name = "";
    if (titleEl) {
      name = (titleEl.textContent || "").replace(/^[A-Za-z0-9]+\.\s*/, "").trim();
    }

    let rating = null;
    const tagEls = Array.from(document.querySelectorAll(".tag-box"));
    for (const el of tagEls) {
      const text = (el.textContent || "").trim();
      const match = text.match(/^\*(\d{3,4})$/);
      if (match) {
        rating = Number(match[1]);
        break;
      }
    }

    return {
      url: window.location.href,
      name: name || null,
      rating,
    };
  }

  function findTagsRoundbox() {
    const tagBox = document.querySelector(".tag-box");
    return tagBox ? tagBox.closest(".roundbox") : null;
  }

  function applyTagSpoilerSetting(hideTags) {
    const box = findTagsRoundbox();
    if (!box) return;
    if (hideTags) {
      box.classList.add("cfu-tags-hidden");
    } else {
      box.classList.remove("cfu-tags-hidden");
    }
  }

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function mountWidget() {
    if (document.getElementById("cf-upsolve-widget")) return;

    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;

    const widget = createEl("div");
    widget.id = "cf-upsolve-widget";
    sidebar.prepend(widget);

    const state = {
      item: null,
      canonicalUrl: window.location.href,
      hints: [],
      hintsLoaded: false,
      revealedIds: new Set(),
      confirmOutlineId: null,
      showHints: false,
      showEditor: false,
      hideTags: false,
      darkMode: false,
      statusMsg: null,
      errorMsg: null,
      busy: false,
    };

    const meta = parseProblemMetadata();

    function render() {
      widget.innerHTML = "";

      // Header
      const header = createEl("div", "cfu-header");
      header.appendChild(createEl("span", "cfu-title", "CF Upsolve"));

      const badge = createEl("span", "cfu-badge");
      if (state.item) {
        badge.textContent = STATUS_LABELS[state.item.status] || state.item.status;
        badge.className =
          state.item.status === "mastered"
            ? "cfu-badge cfu-badge-ok"
            : "cfu-badge cfu-badge-warn";
      } else if (state.errorMsg && !state.busy) {
        badge.textContent = "Offline";
      } else {
        badge.textContent = "Not saved";
      }
      header.appendChild(badge);
      widget.appendChild(header);

      if (!state.item) {
        const addBtn = createEl(
          "button",
          "cfu-btn cfu-btn-primary",
          state.busy ? "Saving..." : "+ Add to Upsolve"
        );
        addBtn.type = "button";
        addBtn.disabled = state.busy;
        addBtn.addEventListener("click", async () => {
          state.busy = true;
          state.errorMsg = null;
          state.statusMsg = null;
          render();

          const res = await sendMessage({
            type: "ADD_ITEM",
            payload: {
              url: state.canonicalUrl || meta.url,
              name: meta.name,
              rating: meta.rating,
              root_cause: null,
              pitfall_note: "",
            },
          });

          state.busy = false;
          if (res.ok && res.item) {
            state.item = res.item;
            state.statusMsg = "Added to upsolve queue.";
          } else {
            state.errorMsg = res.error || "Failed to add problem.";
          }
          render();
        });
        widget.appendChild(addBtn);
      } else {
        const metaLine = createEl(
          "div",
          "cfu-meta",
          `Rep ${state.item.sr_repetitions} · EF ${Number(
            state.item.sr_ease_factor || 2.5
          ).toFixed(2)} · Lapses ${state.item.sr_lapses}`
        );
        widget.appendChild(metaLine);

        const row = createEl("div", "cfu-btn-row");

        const hintBtn = createEl(
          "button",
          "cfu-btn cfu-btn-sm",
          state.showHints ? "Hide Hints" : "Hints"
        );
        hintBtn.type = "button";
        hintBtn.addEventListener("click", async () => {
          state.showHints = !state.showHints;
          if (state.showHints && !state.hintsLoaded) {
            const res = await sendMessage({
              type: "GET_HINTS",
              itemId: state.item.id,
            });
            if (res.ok && Array.isArray(res.hints)) {
              state.hints = res.hints;
              state.hintsLoaded = true;
            } else {
              state.errorMsg = res.error || "Failed to load hints.";
            }
          }
          render();
        });
        row.appendChild(hintBtn);

        const editBtn = createEl(
          "button",
          "cfu-btn cfu-btn-sm",
          state.showEditor ? "Close Note" : "Post-Mortem"
        );
        editBtn.type = "button";
        editBtn.addEventListener("click", () => {
          state.showEditor = !state.showEditor;
          render();
        });
        row.appendChild(editBtn);
        widget.appendChild(row);

        // Anti-spoiler Hints Panel
        if (state.showHints) {
          if (state.hints.length === 0) {
            widget.appendChild(
              createEl("div", "cfu-status", "No hints saved yet.")
            );
          } else {
            state.hints.forEach((hint, idx) => {
              const card = createEl("div", "cfu-hint-item");
              const head = createEl("div", "cfu-hint-head");
              const isOutline = hint.hint_type === "solution_outline";
              const isRevealed = state.revealedIds.has(hint.id);

              head.appendChild(
                createEl(
                  "span",
                  "",
                  `#${idx + 1} ${HINT_TYPE_LABELS[hint.hint_type] || hint.hint_type}`
                )
              );

              if (!isRevealed) {
                const isConfirming = state.confirmOutlineId === hint.id;
                const revBtn = createEl(
                  "button",
                  "cfu-btn cfu-btn-sm",
                  isOutline
                    ? isConfirming
                      ? "Confirm Reveal"
                      : "Reveal Outline"
                    : "Reveal"
                );
                revBtn.type = "button";
                revBtn.style.width = "auto";
                revBtn.addEventListener("click", () => {
                  if (isOutline && state.confirmOutlineId !== hint.id) {
                    state.confirmOutlineId = hint.id;
                    render();
                    return;
                  }
                  state.confirmOutlineId = null;
                  state.revealedIds.add(hint.id);
                  render();
                });
                head.appendChild(revBtn);
              }
              card.appendChild(head);

              if (isRevealed) {
                card.appendChild(createEl("div", "cfu-hint-content", hint.content));
              }
              widget.appendChild(card);
            });
          }
        }

        // Quick Post-Mortem Editor
        if (state.showEditor) {
          const rcField = createEl("div", "cfu-field");
          const rcLabel = createEl("label", "", "Root Cause");
          rcLabel.setAttribute("for", "cfu-root-cause");
          const rcSelect = createEl("select");
          rcSelect.id = "cfu-root-cause";
          for (const opt of ROOT_CAUSE_OPTIONS) {
            const optEl = createEl("option", "", opt.label);
            optEl.value = opt.value;
            if ((state.item.root_cause || "") === opt.value) {
              optEl.selected = true;
            }
            rcSelect.appendChild(optEl);
          }
          rcField.appendChild(rcLabel);
          rcField.appendChild(rcSelect);
          widget.appendChild(rcField);

          const noteField = createEl("div", "cfu-field");
          const noteLabel = createEl("label", "", "Pitfall Note");
          noteLabel.setAttribute("for", "cfu-pitfall-note");
          const noteArea = createEl("textarea");
          noteArea.id = "cfu-pitfall-note";
          noteArea.placeholder = "Key trap or edge case...";
          noteArea.value = state.item.pitfall_note || "";
          noteField.appendChild(noteLabel);
          noteField.appendChild(noteArea);
          widget.appendChild(noteField);

          const saveBtn = createEl(
            "button",
            "cfu-btn cfu-btn-primary cfu-btn-sm",
            state.busy ? "Saving..." : "Save Note"
          );
          saveBtn.type = "button";
          saveBtn.style.marginTop = "8px";
          saveBtn.disabled = state.busy;
          saveBtn.addEventListener("click", async () => {
            state.busy = true;
            state.errorMsg = null;
            state.statusMsg = null;
            render();

            const res = await sendMessage({
              type: "UPDATE_ITEM",
              itemId: state.item.id,
              payload: {
                root_cause: rcSelect.value || null,
                pitfall_note: noteArea.value.trim(),
              },
            });

            state.busy = false;
            if (res.ok && res.item) {
              state.item = res.item;
              state.showEditor = false;
              state.statusMsg = "Post-mortem saved.";
            } else {
              state.errorMsg = res.error || "Failed to save note.";
            }
            render();
          });
          widget.appendChild(saveBtn);
        }
      }

      // Anti-spoiler CF tags + Dark mode toggles
      const tagRow = createEl("div", "cfu-btn-row");
      const tagToggle = createEl(
        "button",
        "cfu-btn cfu-btn-sm",
        state.hideTags ? "Show Tags" : "Hide Tags"
      );
      tagToggle.type = "button";
      tagToggle.addEventListener("click", () => {
        state.hideTags = !state.hideTags;
        chrome.storage.local.set({ hideCfTags: state.hideTags });
        applyTagSpoilerSetting(state.hideTags);
        render();
      });
      tagRow.appendChild(tagToggle);

      const themeToggle = createEl(
        "button",
        "cfu-btn cfu-btn-sm",
        state.darkMode ? "Light CF" : "Dark CF"
      );
      themeToggle.type = "button";
      themeToggle.addEventListener("click", () => {
        state.darkMode = !state.darkMode;
        chrome.storage.local.set({ cfDarkMode: state.darkMode });
        render();
      });
      tagRow.appendChild(themeToggle);
      widget.appendChild(tagRow);

      if (state.statusMsg) {
        widget.appendChild(createEl("div", "cfu-status", state.statusMsg));
      }
      if (state.errorMsg) {
        widget.appendChild(createEl("div", "cfu-error", state.errorMsg));
      }

      const openLink = createEl("a", "cfu-link", "Open CF Upsolve Tracker");
      openLink.href = state.item ? `${TRACKER_UI_URL}/problems` : `${TRACKER_UI_URL}/`;
      openLink.target = "_blank";
      openLink.rel = "noopener noreferrer";
      widget.appendChild(openLink);
    }

    // Load preferences and listen for live updates from popup
    chrome.storage.local.get({ hideCfTags: false, cfDarkMode: false }, (stored) => {
      state.hideTags = Boolean(stored.hideCfTags);
      state.darkMode = Boolean(stored.cfDarkMode);
      applyTagSpoilerSetting(state.hideTags);
      render();
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      let changed = false;
      if (changes.hideCfTags) {
        state.hideTags = Boolean(changes.hideCfTags.newValue);
        applyTagSpoilerSetting(state.hideTags);
        changed = true;
      }
      if (changes.cfDarkMode) {
        state.darkMode = Boolean(changes.cfDarkMode.newValue);
        changed = true;
      }
      if (changed) render();
    });

    sendMessage({ type: "GET_PROBLEM_STATUS", url: meta.url }).then((res) => {
      if (res.ok) {
        state.item = res.item;
        state.canonicalUrl = res.canonicalUrl || meta.url;
      } else {
        state.errorMsg = res.error;
      }
      render();
    });

    render();
  }

  mountWidget();
})();
