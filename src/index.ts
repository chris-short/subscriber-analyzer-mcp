#!/usr/bin/env node
/**
 * subscriber-analyzer MCP server
 *
 * Exposes three tools to any MCP-compatible client (Claude Desktop, etc.):
 *
 *   analyze_subscribers   – Full domain analysis of a subscriber CSV
 *   list_domains          – Filtered domain list by category
 *   find_notable_emails   – Notable emails (gov, edu, notable orgs, role hints)
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { analyzeSubscribers, formatReport } from "./analyzer.js";
import { formatHtmlReport } from "./html-report.js";
import { SubscriberAnalysis } from "./types.js";

// ── Tool definitions ──────────────────────────────────────────────────────────

const TOOLS: Tool[] = [
  {
    name: "analyze_subscribers",
    description:
      "Analyze a subscriber CSV file and return full domain statistics. " +
      "Auto-detects Buttondown export format but works with any CSV that has an email column. " +
      "Returns top domains, categorized breakdown (consumer, corporate, government, education, " +
      "RSS readers), and a list of notable email addresses.",
    inputSchema: {
      type: "object",
      properties: {
        csv_path: {
          type: "string",
          description: "Absolute path to the subscriber CSV file.",
        },
        top_n: {
          type: "number",
          description: "Number of top domains to return (default: 50).",
        },
        format: {
          type: "string",
          enum: ["json", "text", "html"],
          description: "Output format — 'json' (default), 'text' plain-text report, or 'html' styled sponsor report.",
        },
        title: {
          type: "string",
          description: "Report title (default: 'Subscriber Analysis'). Used in HTML format.",
        },
        output_path: {
          type: "string",
          description: "When format is 'html', write the report to this file path instead of returning inline.",
        },
      },
      required: ["csv_path"],
    },
  },
  {
    name: "list_domains",
    description:
      "Return domains filtered by category. Useful for drilling into a specific segment " +
      "after running analyze_subscribers.",
    inputSchema: {
      type: "object",
      properties: {
        csv_path: {
          type: "string",
          description: "Absolute path to the subscriber CSV file.",
        },
        category: {
          type: "string",
          enum: ["all", "consumer", "corporate", "government", "education", "rss_readers", "other"],
          description: "Which category of domains to return (default: 'all').",
        },
        min_count: {
          type: "number",
          description: "Only return domains with at least this many subscribers (default: 1).",
        },
      },
      required: ["csv_path"],
    },
  },
  {
    name: "find_notable_emails",
    description:
      "Return notable email addresses from a subscriber CSV: government, education, " +
      "recognizable tech-industry organizations, and addresses with role/title hints " +
      "(cto, ceo, sre, devops, architect, etc.).",
    inputSchema: {
      type: "object",
      properties: {
        csv_path: {
          type: "string",
          description: "Absolute path to the subscriber CSV file.",
        },
        category: {
          type: "string",
          enum: ["all", "government", "education", "notable-org", "role-title"],
          description: "Filter to a specific category (default: 'all').",
        },
      },
      required: ["csv_path"],
    },
  },
];

// ── Server setup ──────────────────────────────────────────────────────────────

const server = new Server(
  { name: "subscriber-analyzer", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

// List tools
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "analyze_subscribers": {
        const csvPath = String(args?.csv_path ?? "");
        const topN = Number(args?.top_n ?? 50);
        const fmt = String(args?.format ?? "json");
        const title = String(args?.title ?? "Subscriber Analysis");
        const outputPath = args?.output_path ? String(args.output_path) : undefined;

        const analysis = analyzeSubscribers({ csvPath, topN });

        if (fmt === "text") {
          return { content: [{ type: "text", text: formatReport(analysis) }] };
        }

        if (fmt === "html") {
          const html = formatHtmlReport(analysis, csvPath, title);

          if (outputPath) {
            const fs = await import("fs");
            fs.writeFileSync(outputPath, html, "utf8");
            return {
              content: [{ type: "text", text: `HTML report written to ${outputPath}` }],
            };
          }
          return { content: [{ type: "text", text: html }] };
        }

        return {
          content: [{ type: "text", text: JSON.stringify(analysis, null, 2) }],
        };
      }

      case "list_domains": {
        const csvPath = String(args?.csv_path ?? "");
        const category = String(args?.category ?? "all");
        const minCount = Number(args?.min_count ?? 1);

        const analysis = analyzeSubscribers({ csvPath });

        let entries =
          category === "all"
            ? analysis.topDomains
            : analysis.categories[categoryKey(category)] ?? [];

        entries = entries.filter((e) => e.count >= minCount);

        return {
          content: [{ type: "text", text: JSON.stringify(entries, null, 2) }],
        };
      }

      case "find_notable_emails": {
        const csvPath = String(args?.csv_path ?? "");
        const category = String(args?.category ?? "all");

        const analysis = analyzeSubscribers({ csvPath });

        const emails =
          category === "all"
            ? analysis.notableEmails
            : analysis.notableEmails.filter((e) => e.category === category);

        return {
          content: [{ type: "text", text: JSON.stringify(emails, null, 2) }],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text", text: `Error: ${message}` }],
      isError: true,
    };
  }
});

// ── Entry point ───────────────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // MCP servers communicate over stdio — do not write to stdout
  process.stderr.write("subscriber-analyzer MCP server running\n");
}

main().catch((err) => {
  process.stderr.write(`Fatal: ${err}\n`);
  process.exit(1);
});

// ── helpers ───────────────────────────────────────────────────────────────────

function categoryKey(
  cat: string
): keyof SubscriberAnalysis["categories"] {
  const map: Record<string, keyof SubscriberAnalysis["categories"]> = {
    consumer: "consumer",
    corporate: "corporate",
    government: "government",
    education: "education",
    rss_readers: "rssReaders",
    other: "other",
  };
  return map[cat] ?? "other";
}
