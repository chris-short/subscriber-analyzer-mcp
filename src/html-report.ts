/**
 * HTML report generator for subscriber analysis.
 *
 * Produces a self-contained, styled HTML report from a SubscriberAnalysis
 * with extended audience-intelligence metrics computed from the raw CSV.
 */

import fs from "fs";
import { parse } from "csv-parse/sync";
import { DomainEntry, SubscriberAnalysis } from "./types.js";
import {
  CONSUMER_DOMAINS,
  DOMAIN_CONSOLIDATION,
  INDUSTRY_VERTICALS,
  NON_CORPORATE_DOMAINS,
  PRIVACY_PROVIDER_DOMAINS,
  ROLE_SIGNAL_PATTERNS,
  RSS_READER_DOMAINS,
  TECH_FORWARD_TLDS,
  detectEmailColumn,
} from "./detectors.js";

// ── Types ────────────────────────────────────────────────────────────────────

interface ConsolidatedDomain {
  domain: string;
  count: number;
  isConsolidated: boolean;
  breakdown?: string;
}

interface VerticalData {
  name: string;
  count: number;
  companies: string[];
  color: string;
}

interface RoleSignal {
  label: string;
  count: number;
}

interface SophisticationMetric {
  label: string;
  count: number;
  pct: number;
  description: string;
  gradient: string;
}

interface ExtendedMetrics {
  consolidatedCorporate: ConsolidatedDomain[];
  verticals: VerticalData[];
  roleSignals: RoleSignal[];
  sophistication: SophisticationMetric[];
  orgDepth: { threshold: number; count: number }[];
  catCounts: Record<string, number>;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function num(n: number): string {
  return n.toLocaleString("en-US");
}

function pct(n: number, total: number): string {
  return total === 0 ? "0" : ((n / total) * 100).toFixed(1);
}

function pctNum(n: number, total: number): number {
  return total === 0 ? 0 : (n / total) * 100;
}

function catSubscriberCount(entries: DomainEntry[]): number {
  return entries.reduce((s, e) => s + e.count, 0);
}

// ── Extended metrics computation ─────────────────────────────────────────────

function extractEmails(csvPath: string): string[] {
  const raw = fs.readFileSync(csvPath, "utf8");
  const records: Record<string, string>[] = parse(raw, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });
  if (records.length === 0) return [];
  const headers = Object.keys(records[0]);
  const emailCol = detectEmailColumn(headers, records[0]);
  if (!emailCol) return [];

  const emails: string[] = [];
  for (const row of records) {
    const email = (row[emailCol] ?? "").toLowerCase().trim();
    if (email.includes("@")) emails.push(email);
  }
  return emails;
}

