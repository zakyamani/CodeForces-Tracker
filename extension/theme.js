(function () {
  const ROOT_CLASS = "cfu-dark-mode";

  function applyTheme(enabled) {
    if (enabled) {
      document.documentElement.classList.add(ROOT_CLASS);
    } else {
      document.documentElement.classList.remove(ROOT_CLASS);
    }
  }

  chrome.storage.local.get({ cfDarkMode: false }, (stored) => {
    applyTheme(Boolean(stored.cfDarkMode));
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes.cfDarkMode) {
      applyTheme(Boolean(changes.cfDarkMode.newValue));
    }
  });
})();
