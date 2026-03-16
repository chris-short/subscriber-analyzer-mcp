/**
 * Domain and email categorisation helpers.
 * Add/remove entries freely — these sets drive all classification logic.
 */

export const CONSUMER_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "hotmail.com", "hotmail.co.uk", "hotmail.fr",
  "outlook.com", "outlook.fr", "live.com", "msn.com", "windowslive.com",
  "yahoo.com", "yahoo.co.uk", "yahoo.fr", "yahoo.de", "yahoo.gr", "ymail.com",
  "icloud.com", "me.com", "mac.com",
  "protonmail.com", "proton.me", "pm.me",
  "hey.com", "fastmail.com", "mailbox.org", "posteo.de",
  "gmx.com", "gmx.de", "gmx.net", "web.de",
  "aol.com", "comcast.net", "usa.net",
  "yandex.ru", "ya.ru", "mail.ru", "ukr.net", "qq.com",
  "seznam.cz",
]);

/** Services that convert newsletters → RSS feeds or aggregate inboxes */
export const RSS_READER_DOMAINS = new Set([
  "kill-the-newsletter.com",
  "newsletters.feedbin.com",
  "feedb.in",
  "inoreader.com",
  "newsletters.newsblur.com",
  "stoopinbox.com",
  "stoop.email",
  "feedly.email",
  "instapaper.com",
  "emails2rss.appspotmail.com",
]);

/** Known notable/recognisable tech-industry companies */
export const NOTABLE_ORG_KEYWORDS = [
  "redhat", "microsoft", "amazon", "google", "gitlab", "github",
  "vmware", "cisco", "oracle", "intel", "netflix", "twitter", "meta",
  "linkedin", "pagerduty", "datadog", "elastic", "hashicorp", "splunk",
  "apple", "ibm", "stackrox", "sonatype", "launchdarkly", "honeycomb",
  "jfrog", "newrelic", "gartner", "thoughtworks", "booking",
  "hpe", "netapp", "aquasec", "weave", "teleport",
];

/** Email local-part fragments that suggest a job title or role */
export const TITLE_KEYWORDS = [
  "cto", "ceo", "ciso", "coo", "cfo",
  "vp.eng", "vp.tech", "vp.engineering",
  "director", "architect",
  "sre", "devops",
  "admin",
];

/**
 * Returns true if a domain looks like a government domain.
 * Handles .gov, .mil, and country-specific patterns (gov.uk, gov.bc.ca, etc.)
 */
export function isGovernmentDomain(domain: string): boolean {
  return (
    domain.endsWith(".gov") ||
    domain.endsWith(".mil") ||
    /\.gov\.[a-z]{2,}$/.test(domain) || // e.g. gov.uk, gov.au
    /\.[a-z]{2}\.gov$/.test(domain)      // e.g. doj.ca.gov
  );
}

/** Returns true if a domain looks like an educational institution */
export function isEducationDomain(domain: string): boolean {
  return (
    domain.endsWith(".edu") ||
    domain.endsWith(".ac.uk") ||
    domain.endsWith(".edu.au") ||
    /\.ac\.[a-z]{2}$/.test(domain)
  );
}

/** Returns true if a domain is a known consumer/personal mail provider */
export function isConsumerDomain(domain: string): boolean {
  return CONSUMER_DOMAINS.has(domain);
}

/** Returns true if a domain is a newsletter aggregator / RSS bridge */
export function isRssReaderDomain(domain: string): boolean {
  return RSS_READER_DOMAINS.has(domain);
}

/**
 * Detect the email column in a parsed CSV row.
 * Prefers the literal "email" column (Buttondown format), then falls back
 * to the first column whose value contains "@".
 */
export function detectEmailColumn(
  headers: string[],
  sampleRow: Record<string, string>
): string | null {
  // Buttondown (and most newsletter platforms) use "email" directly
  if (headers.includes("email")) return "email";

  // Fallback: find the first column whose sample value looks like an email
  for (const h of headers) {
    if (sampleRow[h]?.includes("@")) return h;
  }
  return null;
}

/** Detect whether this looks like a Buttondown CSV export */
export function isButtondownFormat(headers: string[]): boolean {
  const buttondownFields = ["id", "secondary_id", "email", "subscriber_type", "creation_date"];
  const matches = buttondownFields.filter((f) => headers.includes(f));
  return matches.length >= 3;
}

// ── Extended classification data (used by HTML report) ──────────────────────