function computeExtended(
  analysis: SubscriberAnalysis,
  csvPath: string
): ExtendedMetrics {
  const total = analysis.summary.totalSubscribers;
  const emails = extractEmails(csvPath);

  // ── Category counts ──────────────────────────────────────────────────────
  const catCounts: Record<string, number> = {};
  for (const [key, entries] of Object.entries(analysis.categories)) {
    catCounts[key] = catSubscriberCount(entries);
  }

  // ── Consolidated corporate domains ────────────────────────────────────────
  const corpEntries = analysis.categories.corporate;
  const consolidationBuckets = new Map<string, { total: number; parts: DomainEntry[] }>();
  const standalone: DomainEntry[] = [];

  for (const entry of corpEntries) {
    if (NON_CORPORATE_DOMAINS.has(entry.domain)) continue;

    const parent = DOMAIN_CONSOLIDATION[entry.domain];
    if (parent) {
      const bucket = consolidationBuckets.get(parent) ?? { total: 0, parts: [] };
      bucket.total += entry.count;
      bucket.parts.push(entry);
      consolidationBuckets.set(parent, bucket);
    } else {
      // Check if this domain IS a consolidation target
      const existingBucket = consolidationBuckets.get(entry.domain);
      if (existingBucket) {
        existingBucket.total += entry.count;
        existingBucket.parts.push(entry);
      } else {
        standalone.push(entry);
      }
    }
  }

  // Merge consolidated buckets: if parent domain also appeared standalone, combine
  const consolidatedCorporate: ConsolidatedDomain[] = [];
  const usedStandalone = new Set<string>();

  for (const [parent, bucket] of consolidationBuckets) {
    const standaloneEntry = standalone.find((e) => e.domain === parent);
    let totalCount = bucket.total;
    const allParts = [...bucket.parts];
    if (standaloneEntry) {
      totalCount += standaloneEntry.count;
      allParts.push(standaloneEntry);
      usedStandalone.add(parent);
    }
    allParts.sort((a, b) => b.count - a.count);
    consolidatedCorporate.push({
      domain: parent,
      count: totalCount,
      isConsolidated: true,
      breakdown: allParts.map((p) => `${esc(p.domain)} (${p.count})`).join(" + "),
    });
  }

  for (const entry of standalone) {
    if (!usedStandalone.has(entry.domain)) {
      consolidatedCorporate.push({
        domain: entry.domain,
        count: entry.count,
        isConsolidated: false,
      });
    }
  }

  consolidatedCorporate.sort((a, b) => b.count - a.count);

  // ── Industry verticals ────────────────────────────────────────────────────
  const verticalColors = [
    "var(--accent)", "var(--accent2)", "var(--teal)",
    "var(--amber)", "var(--orange)", "var(--rose)",
  ];

  const verticals: VerticalData[] = [];
  let colorIdx = 0;
  for (const [name, keywords] of Object.entries(INDUSTRY_VERTICALS)) {
    let verticalTotal = 0;
    const companies: string[] = [];
    const seen = new Set<string>();

    for (const entry of corpEntries) {
      for (const kw of keywords) {
        if (entry.domain.includes(kw) && !seen.has(entry.domain)) {
          seen.add(entry.domain);
          verticalTotal += entry.count;
          // Use domain-to-company-name heuristic
          const company = domainToCompanyName(entry.domain);
          if (!companies.includes(company)) companies.push(company);
        }
      }
    }

    if (verticalTotal > 0) {
      verticals.push({
        name,
        count: verticalTotal,
        companies,
        color: verticalColors[colorIdx % verticalColors.length],
      });
      colorIdx++;
    }
  }

  verticals.sort((a, b) => b.count - a.count);

  // ── Role signals from email local parts ───────────────────────────────────
  const roleSignals: RoleSignal[] = [];
  for (const { label, pattern, exclude } of ROLE_SIGNAL_PATTERNS) {
    let count = 0;
    for (const email of emails) {
      // Strip +alias before scanning
      const atIdx = email.indexOf("@");
      let local = email.slice(0, atIdx);
      const plusIdx = local.indexOf("+");
      if (plusIdx !== -1) local = local.slice(0, plusIdx);

      if (pattern.test(local) && (!exclude || !exclude.test(local))) {
        count++;
      }
    }
    if (count > 0) roleSignals.push({ label, count });
  }
  roleSignals.sort((a, b) => b.count - a.count);

  // ── Sophistication metrics ────────────────────────────────────────────────
  let professionalCount = 0;
  let techTldCount = 0;
  let plusAliasCount = 0;
  let privacyCount = 0;
  let rssCount = 0;

  for (const email of emails) {
    const domain = email.slice(email.lastIndexOf("@") + 1);

    if (!CONSUMER_DOMAINS.has(domain) && !RSS_READER_DOMAINS.has(domain)) {
      professionalCount++;
    }
    if (TECH_FORWARD_TLDS.some((tld) => domain.endsWith(tld))) {
      techTldCount++;
    }
    if (email.includes("+")) {
      plusAliasCount++;
    }
    if (PRIVACY_PROVIDER_DOMAINS.has(domain)) {
      privacyCount++;
    }
    if (RSS_READER_DOMAINS.has(domain)) {
      rssCount++;
    }
  }

  const sophistication: SophisticationMetric[] = [
    {
      label: "Professional domains",
      count: professionalCount,
      pct: pctNum(professionalCount, total),
      description: `${num(professionalCount)} subscribers use a work or personal-domain address, not a consumer provider`,
      gradient: "linear-gradient(90deg,var(--accent2),var(--accent))",
    },
    {
      label: "Tech-forward TLDs",
      count: techTldCount,
      pct: pctNum(techTldCount, total),
      description: `${num(techTldCount)} subscribers on .io, .dev, .tech, or .cloud domains`,
      gradient: "linear-gradient(90deg,var(--teal),#5eead4)",
    },
    {
      label: "Plus-alias filtering",
      count: plusAliasCount,
      pct: pctNum(plusAliasCount, total),
      description: `${num(plusAliasCount)} subscribers use user+tag@ aliases to organize email`,
      gradient: "linear-gradient(90deg,var(--amber),#fcd34d)",
    },
    {
      label: "Privacy-first providers",
      count: privacyCount,
      pct: pctNum(privacyCount, total),
      description: `${num(privacyCount)} subscribers on ProtonMail, Hey, Fastmail, Mailbox.org, or Posteo`,
      gradient: "linear-gradient(90deg,var(--rose),#fda4af)",
    },
    {
      label: "RSS bridge readers",
      count: rssCount,
      pct: pctNum(rssCount, total),
      description: `${num(rssCount)} subscribers pipe the newsletter into a feed reader`,
      gradient: "linear-gradient(90deg,var(--green),#86efac)",
    },
  ];

  // ── Org depth ──────────────────────────────────────────────────────────────
  const domainCounts = new Map<string, number>();
  for (const email of emails) {
    const domain = email.slice(email.lastIndexOf("@") + 1);
    if (CONSUMER_DOMAINS.has(domain) || RSS_READER_DOMAINS.has(domain)) continue;
    const parent = DOMAIN_CONSOLIDATION[domain] ?? domain;
    domainCounts.set(parent, (domainCounts.get(parent) ?? 0) + 1);
  }

  const orgDepth = [5, 3, 2].map((threshold) => ({
    threshold,
    count: Array.from(domainCounts.values()).filter((c) => c >= threshold).length,
  }));

  return {
    consolidatedCorporate,
    verticals,
    roleSignals,
    sophistication,
    orgDepth,
    catCounts,
  };
}

