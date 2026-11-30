// Money: the monthly PNC summaries and the Anthropic API usage report.
import { readFile as fsReadFile, readdir as fsReaddir, writeFile as fsWriteFile, mkdir as fsMkdir } from "node:fs/promises";
import { join } from "node:path";
import { MIME } from "../http.js";

export function createFinancesArea({ onedrivePath, anthropicAdminKey }) {
  const PNC_REPORTS_DIR = `${onedrivePath}/dashbook/data/reports/pnc`;
  let apiUsageCache = null, apiUsageCacheTime = 0;

  async function finances(req, res) {
    try {
      const files = await fsReaddir(PNC_REPORTS_DIR);
      const csvFiles = files.filter(f => f.startsWith("pnc-") && f.endsWith(".csv")).sort().reverse();
      const months = [];
      for (const file of csvFiles) {
        const raw = await fsReadFile(join(PNC_REPORTS_DIR, file), "utf8");
        const lines = raw.trim().split("\n").slice(1);
        const incomeItems = new Map();  // merchant -> total
        const expenseItems = new Map();
        let totalIncome = 0, totalExpenses = 0;
        let minDate = null, maxDate = null;
        for (const line of lines) {
          const [date, , , name, merchant, amountRaw, category, , , exclude] = line.split(",");
          if (!date) continue;
          const amount = parseFloat(amountRaw.replace(/−/g, "-"));
          if (isNaN(amount)) continue;
          if (!minDate || date < minDate) minDate = date;
          if (!maxDate || date > maxDate) maxDate = date;
          if (exclude === "true") continue;
          const label = merchant || name || "(unknown)";
          if (amount < 0 && category === "INCOME") {
            const abs = Math.abs(amount);
            incomeItems.set(label, (incomeItems.get(label) || 0) + abs);
            totalIncome += abs;
          } else if (amount > 0) {
            expenseItems.set(label, (expenseItems.get(label) || 0) + amount);
            totalExpenses += amount;
          }
        }
        // Sort each group by amount descending
        const sortMap = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([name, total]) => ({ name, total: Math.round(total * 100) / 100 }));
        // Extract month label from filename (pnc-2026.04.csv)
        const match = file.match(/pnc-(\d{4})\.(\d{2})/);
        const label = match ? new Date(+match[1], +match[2] - 1).toLocaleDateString([], { month: "long", year: "numeric" }) : file;
        months.push({
          label,
          dateRange: minDate && maxDate ? `${minDate} – ${maxDate}` : "",
          income: sortMap(incomeItems),
          expenses: sortMap(expenseItems),
          totalIncome: Math.round(totalIncome * 100) / 100,
          totalExpenses: Math.round(totalExpenses * 100) / 100,
          net: Math.round((totalIncome - totalExpenses) * 100) / 100,
        });
      }
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
      res.end(JSON.stringify({ months }));
    } catch (err) {
      res.writeHead(502, { "Content-Type": MIME[".json"] });
      res.end(JSON.stringify({ error: err.message }));
    }
  }

  async function apiUsage(req, res) {
    const adminKey = anthropicAdminKey;
    if (!adminKey) {
      res.writeHead(500, { "Content-Type": MIME[".json"] });
      res.end(JSON.stringify({ error: "ANTHROPIC_ADMIN_KEY not configured" }));
      return;
    }
    // Cache for 10 minutes to avoid rate limits (admin API is strict)
    if (apiUsageCache && Date.now() - apiUsageCacheTime < 600_000) {
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
      res.end(apiUsageCache);
      return;
    }
    try {
      const now = new Date();
      const curYear = now.getUTCFullYear();
      const curMonth = now.getUTCMonth(); // 0-based
      const curMonthStr = `${curYear}-${String(curMonth + 1).padStart(2, "0")}`;

      const anthropicDir = join(onedrivePath, "dashbook", "data", "reports", "anthropic");
      const usageFile = join(anthropicDir, "usage.json");

      const apiHeaders = { "anthropic-version": "2023-06-01", "x-api-key": adminKey };
      const fetchCostMonth = async (y, m) => {
        const start = `${y}-${String(m + 1).padStart(2, "0")}-01T00:00:00Z`;
        let ey = y, em = m + 1;
        if (em > 11) { em = 0; ey++; }
        const end = `${ey}-${String(em + 1).padStart(2, "0")}-01T00:00:00Z`;
        const r = await fetch(`https://api.anthropic.com/v1/organizations/cost_report?starting_at=${start}&ending_at=${end}&bucket_width=1d&limit=31`, { headers: apiHeaders });
        if (!r.ok) throw new Error(`Anthropic API ${r.status}`);
        const d = await r.json();
        return d.data.map(b => ({ date: b.starting_at.slice(0, 10), cents: b.results.reduce((a, r) => a + parseFloat(r.amount), 0) }));
      };

      // Load stored historical data
      let stored = {};
      try { stored = JSON.parse(await fsReadFile(usageFile, "utf8")); } catch {}

      // Only fetch current month from the API (1 request)
      const currentDays = await fetchCostMonth(curYear, curMonth);

      // Store current month in history
      stored[curMonthStr] = currentDays;

      // Persist (current month gets updated each fetch)
      await fsMkdir(anthropicDir, { recursive: true }).catch(() => {});
      await fsWriteFile(usageFile, JSON.stringify(stored, null, 2));

      // Build response from stored data + live current month
      const months = Object.entries(stored)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([m, days]) => {
          const [y, mo] = m.split("-").map(Number);
          return {
            month: m,
            label: new Date(y, mo - 1).toLocaleDateString([], { month: "short", year: "numeric" }),
            totalCents: days.reduce((s, d) => s + d.cents, 0),
            days,
          };
        });

      const currentMonthCents = currentDays.reduce((s, d) => s + d.cents, 0);

      const json = JSON.stringify({ days: currentDays, months, currentMonthCents });
      apiUsageCache = json;
      apiUsageCacheTime = Date.now();
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
      res.end(json);
    } catch (err) {
      res.writeHead(502, { "Content-Type": MIME[".json"] });
      res.end(JSON.stringify({ error: err.message }));
    }
  }

  return {
    routes: [
      { method: "GET", path: "/api/finances", query: true, name: "finances.summary", handler: finances },
      { method: "GET", path: "/api/api-usage", query: true, name: "finances.apiUsage", handler: apiUsage },
    ],
  };
}
