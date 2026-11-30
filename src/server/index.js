// The HTTP server: dashapp, its API, and the voice endpoints.
//
// Each area module returns its routes (and, if it watches files or polls, a
// start()). The table is every area's routes in turn, then the dashapp's page
// fallback last; createRequestHandler checks authorization before resolving.
import { createServer } from "node:http";
import { createRouter, createRequestHandler } from "./router.js";
import { createAuthCheck } from "./http.js";
import { createDashappArea } from "./routes/dashapp.js";
import { createConversationArea } from "./routes/conversation.js";
import { createVoiceArea } from "./routes/voice.js";
import { createJobsArea } from "./routes/jobs.js";
import { createRemindersArea } from "./routes/reminders.js";
import { createLibraryArea } from "./routes/library.js";
import { createNutritionArea } from "./routes/nutrition.js";
import { createPlannerArea } from "./routes/planner.js";
import { createEmailArea } from "./routes/email.js";
import { createFinancesArea } from "./routes/finances.js";

/**
 * deps:
 *   rootDir           — the repo root (web/, avatars/, where pm2:restart runs)
 *   onedrivePath      — ONEDRIVE_PATH; dashbook/ lives under it
 *   services          — from createServices(); the email page uses the Gmail managers
 *   agent, userId     — the agent and the one allowed user it answers
 *   deliver(text)     — send one of Dash's messages out (history + Telegram)
 *   conversations     — createConversations(): transcripts, recentTurns, record*
 *   anthropicAdminKey — for the API usage report; optional
 *   reminders         — optional { listReminders, completeReminder } overrides
 *
 * Building the areas does no I/O: nothing is read, watched or started until
 * start() is called, so the table can be built in tests with fakes.
 */
export function createAreas(deps) {
  return [
    createDashappArea(deps),
    createJobsArea(deps),
    createLibraryArea(deps),
    createNutritionArea(deps),
    createRemindersArea(deps.reminders),
    createConversationArea(deps),
    createPlannerArea(deps),
    createEmailArea(deps),
    createFinancesArea(deps),
    createVoiceArea(deps),
  ];
}

export function buildRoutes(areas) {
  return [
    ...areas.flatMap((area) => area.routes),
    ...areas.map((area) => area.fallback).filter(Boolean),
  ];
}

export function createDashServer({ httpToken, ...deps }) {
  const areas = createAreas(deps);
  const router = createRouter(buildRoutes(areas));
  const server = createServer(createRequestHandler({
    isAuthorized: createAuthCheck({ token: httpToken }),
    router,
  }));
  return {
    server,
    router,
    // Start the watchers and timers, then listen.
    start(port, host, onListening) {
      for (const area of areas) area.start?.();
      server.listen(port, host, onListening);
    },
  };
}
