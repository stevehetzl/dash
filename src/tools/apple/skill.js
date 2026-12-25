import {
  listNoteFolders, listNotes, readNote, createNote, searchNotes,
  listReminderLists, listReminders,
} from "./apple-notes-reminders.js";
import { listCalendars, listEvents, getEvent } from "./apple-calendar.js";
import { withLocalTimes } from "../../utils/format-event-times.js";

const tools = [
  {
    name: "apple_list_note_folders",
    description: "List all folders in Apple Notes with note counts.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "apple_list_notes",
    description: "List notes, optionally filtered by folder name.",
    input_schema: {
      type: "object",
      properties: {
        folder: {
          type: "string",
          description: "Folder name to list notes from. Omit to list all notes.",
        },
      },
    },
  },
  {
    name: "apple_read_note",
    description: "Read the full text content of a specific note by its ID.",
    input_schema: {
      type: "object",
      properties: {
        note_id: {
          type: "string",
          description: "The note ID (from apple_list_notes or apple_search_notes).",
        },
      },
      required: ["note_id"],
    },
  },
  {
    name: "apple_search_notes",
    description: "Search notes by keyword across titles and content.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search term to match against note titles and content.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "apple_create_note",
    description: "Create a new note in Apple Notes.",
    input_schema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "Title of the note.",
        },
        body: {
          type: "string",
          description: "Text content of the note.",
        },
        folder: {
          type: "string",
          description: "Folder name to create the note in. Omit for the default folder.",
        },
      },
      required: ["title"],
    },
  },
  {
    name: "apple_list_reminder_lists",
    description: "List all Reminder lists.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "apple_list_reminders",
    description: "List reminders (read-only), from every list or one of them.",
    input_schema: {
      type: "object",
      properties: {
        list_name: {
          type: "string",
          description: "Reminder list name. Omit for every list.",
        },
        show_completed: {
          type: "boolean",
          description: "Include completed reminders. Default false.",
        },
      },
    },
  },
  // ── Calendar ──────────────────────────────────────────
  {
    name: "apple_list_calendars",
    description: "List all calendars in Apple Calendar.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "apple_list_events",
    description: "List events from Apple Calendar within a date range.",
    input_schema: {
      type: "object",
      properties: {
        calendar_name: {
          type: "string",
          description: "Calendar name to filter by. Omit to search all calendars.",
        },
        start_date: {
          type: "string",
          description: "Start of date range (ISO 8601). Defaults to now.",
        },
        end_date: {
          type: "string",
          description: "End of date range (ISO 8601). Defaults to 7 days from now.",
        },
      },
    },
  },
  {
    name: "apple_get_event",
    description: "Get full details of a specific calendar event by ID.",
    input_schema: {
      type: "object",
      properties: {
        event_uid: {
          type: "string",
          description: "The event UID.",
        },
        calendar_name: {
          type: "string",
          description: "Calendar name to search in. Omit to search all calendars.",
        },
      },
      required: ["event_uid"],
    },
  },
];

const systemPrompt = `

## Apple Notes, Reminders & Calendar
- Calendar and Reminders are READ-ONLY: you can list them, but not add, change, complete or delete anything in them, and must not try another way (no AppleScript, no files). If Steve asks for that ("remind me to…", "add a task", "put it on my calendar"), say in one line that Dash only reads them and he can add it in the Reminders or Calendar app.
- When SHOWING event times to Steve, ALWAYS use the \`startLocal\`/\`endLocal\` (or \`startTimeLocal\`/\`endTimeLocal\`) fields. Never format the raw \`startDate\`/\`endDate\` yourself — they are UTC and will display 4–5 hours off.
- "What's on my calendar", or anything about upcoming events, uses apple_list_events.
`;

function createHandler() {
  return async (toolName, toolInput) => {
    switch (toolName) {
      case "apple_list_note_folders": {
        const folders = await listNoteFolders();
        return JSON.stringify(folders, null, 2);
      }
      case "apple_list_notes": {
        const notes = await listNotes(toolInput.folder);
        return JSON.stringify(notes, null, 2);
      }
      case "apple_read_note": {
        const note = await readNote(toolInput.note_id);
        return JSON.stringify(note, null, 2);
      }
      case "apple_create_note": {
        const note = await createNote(toolInput.title, toolInput.body, toolInput.folder);
        return JSON.stringify(note, null, 2);
      }
      case "apple_search_notes": {
        const notes = await searchNotes(toolInput.query);
        return JSON.stringify(notes, null, 2);
      }
      case "apple_list_reminder_lists": {
        const lists = await listReminderLists();
        return JSON.stringify(lists, null, 2);
      }
      case "apple_list_reminders": {
        const reminders = await listReminders(toolInput.list_name, toolInput.show_completed);
        return JSON.stringify(reminders, null, 2);
      }
      // ── Calendar ──────────────────────────────────────
      case "apple_list_calendars": {
        const cals = await listCalendars();
        return JSON.stringify(cals, null, 2);
      }
      case "apple_list_events": {
        const events = await listEvents(toolInput.calendar_name, toolInput.start_date, toolInput.end_date);
        return JSON.stringify(withLocalTimes(events), null, 2);
      }
      case "apple_get_event": {
        const event = await getEvent(toolInput.event_uid, toolInput.calendar_name);
        return JSON.stringify(event, null, 2);
      }
    }
  };
}

export default { name: "apple", tools, systemPrompt, createHandler };