function domainToCompanyName(domain: string): string {
  const map: Record<string, string> = {
    "redhat.com": "Red Hat", "microsoft.com": "Microsoft", "amazon.com": "Amazon",
    "google.com": "Google", "gitlab.com": "GitLab", "github.com": "GitHub",
    "vmware.com": "VMware", "cisco.com": "Cisco", "oracle.com": "Oracle",
    "intel.com": "Intel", "apple.com": "Apple", "ibm.com": "IBM",
    "us.ibm.com": "IBM", "in.ibm.com": "IBM", "de.ibm.com": "IBM",
    "th.ibm.com": "IBM", "il.ibm.com": "IBM",
    "stackrox.com": "StackRox", "datadoghq.com": "Datadog",
    "sonatype.com": "Sonatype", "logz.io": "Logz.io",
    "pagerduty.com": "PagerDuty", "sensu.io": "Sensu",
    "newrelic.com": "New Relic", "elastic.co": "Elastic",
    "honeycomb.io": "Honeycomb", "sumologic.com": "Sumo Logic",
    "gremlin.com": "Gremlin", "splunk.com": "Splunk",
    "launchdarkly.com": "LaunchDarkly", "jfrog.com": "JFrog",
    "hashicorp.com": "HashiCorp", "split.io": "Split",
    "reactiveops.com": "ReactiveOps", "pivotal.io": "Pivotal",
    "weave.works": "Weave", "eficode.com": "Eficode",
    "crunchydata.com": "Crunchy Data", "contino.io": "Contino",
    "thoughtworks.com": "ThoughtWorks", "capgemini.com": "Capgemini",
    "gartner.com": "Gartner", "atos.net": "Atos",
    "soprasteria.com": "Sopra Steria", "endava.com": "Endava",
    "infosys.com": "Infosys", "presidio.com": "Presidio",
    "bmc.com": "BMC", "acm.org": "ACM",
    "capitalone.com": "Capital One", "anz.com": "ANZ",
    "fiserv.com": "Fiserv", "booking.com": "Booking",
    "rbc.com": "RBC", "refinitiv.com": "Refinitiv",
    "factset.com": "FactSet", "marketaxess.com": "MarketAxess",
    "monzo.com": "Monzo", "central1.com": "Central 1",
    "aquasec.com": "Aqua Security",
    "hpe.com": "HPE", "dell.com": "Dell", "netapp.com": "NetApp",
    "citrix.com": "Citrix", "swisscom.com": "Swisscom",
    "linux.com": "Linux Foundation",
    "cloudability.com": "Cloudability", "sendinblue.com": "Sendinblue",
  };
  if (map[domain]) return map[domain];
  // Fallback: capitalize first part of domain
  const name = domain.split(".")[0];
  return name.charAt(0).toUpperCase() + name.slice(1);
}

// ── CSS ──────────────────────────────────────────────────────────────────────