/**
 * Domains that should be consolidated under a parent domain.
 * Key = subdomain, Value = canonical parent domain.
 */
export const DOMAIN_CONSOLIDATION: Record<string, string> = {
  "us.ibm.com": "ibm.com",
  "in.ibm.com": "ibm.com",
  "de.ibm.com": "ibm.com",
  "th.ibm.com": "ibm.com",
  "il.ibm.com": "ibm.com",
  "uk.ibm.com": "ibm.com",
  "au.ibm.com": "ibm.com",
  "jp.ibm.com": "ibm.com",
  "cn.ibm.com": "ibm.com",
  "br.ibm.com": "ibm.com",
  "fr.ibm.com": "ibm.com",
  "ca.ibm.com": "ibm.com",
};

/**
 * Domains classified as "corporate" by the 2+ subscriber heuristic
 * that are actually personal email services, not companies.
 */
export const NON_CORPORATE_DOMAINS = new Set([
  "iki.fi",        // Finnish personal email forwarding
  "linux.com",     // Linux Foundation personal email program
  "pobox.com",     // Personal mail forwarding service
  "runbox.com",    // Personal email service
  "lavabit.com",   // Personal email service
]);

/** Industry vertical definitions — keyword fragments matched against domains */
export const INDUSTRY_VERTICALS: Record<string, string[]> = {
  "Cloud & Infrastructure": [
    "redhat", "microsoft", "amazon", "google", "oracle", "vmware", "hpe",
    "ibm", "cisco", "dell", "apple", "netapp", "citrix", "swisscom", "intel",
  ],
  "Developer Tools & Platforms": [
    "gitlab", "github", "hashicorp", "launchdarkly", "jfrog", "sonatype",
    "split", "reactiveops", "pivotal", "weave", "eficode", "crunchydata",
    "contino",
  ],
  "DevOps & Observability": [
    "stackrox", "datadoghq", "logz", "pagerduty", "sensu", "newrelic",
    "elastic", "honeycomb", "sumologic", "gremlin", "splunk",
  ],
  "Financial Services": [
    "capitalone", "anz.com", "fiserv", "booking", "rbc.com", "refinitiv",
    "factset", "marketaxess", "monzo", "central1",
  ],
  "Consulting & Analyst Firms": [
    "thoughtworks", "capgemini", "gartner", "atos", "soprasteria",
    "endava", "infosys", "presidio", "bmc.com", "acm.org",
  ],
  "Security": [
    "aquasec", "stackrox",
  ],
};

/** Expanded role/title patterns for email local-part scanning */
export const ROLE_SIGNAL_PATTERNS: Array<{
  label: string;
  pattern: RegExp;
  exclude?: RegExp;
}> = [
  { label: "devops", pattern: /(^|[._\-])devops($|[._\-])/, exclude: /devopsish|devopsis|devopsweekly/ },
  { label: "dev", pattern: /(^|[._\-])dev($|[._\-])/ },
  { label: "tech", pattern: /(^|[._\-])tech($|[._\-])/ },
  { label: "eng", pattern: /(^|[._\-])(eng|engineer)($|[._\-])/ },
  { label: "admin", pattern: /(^|[._\-])(admin|sysadmin)($|[._\-])/ },
  { label: "ops", pattern: /(^|[._\-])ops($|[._\-])/ },
  { label: "sre", pattern: /(^|[._\-])sre($|[._\-])/ },
  { label: "infosec", pattern: /(^|[._\-])(infosec|appsec|secops|devsecops|security)($|[._\-])/ },
  { label: "ceo", pattern: /(^|[._\-])ceo($|[._\-])/ },
  { label: "cto", pattern: /(^|[._\-])cto($|[._\-])/ },
  { label: "ciso", pattern: /(^|[._\-])ciso($|[._\-])/ },
  { label: "cloud", pattern: /(^|[._\-])cloud($|[._\-])/ },
  { label: "architect", pattern: /(^|[._\-])architect($|[._\-])/ },
  { label: "consultant", pattern: /(^|[._\-])consult/ },
  { label: "platform", pattern: /(^|[._\-])platform($|[._\-])/ },
];

/** Privacy-conscious email providers (subset of consumer domains) */
export const PRIVACY_PROVIDER_DOMAINS = new Set([
  "protonmail.com", "proton.me", "pm.me",
  "hey.com", "fastmail.com", "mailbox.org", "posteo.de",
]);

/** Tech-forward TLD suffixes */
export const TECH_FORWARD_TLDS = [".io", ".dev", ".tech", ".cloud"];
