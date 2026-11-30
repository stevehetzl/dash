// Which tab is on screen ("home", "food-logs", …). setTab in app.js is the only
// writer; the modules that need it import `currentTab`, which ES modules keep
// live, so they always read the current value.
export let currentTab = "home";

export function setCurrentTab(tab) {
  currentTab = tab;
}