const CSS = `  :root {
    --bg: #0f172a;
    --surface: #1e293b;
    --surface-alt: #334155;
    --border: #475569;
    --text: #e2e8f0;
    --text-muted: #94a3b8;
    --accent: #38bdf8;
    --accent2: #818cf8;
    --green: #4ade80;
    --amber: #fbbf24;
    --rose: #fb7185;
    --teal: #2dd4bf;
    --orange: #fb923c;
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
    background: var(--bg); color: var(--text); line-height: 1.6; min-height: 100vh;
  }
  .container { max-width: 1100px; margin: 0 auto; padding: 2rem 1.5rem; }
  .header { text-align: center; padding: 3rem 0 2rem; border-bottom: 1px solid var(--border); margin-bottom: 2.5rem; }
  .header h1 {
    font-size: 2.25rem; font-weight: 700; letter-spacing: -0.025em;
    background: linear-gradient(135deg, var(--accent), var(--accent2));
    -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text;
    margin-bottom: 0.5rem;
  }
  .header .subtitle { color: var(--text-muted); font-size: 1rem; }
  .header .date { color: var(--text-muted); font-size: 0.85rem; margin-top: 0.75rem; opacity: 0.7; }
  .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 1.25rem; margin-bottom: 2.5rem; }
  .stat-card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 1.5rem; text-align: center; transition: transform 0.15s ease; }
  .stat-card:hover { transform: translateY(-2px); }
  .stat-card .value { font-size: 2.5rem; font-weight: 700; line-height: 1.1; margin-bottom: 0.25rem; }
  .stat-card .label { font-size: 0.85rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; font-weight: 500; }
  .stat-card.primary .value { color: var(--accent); }
  .stat-card.secondary .value { color: var(--accent2); }
  .stat-card.green .value { color: var(--green); }
  .stat-card.amber .value { color: var(--amber); }
  .section { margin-bottom: 2.5rem; }
  .section-header { display: flex; align-items: center; gap: 0.75rem; margin-bottom: 1.25rem; padding-bottom: 0.75rem; border-bottom: 1px solid var(--border); }
  .section-header h2 { font-size: 1.35rem; font-weight: 600; letter-spacing: -0.015em; }
  .section-header .badge { font-size: 0.75rem; background: var(--surface-alt); color: var(--text-muted); padding: 0.2rem 0.65rem; border-radius: 9999px; font-weight: 500; }
  .category-chart { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 1.75rem; }
  .cat-row { display: grid; grid-template-columns: 160px 1fr 80px; align-items: center; gap: 1rem; padding: 0.6rem 0; }
  .cat-row + .cat-row { border-top: 1px solid rgba(71,85,105,0.4); }
  .cat-label { font-size: 0.9rem; font-weight: 500; white-space: nowrap; }
  .cat-bar-track { height: 28px; background: rgba(56,189,248,0.08); border-radius: 6px; overflow: hidden; }
  .cat-bar-fill { height: 100%; border-radius: 6px; display: flex; align-items: center; padding-left: 0.75rem; font-size: 0.8rem; font-weight: 600; color: var(--bg); min-width: fit-content; }
  .cat-count { font-size: 0.9rem; font-weight: 600; text-align: right; font-variant-numeric: tabular-nums; }
  .fill-consumer { background: linear-gradient(90deg, var(--accent), #7dd3fc); }
  .fill-corporate { background: linear-gradient(90deg, var(--accent2), #a5b4fc); }
  .fill-other { background: linear-gradient(90deg, var(--text-muted), #cbd5e1); }
  .fill-rss { background: linear-gradient(90deg, var(--teal), #5eead4); }
  .fill-education { background: linear-gradient(90deg, var(--amber), #fcd34d); }
  .fill-government { background: linear-gradient(90deg, var(--rose), #fda4af); }
  .domain-table-wrap { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
  .domain-table { width: 100%; border-collapse: collapse; }
  .domain-table th { background: var(--surface-alt); font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); font-weight: 600; padding: 0.75rem 1.25rem; text-align: left; }
  .domain-table th:last-child { text-align: right; }
  .domain-table td { padding: 0.6rem 1.25rem; font-size: 0.9rem; border-top: 1px solid rgba(71,85,105,0.3); }
  .domain-table td:last-child { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
  .domain-table tr:hover td { background: rgba(56,189,248,0.04); }
  .domain-table .rank { color: var(--text-muted); font-size: 0.8rem; width: 2.5rem; }
  .domain-table .domain-name { font-weight: 500; font-family: 'SF Mono', 'Fira Code', 'Cascadia Code', monospace; font-size: 0.85rem; }
  .domain-table .bar-cell { width: 40%; padding-right: 0.5rem; }
  .mini-bar-track { height: 8px; background: rgba(56,189,248,0.1); border-radius: 4px; overflow: hidden; }
  .mini-bar-fill { height: 100%; border-radius: 4px; background: linear-gradient(90deg, var(--accent), var(--accent2)); }
  .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 1.25rem; }
  @media (max-width: 768px) { .two-col { grid-template-columns: 1fr; } .cat-row { grid-template-columns: 120px 1fr 60px; } .ai-grid { grid-template-columns: 1fr; } }
  .chip-grid { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 1.5rem; display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .chip { display: inline-flex; align-items: center; gap: 0.5rem; background: var(--surface-alt); border: 1px solid var(--border); border-radius: 8px; padding: 0.4rem 0.85rem; font-size: 0.85rem; font-family: 'SF Mono', 'Fira Code', 'Cascadia Code', monospace; font-weight: 500; transition: border-color 0.15s; }
  .chip:hover { border-color: var(--accent); }
  .chip .dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
  .dot-gov { background: var(--rose); }
  .dot-edu { background: var(--amber); }
  .donut-wrap { display: flex; align-items: center; justify-content: center; gap: 2.5rem; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 2rem; flex-wrap: wrap; }
  .donut-svg { flex-shrink: 0; }
  .donut-legend { display: flex; flex-direction: column; gap: 0.65rem; }
  .legend-item { display: flex; align-items: center; gap: 0.6rem; font-size: 0.9rem; }
  .legend-swatch { width: 14px; height: 14px; border-radius: 4px; flex-shrink: 0; }
  .legend-pct { font-weight: 600; font-variant-numeric: tabular-nums; min-width: 3rem; text-align: right; }
  .title-hints { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 1.5rem; }
  .hint-row { display: flex; align-items: center; gap: 1rem; padding: 0.5rem 0; }
  .hint-row + .hint-row { border-top: 1px solid rgba(71,85,105,0.3); }
  .hint-keyword { font-family: 'SF Mono', 'Fira Code', 'Cascadia Code', monospace; font-weight: 600; font-size: 0.9rem; color: var(--accent); min-width: 80px; }
  .hint-bar { flex: 1; height: 22px; background: rgba(56,189,248,0.08); border-radius: 5px; overflow: hidden; }
  .hint-bar-fill { height: 100%; background: linear-gradient(90deg, var(--accent), var(--accent2)); border-radius: 5px; }
  .hint-count { font-size: 0.9rem; font-weight: 600; min-width: 2rem; text-align: right; }
  .ai-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1.25rem; }
  .ai-card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 1.5rem; }
  .ai-card h3 { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); font-weight: 600; margin-bottom: 1rem; }
  .ai-card .detail-row { display: flex; justify-content: space-between; align-items: center; padding: 0.4rem 0; font-size: 0.88rem; }
  .ai-card .detail-row + .detail-row { border-top: 1px solid rgba(71,85,105,0.3); }
  .ai-card .detail-label { color: var(--text-muted); }
  .ai-card .detail-value { font-weight: 600; font-variant-numeric: tabular-nums; }
  .vertical-row { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 0.75rem; padding: 0.55rem 0; }
  .vertical-row + .vertical-row { border-top: 1px solid rgba(71,85,105,0.3); }
  .vertical-name { font-size: 0.9rem; font-weight: 500; }
  .vertical-count { font-size: 0.9rem; font-weight: 700; text-align: center; min-width: 3rem; }
  .vertical-domains { font-size: 0.75rem; color: var(--text-muted); text-align: right; font-family: 'SF Mono', 'Fira Code', 'Cascadia Code', monospace; }
  .sponsor-callout { background: linear-gradient(135deg, rgba(129,140,248,0.1), rgba(56,189,248,0.1)); border: 1px solid rgba(129,140,248,0.3); border-radius: 12px; padding: 1.5rem 1.75rem; margin-top: 1.25rem; font-size: 0.92rem; line-height: 1.7; }
  .sponsor-callout p { margin-bottom: 0.75rem; }
  .sponsor-callout p:last-child { margin-bottom: 0; }
  .sponsor-callout strong { color: var(--accent2); }
  .sophistication-meter { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.4rem; }
  .meter-track { flex: 1; height: 10px; background: rgba(56,189,248,0.1); border-radius: 5px; overflow: hidden; }
  .meter-fill { height: 100%; border-radius: 5px; }
  .meter-pct { font-size: 0.8rem; font-weight: 600; min-width: 3rem; text-align: right; font-variant-numeric: tabular-nums; }
  .meter-label { font-size: 0.82rem; color: var(--text-muted); margin-bottom: 0.75rem; }
  .insights { background: linear-gradient(135deg, rgba(56,189,248,0.06), rgba(129,140,248,0.06)); border: 1px solid var(--border); border-radius: 12px; padding: 1.75rem; }
  .insights ul { list-style: none; display: flex; flex-direction: column; gap: 0.85rem; }
  .insights li { padding-left: 1.5rem; position: relative; line-height: 1.65; font-size: 0.95rem; }
  .insights li::before { content: ''; position: absolute; left: 0; top: 0.55rem; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); }
  .insights strong { color: var(--accent); font-weight: 600; }
  .footer { text-align: center; padding: 2rem 0 1rem; border-top: 1px solid var(--border); margin-top: 1rem; color: var(--text-muted); font-size: 0.8rem; }`;

