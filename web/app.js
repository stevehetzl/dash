// Dash dashapp — the entry module (web/index.html loads it as type="module").
//
// Every area lives in web/js/; this imports them and starts the app: the Jobs
// list and its stream, the first route, and the live streams for the Library,
// Reminders and Telegram messages. Modules imported for their listeners alone
// (dragging food rows, the mobile swipe, the composers) set themselves up as
// they load.
import { startJobs } from "./js/jobs.js";
import { initRoute } from "./js/nav.js";
import { messagesFeed } from "./js/chat.js";
import { connectLibraryStream } from "./js/library.js";
import { connectRemindersStream } from "./js/reminders.js";
import "./js/food-drag.js";
import "./js/tab-swipe.js";
import "./js/composer.js";

// Disable browser scroll restoration so deep-linking to #messages doesn't
// fight our scroll-to-bottom logic on reload.
if ("scrollRestoration" in history) history.scrollRestoration = "manual";

if (window.marked) marked.setOptions({ breaks: true });

startJobs();
initRoute();
connectLibraryStream();
connectRemindersStream();
messagesFeed.connectStream();
