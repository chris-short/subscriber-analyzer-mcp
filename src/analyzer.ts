import fs from "fs";
import { parse } from "csv-parse/sync";
import {
  AnalyzeOptions,
  DomainEntry,
  NotableEmail,
  SubscriberAnalysis,
} from "./types.js";
import {
  detectEmailColumn,
  isButtondownFormat,
  isConsumerDomain,
  isEducationDomain,
  isGovernmentDomain,
  isRssReaderDomain,
  NOTABLE_ORG_KEYWORDS,
  TITLE_KEYWORDS,
} from "./detectors.js";

// ── helpers ──────────────────────────────────────────────────────────────────

function domainFromEmail(email: string): string | null {
  const idx = email.lastIndexOf("@");
  if (idx === -1) return null;
  return email.slice(idx + 1).toLowerCase().trim();
}

function countsToEntries(counts: Map<string, number>): DomainEntry[] {
  return Array.from(counts.entries())
    .map(([domain, count]) => ({ domain, count }))
    .sort((a, b) => b.count - a.count);
}

// ── core analysis ─────────────────────────────────────────────────────────────

export function analyzeSubscribers(opts: AnalyzeOptions): SubscriberAnalysis {
  const { csvPath, topN = 50 } = opts;

  if (!fs.existsSync(csvPath)) {
    throw new Error(`File not found: ${csvPath}`);
  }

  const raw = fs.readFileSync(csvPath, "utf8");

  const records: Record<string, string>[] = parse(raw, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });

  if (records.length === 0) {
    throw new Error("CSV is empty or has no data rows.");
  }

  const headers = Object.keys(records[0]);
  const detectedFormat = isButtondownFormat(headers) ? "buttondown" : "generic";
  const emailCol = detectEmailColumn(headers, records[0]);

  if (!emailCol) {
    throw new Error(
      `Could not find an email column in headers: ${headers.join(", ")}`
    );
  }

  // ── count domains ─────────────────────────────────────────────────────────
  const domainCounts = new Map<string, number>();
  const allEmails: string[] = [];

  for (const row of records) {
    const email = (row[emailCol] ?? "").toLowerCase().trim();
    if (!email.includes("@")) continue;
    allEmails.push(email);
    const domain = domainFromEmail(email);
    if (domain) {
      domainCounts.set(domain, (domainCounts.get(domain) ?? 0) + 1);
    }
  }

  const allEntries = countsToEntries(domainCounts);

  // ── categorise ────────────────────────────────────────────────────────────
  const consumer: DomainEntry[] = [];
  const corporate: DomainEntry[] = [];
  const government: DomainEntry[] = [];
  const education: DomainEntry[] = [];
  const rssReaders: DomainEntry[] = [];
  const other: DomainEntry[] = [];

  for (const entry of allEntries) {
    const d = entry.domain;
    if (isGovernmentDomain(d)) {
      government.push(entry);
    } else if (isEducationDomain(d)) {
      education.push(entry);
    } else if (isRssReaderDomain(d)) {
      rssReaders.push(entry);
    } else if (isConsumerDomain(d)) {
      consumer.push(entry);
    } else if (isNotableOrgDomain(d)) {
      corporate.push(entry);
    } else {
      // Heuristic: single-count personal domains vs multi-count likely-corporate
      if (entry.count >= 2) {
        corporate.push(entry);
      } else {
        other.push(entry);
      }
    }
  }

  // ── notable emails ────────────────────────────────────────────────────────
  const notableEmails: NotableEmail[] = [];
  const seen = new Set<string>();

  for (const email of allEmails) {
    if (seen.has(email)) continue;
    const [localPart, domain] = email.split("@");

    // Government addresses
    if (isGovernmentDomain(domain)) {
      seen.add(email);
      notableEmails.push({ email, reason: `Government domain: ${domain}`, category: "government" });
      continue;
    }

    // Education addresses
    if (isEducationDomain(domain)) {
      seen.add(email);
      notableEmails.push({ email, reason: `Academic domain: ${domain}`, category: "education" });
      continue;
    }

    // Notable org domains
    if (isNotableOrgDomain(domain)) {
      seen.add(email);
      notableEmails.push({
        email,
        reason: `Notable organisation: ${domain}`,
        category: "notable-org",
      });
      continue;
    }

    // Role/title hints in local part
    for (const kw of TITLE_KEYWORDS) {
      // Match whole word / prefix boundaries to reduce noise (e.g. avoid "cool" matching "coo")
      const pattern = new RegExp(`(^|[._+\\-])${kw}($|[._+\\-])`);
      if (pattern.test(localPart)) {
        seen.add(email);
        notableEmails.push({
          email,
          reason: `Possible role/title hint in address: "${kw}"`,
          category: "role-title",
        });
        break;
      }
    }
  }

  return {
    summary: {
      totalSubscribers: allEmails.length,
      uniqueDomains: domainCounts.size,
      analyzedAt: new Date().toISOString(),
      detectedFormat,
      csvPath,
    },
    topDomains: allEntries.slice(0, topN),
    categories: { consumer, corporate, government, education, rssReaders, other },
    notableEmails,
  };
}

// ── helpers (module-private) ──────────────────────────────────────────────────

function isNotableOrgDomain(domain: string): boolean {
  return NOTABLE_ORG_KEYWORDS.some((kw) => domain.includes(kw));
}

// ── plain-text report formatter ───────────────────────────────────────────────

export function formatReport(analysis: SubscriberAnalysis): string {
  const { summary, topDomains, categories, notableEmails } = analysis;
  const lines: string[] = [];

  const pad = (label: string, value: string | number, width = 28) =>
    `  ${label.padEnd(width)} ${value}`;

  lines.push("═".repeat(60));
  lines.push("  SUBSCRIBER DOMAIN ANALYSIS");
  lines.push("═".repeat(60));
  lines.push(pad("CSV:", summary.csvPath));
  lines.push(pad("Format detected:", summary.detectedFormat));
  lines.push(pad("Total subscribers:", summary.totalSubscribers));
  lines.push(pad("Unique domains:", summary.uniqueDomains));
  lines.push(pad("Analyzed at:", summary.analyzedAt));
  lines.push("");

  lines.push("─".repeat(60));
  lines.push("  TOP DOMAINS");
  lines.push("─".repeat(60));
  for (const { domain, count } of topDomains.slice(0, 25)) {
    lines.push(`  ${String(count).padStart(5)}  ${domain}`);
  }
  lines.push("");

  const printCategory = (label: string, entries: DomainEntry[]) => {
    if (entries.length === 0) return;
    lines.push("─".repeat(60));
    lines.push(`  ${label.toUpperCase()} (${entries.length} domains)`);
    lines.push("─".repeat(60));
    for (const { domain, count } of entries) {
      lines.push(`  ${String(count).padStart(5)}  ${domain}`);
    }
    lines.push("");
  };

  printCategory("Corporate / Industry", categories.corporate);
  printCategory("Government", categories.government);
  printCategory("Education", categories.education);
  printCategory("RSS Readers & Aggregators", categories.rssReaders);

  if (notableEmails.length > 0) {
    lines.push("─".repeat(60));
    lines.push(`  NOTABLE EMAILS (${notableEmails.length})`);
    lines.push("─".repeat(60));
    for (const { email, reason } of notableEmails) {
      lines.push(`  ${email}`);
      lines.push(`    → ${reason}`);
    }
    lines.push("");
  }

  lines.push("═".repeat(60));
  return lines.join("\n");
}