// ── Section renderers ────────────────────────────────────────────────────────

function renderDonut(
  catCounts: Record<string, number>,
  total: number
): string {
  const segments = [
    { key: "consumer", label: "Consumer (Gmail, Yahoo, etc.)", color: "#38bdf8" },
    { key: "other", label: "Personal / Other Domains", color: "#94a3b8" },
    { key: "corporate", label: "Corporate / Industry", color: "#818cf8" },
    { key: "rssReaders", label: "RSS Readers", color: "#2dd4bf" },
    { key: "education", label: "Education", color: "#fbbf24" },
    { key: "government", label: "Government", color: "#fb7185" },
  ];

  let offset = 25;
  let circles = `<circle cx="21" cy="21" r="15.915" fill="none" stroke-width="5" stroke="var(--surface-alt)" />`;

  for (const seg of segments) {
    const p = pctNum(catCounts[seg.key] ?? 0, total);
    if (p < 0.1) continue;
    circles += `\n        <circle cx="21" cy="21" r="15.915" fill="none" stroke-width="5"
          stroke="${seg.color}" stroke-dasharray="${p.toFixed(1)} ${(100 - p).toFixed(1)}"
          stroke-dashoffset="${offset.toFixed(1)}" stroke-linecap="round" />`;
    offset -= p;
    if (offset < 0) offset += 100;
  }

  const legendItems = segments
    .map((seg) => {
      const p = pct(catCounts[seg.key] ?? 0, total);
      return `        <div class="legend-item">
          <div class="legend-swatch" style="background:${seg.color}"></div>
          <span class="legend-pct">${p}%</span>
          <span>${esc(seg.label)}</span>
        </div>`;
    })
    .join("\n");

  return `  <div class="section">
    <div class="section-header"><h2>Audience Composition</h2></div>
    <div class="donut-wrap">
      <svg class="donut-svg" width="220" height="220" viewBox="0 0 42 42">
        ${circles}
        <text x="21" y="20" text-anchor="middle" fill="var(--text)" font-size="4.5" font-weight="700">${num(total)}</text>
        <text x="21" y="24" text-anchor="middle" fill="var(--text-muted)" font-size="2.2">subscribers</text>
      </svg>
      <div class="donut-legend">
${legendItems}
      </div>
    </div>
  </div>`;
}

function renderCategoryBars(
  catCounts: Record<string, number>,
  total: number,
  maxCount: number
): string {
  const rows = [
    { label: "Consumer", key: "consumer", cls: "fill-consumer" },
    { label: "Personal / Other", key: "other", cls: "fill-other" },
    { label: "Corporate", key: "corporate", cls: "fill-corporate" },
    { label: "RSS Readers", key: "rssReaders", cls: "fill-rss" },
    { label: "Education", key: "education", cls: "fill-education" },
    { label: "Government", key: "government", cls: "fill-government" },
  ];

  const rowsHtml = rows
    .map((r) => {
      const count = catCounts[r.key] ?? 0;
      const barW = maxCount > 0 ? ((count / maxCount) * 100).toFixed(1) : "0";
      return `      <div class="cat-row">
        <div class="cat-label">${esc(r.label)}</div>
        <div class="cat-bar-track">
          <div class="cat-bar-fill ${r.cls}" style="width:${barW}%">${num(count)}</div>
        </div>
        <div class="cat-count">${pct(count, total)}%</div>
      </div>`;
    })
    .join("\n");

  return `  <div class="section">
    <div class="section-header">
      <h2>Category Breakdown</h2>
      <span class="badge">by subscriber count</span>
    </div>
    <div class="category-chart">
${rowsHtml}
    </div>
  </div>`;
}

function renderCorporateTable(entries: ConsolidatedDomain[]): string {
  const top20 = entries.slice(0, 20);
  const maxCount = top20[0]?.count ?? 1;

  const consolidatedNotes: string[] = [];
  const rowsHtml = top20
    .map((e, i) => {
      const barW = ((e.count / maxCount) * 100).toFixed(1);
      const marker = e.isConsolidated
        ? ` <span style="color:var(--text-muted);font-size:0.75rem;font-weight:400">&ast;</span>`
        : "";
      if (e.isConsolidated && e.breakdown) {
        consolidatedNotes.push(`${esc(e.domain)}: ${e.breakdown}`);
      }
      return `          <tr>
            <td class="rank">${i + 1}</td>
            <td class="domain-name">${esc(e.domain)}${marker}</td>
            <td class="bar-cell"><div class="mini-bar-track"><div class="mini-bar-fill" style="width:${barW}%"></div></div></td>
            <td>${e.count}</td>
          </tr>`;
    })
    .join("\n");

  const footnote =
    consolidatedNotes.length > 0
      ? `\n          <tr><td colspan="4" style="font-size:0.75rem;color:var(--text-muted);padding:0.5rem 1.25rem;border-top:1px solid rgba(71,85,105,0.3)">&ast; Consolidated: ${consolidatedNotes.join("; ")}</td></tr>`
      : "";

  return `  <div class="section">
    <div class="section-header">
      <h2>Top Corporate Domains</h2>
      <span class="badge">${entries.length} total</span>
    </div>
    <div class="domain-table-wrap">
      <table class="domain-table">
        <thead><tr>
          <th style="width:3rem">#</th><th>Domain</th><th class="bar-cell"></th><th>Subscribers</th>
        </tr></thead>
        <tbody>
${rowsHtml}${footnote}
        </tbody>
      </table>
    </div>
  </div>`;
}

function renderGovEdu(
  govDomains: DomainEntry[],
  eduDomains: DomainEntry[]
): string {
  const govChips = govDomains
    .map((e) => `          <div class="chip"><span class="dot dot-gov"></span>${esc(e.domain)}</div>`)
    .join("\n");

  const eduChips = eduDomains
    .map((e) => {
      const suffix = e.count > 1
        ? ` <span style="color:var(--text-muted);font-size:0.75rem">(${e.count})</span>`
        : "";
      return `          <div class="chip"><span class="dot dot-edu"></span>${esc(e.domain)}${suffix}</div>`;
    })
    .join("\n");

  const eduTotal = catSubscriberCount(eduDomains);

  return `  <div class="section">
    <div class="two-col">
      <div>
        <div class="section-header">
          <h2>Government</h2>
          <span class="badge">${govDomains.length} domains</span>
        </div>
        <div class="chip-grid">
${govChips}
        </div>
      </div>
      <div>
        <div class="section-header">
          <h2>Education</h2>
          <span class="badge">${eduDomains.length} domains &middot; ${eduTotal} subscribers</span>
        </div>
        <div class="chip-grid">
${eduChips}
        </div>
      </div>
    </div>
  </div>`;
}

function renderRssTable(rssDomains: DomainEntry[], total: number): string {
  const rssTotal = catSubscriberCount(rssDomains);
  const maxCount = rssDomains[0]?.count ?? 1;

  const rowsHtml = rssDomains
    .map((e) => {
      const barW = ((e.count / maxCount) * 100).toFixed(1);
      return `          <tr>
            <td class="domain-name">${esc(e.domain)}</td>
            <td class="bar-cell"><div class="mini-bar-track"><div class="mini-bar-fill" style="width:${barW}%;background:linear-gradient(90deg,#2dd4bf,#5eead4)"></div></div></td>
            <td>${e.count}</td>
          </tr>`;
    })
    .join("\n");

  return `  <div class="section">
    <div class="section-header">
      <h2>RSS Readers &amp; Aggregators</h2>
      <span class="badge">${rssTotal} subscribers &middot; ${pct(rssTotal, total)}%</span>
    </div>
    <div class="domain-table-wrap">
      <table class="domain-table">
        <thead><tr><th>Service</th><th class="bar-cell"></th><th>Subscribers</th></tr></thead>
        <tbody>
${rowsHtml}
        </tbody>
      </table>
    </div>
  </div>`;
}

function renderAudienceIntelligence(ext: ExtendedMetrics, total: number, title: string): string {
  // Verticals
  const verticalRows = ext.verticals
    .map((v) => {
      const companyList = v.companies.slice(0, 12).join(", ") + (v.companies.length > 12 ? "&hellip;" : "");
      return `      <div class="vertical-row">
        <div class="vertical-name">${esc(v.name)}</div>
        <div class="vertical-count" style="color:${v.color}">${v.count}</div>
        <div class="vertical-domains">${companyList}</div>
      </div>`;
    })
    .join("\n");

  // Role signals
  const maxRole = ext.roleSignals[0]?.count ?? 1;
  const roleRows = ext.roleSignals
    .map((r) => {
      const barW = ((r.count / maxRole) * 100).toFixed(1);
      return `          <div class="hint-row">
            <div class="hint-keyword">${esc(r.label)}</div>
            <div class="hint-bar"><div class="hint-bar-fill" style="width:${barW}%"></div></div>
            <div class="hint-count">${r.count}</div>
          </div>`;
    })
    .join("\n");

  // Sophistication meters
  const maxSophPct = Math.max(...ext.sophistication.map((s) => s.pct), 1);
  const sophMeters = ext.sophistication
    .map((s) => {
      const barW = ((s.pct / maxSophPct) * 100).toFixed(1);
      return `        <div class="sophistication-meter">
          <span style="font-size:0.88rem;min-width:180px">${esc(s.label)}</span>
          <div class="meter-track"><div class="meter-fill" style="width:${barW}%;background:${s.gradient}"></div></div>
          <span class="meter-pct">${s.pct.toFixed(1)}%</span>
        </div>
        <div class="meter-label">${esc(s.description)}</div>`;
    })
    .join("\n\n");

  // Org depth
  const orgDepthRows = ext.orgDepth
    .map((o) => `          <div class="detail-row">
            <span class="detail-label">Orgs with ${o.threshold}+ subscribers</span>
            <span class="detail-value">${o.count} companies</span>
          </div>`)
    .join("\n");

  // Sponsor callout
  const profPct = ext.sophistication.find((s) => s.label === "Professional domains")?.pct ?? 0;
  const multiOrgCount = ext.orgDepth.find((o) => o.threshold === 2)?.count ?? 0;

  return `  <div class="section">
    <div class="section-header">
      <h2>Audience Intelligence</h2>
      <span class="badge">for sponsors</span>
    </div>

    <div class="ai-card" style="margin-bottom:1.25rem">
      <h3>Industry Verticals</h3>
${verticalRows}
    </div>

    <div class="ai-grid">
      <div class="ai-card">
        <h3>Role &amp; Title Signals</h3>
        <p style="font-size:0.82rem;color:var(--text-muted);margin-bottom:1rem">Detected from email address patterns (local part keywords and role-based addresses)</p>
        <div class="title-hints">
${roleRows}
        </div>
      </div>

      <div class="ai-card">
        <h3>Audience Sophistication</h3>
        <p style="font-size:0.82rem;color:var(--text-muted);margin-bottom:1.25rem">Behavioral signals indicating a technically advanced, security-conscious readership</p>
${sophMeters}
        <div style="margin-top:1.25rem;padding-top:1rem;border-top:1px solid rgba(71,85,105,0.4)">
${orgDepthRows}
        </div>
      </div>
    </div>

    <div class="sponsor-callout">
      <p><strong>What this means for sponsors:</strong> ${esc(title)} reaches verified practitioners and decision-makers at the companies that buy DevOps, cloud, and platform engineering tools. Over <strong>${profPct.toFixed(0)}%</strong> of subscribers use professional or custom domains &mdash; far above newsletter norms &mdash; and the corporate roster spans the entire CNCF ecosystem plus major financial services, consulting, and government.</p>
      <p>Email address patterns reveal subscribers who self-identify as <strong>${ext.roleSignals.slice(0, 6).map((r) => r.label).join(", ")}</strong> professionals. Combined with readership at ${multiOrgCount} multi-subscriber organizations, this audience offers direct reach to the people who evaluate, procure, and operate infrastructure tooling.</p>
    </div>
  </div>`;
}

function renderInsights(
  analysis: SubscriberAnalysis,
  ext: ExtendedMetrics,
  total: number
): string {
  const topConsumer = analysis.categories.consumer[0];
  const topCorp = ext.consolidatedCorporate[0];
  const secondCorp = ext.consolidatedCorporate[1];
  const customPct = ext.sophistication.find((s) => s.label === "Professional domains")?.pct ?? 0;
  const govCount = analysis.categories.government.length;
  const eduCount = analysis.categories.education.length;
  const rssCount = catSubscriberCount(analysis.categories.rssReaders);

  const items: string[] = [];

  if (topConsumer) {
    items.push(
      `<strong>${esc(domainToCompanyName(topConsumer.domain))} dominates</strong> with ${num(topConsumer.count)} subscribers (${pct(topConsumer.count, total)}% of all subscribers), making it the single largest email provider by a massive margin.`
    );
  }

  if (topCorp && secondCorp) {
    const ratio = (topCorp.count / secondCorp.count).toFixed(0);
    items.push(
      `<strong>${esc(domainToCompanyName(topCorp.domain))} leads corporate readership</strong> at ${topCorp.count} subscribers &mdash; ${ratio}x the next closest (${esc(domainToCompanyName(secondCorp.domain))} at ${secondCorp.count}).`
    );
  }

  items.push(
    `The corporate roster reads like a <strong>CNCF landscape map</strong>: ${ext.verticals.slice(0, 3).map((v) => v.companies.slice(0, 4).join(", ")).join(", ")} &mdash; the full cloud-native observability and delivery stack.`
  );

  items.push(
    `<strong>${customPct.toFixed(0)}% use personal/custom domains</strong>, which is significantly higher than typical newsletters and reflects the technical sophistication of the audience.`
  );

  if (govCount > 0) {
    const govDomains = analysis.categories.government.slice(0, 6).map((e) => esc(e.domain));
    items.push(
      `Government reach spans <strong>${govCount} domains</strong> including ${govDomains.join(", ")} &mdash; small but geographically diverse.`
    );
  }

  if (eduCount > 0) {
    const topEdu = analysis.categories.education.slice(0, 6).map((e) => esc(e.domain));
    items.push(
      `Education includes <strong>${eduCount} domains</strong> from institutions like ${topEdu.join(", ")}.`
    );
  }

  items.push(
    `<strong>${num(rssCount)} subscribers (${pct(rssCount, total)}%)</strong> route the newsletter through RSS bridges &mdash; a healthy number for an email-first publication.`
  );

  if (ext.roleSignals.length > 0) {
    items.push(
      `The <strong>&ldquo;${esc(ext.roleSignals[0].label)}&rdquo;</strong> keyword appears in ${ext.roleSignals[0].count} subscriber addresses, confirming the audience self-identifies with the practice the newsletter covers.`
    );
  }

  const lis = items.map((item) => `        <li>${item}</li>`).join("\n");

  return `  <div class="section">
    <div class="section-header"><h2>Key Insights</h2></div>
    <div class="insights">
      <ul>
${lis}
      </ul>
    </div>
  </div>`;
}

// ── Main export ──────────────────────────────────────────────────────────────

export function formatHtmlReport(
  analysis: SubscriberAnalysis,
  csvPath: string,
  title = "Subscriber Analysis"
): string {
  const total = analysis.summary.totalSubscribers;
  const ext = computeExtended(analysis, csvPath);

  const maxCatCount = Math.max(...Object.values(ext.catCounts));
  const date = new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<style>
${CSS}
</style>
</head>
<body>
<div class="container">

  <div class="header">
    <h1>${esc(title)}</h1>
    <div class="subtitle">Domain intelligence from ${num(total)} newsletter subscribers</div>
    <div class="date">Report generated ${date}</div>
  </div>

  <div class="stats-grid">
    <div class="stat-card primary">
      <div class="value">${num(total)}</div>
      <div class="label">Total Subscribers</div>
    </div>
    <div class="stat-card secondary">
      <div class="value">${num(analysis.summary.uniqueDomains)}</div>
      <div class="label">Unique Domains</div>
    </div>
    <div class="stat-card green">
      <div class="value">${num(ext.consolidatedCorporate.length)}</div>
      <div class="label">Corporate Domains</div>
    </div>
    <div class="stat-card amber">
      <div class="value">${num(analysis.notableEmails.length)}</div>
      <div class="label">Notable Subscribers</div>
    </div>
  </div>

${renderDonut(ext.catCounts, total)}

${renderCategoryBars(ext.catCounts, total, maxCatCount)}

${renderCorporateTable(ext.consolidatedCorporate)}

${renderGovEdu(analysis.categories.government, analysis.categories.education)}

${renderRssTable(analysis.categories.rssReaders, total)}

${renderAudienceIntelligence(ext, total, title)}

${renderInsights(analysis, ext, total)}

  <div class="footer">
    Generated by subscriber-analyzer &middot; Data from ${esc(analysis.summary.detectedFormat)} export &middot; No individual email addresses disclosed
  </div>

</div>
</body>
</html>`;
}
