#!/usr/bin/env node

/**
 * Idea Basin MCP Server
 *
 * Exposes a running Idea Basin instance as MCP tools for Claude.
 * Set IDEA_BASIN_URL env var to point to your server (default: http://localhost:3500).
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as basin from "./basin-client.js";

const server = new McpServer({
  name: "idea-basin",
  version: "0.1.0",
});

// ─── Tool: search_knowledge ───

server.tool(
  "search_knowledge",
  "Search the knowledge base using semantic similarity. Returns ranked chunks with source info. Use this to find relevant information before creating new resources.",
  {
    query: z.string().describe("Natural language search query"),
    node_id: z
      .string()
      .uuid()
      .optional()
      .describe("Scope search to a specific node and its descendants"),
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .default(10)
      .describe("Max results to return (default 10)"),
  },
  async ({ query, node_id, limit }) => {
    const results = await basin.searchKnowledge(query, node_id, limit);

    if (results.length === 0) {
      return {
        content: [{ type: "text", text: "No results found." }],
      };
    }

    const formatted = results
      .map((r, i) => {
        const similarity = (r.similarity * 100).toFixed(1);
        const source = r.url || r.description || r.type;
        return [
          `### ${i + 1}. ${r.node_label} (${similarity}% match)`,
          `**Type:** ${r.type} | **Source:** ${source}`,
          `**Node:** ${r.node_id} | **Resource:** ${r.resource_id}`,
          "",
          r.content,
        ].join("\n");
      })
      .join("\n\n---\n\n");

    return {
      content: [{ type: "text", text: formatted }],
    };
  }
);

// ─── Tool: browse_nodes ───

server.tool(
  "browse_nodes",
  "Browse the knowledge graph structure. Returns the tree from a starting node (or root) with 3 levels of children. Use this to understand how knowledge is organized before searching or saving.",
  {
    node_id: z
      .string()
      .uuid()
      .optional()
      .describe(
        "Start from this node (omit for root). Well-known: root=00000000-0000-0000-0000-000000000001"
      ),
  },
  async ({ node_id }) => {
    const tree = node_id
      ? await basin.getNodeDeep(node_id)
      : await basin.getRootTree();

    const lines: string[] = [];

    function walk(node: basin.BasinNode, depth: number) {
      const indent = "  ".repeat(depth);
      const count = node.resource_count ?? 0;
      const desc = node.description ? ` — ${node.description}` : "";
      lines.push(
        `${indent}- **${node.label}** (${count} resources) [${node.id}]${desc}`
      );
      if (node.children) {
        for (const child of node.children) {
          walk(child, depth + 1);
        }
      }
    }

    walk(tree, 0);

    return {
      content: [{ type: "text", text: lines.join("\n") }],
    };
  }
);

// ─── Tool: get_node ───

server.tool(
  "get_node",
  "Get detailed information about a specific node including its children and all resources. Use this to inspect what's already stored in a particular area of the knowledge graph.",
  {
    node_id: z.string().uuid().describe("The node ID to inspect"),
  },
  async ({ node_id }) => {
    const node = await basin.getNode(node_id);
    const breadcrumb = await basin.getNodeTree(node_id);
    const path = breadcrumb.map((n) => n.label).join(" → ");

    const sections: string[] = [
      `# ${node.label}`,
      `**Path:** ${path}`,
      node.description ? `**Description:** ${node.description}` : "",
      `**ID:** ${node.id}`,
    ].filter(Boolean);

    if (node.children && node.children.length > 0) {
      sections.push(
        "",
        "## Children",
        ...node.children.map(
          (c) => `- **${c.label}** [${c.id}] (${c.resource_count ?? 0} resources)`
        )
      );
    }

    if (node.resources && node.resources.length > 0) {
      sections.push("", "## Resources");
      for (const r of node.resources) {
        const tags = r.tags?.length ? ` | Tags: ${r.tags.join(", ")}` : "";
        const source = r.url ? ` | ${r.url}` : "";
        sections.push(
          `- **${r.description || r.type}** (${r.type})${source}${tags}`,
          `  ID: ${r.id} | Created: ${r.created_at}`
        );
        if (r.content) {
          const preview =
            r.content.length > 300
              ? r.content.slice(0, 300) + "..."
              : r.content;
          sections.push(`  > ${preview.replace(/\n/g, "\n  > ")}`);
        }
      }
    }

    return {
      content: [{ type: "text", text: sections.join("\n") }],
    };
  }
);

// ─── Tool: save_resource ───

server.tool(
  "save_resource",
  "Save a new resource (note, research, link, code, idea) to a specific node in the knowledge graph. The content will be automatically chunked and embedded for future semantic search.",
  {
    node_id: z
      .string()
      .uuid()
      .describe(
        "Target node ID. Use browse_nodes first to find the right location."
      ),
    type: z
      .enum(["note", "research", "link", "code", "idea"])
      .describe("Resource type"),
    content: z
      .string()
      .describe("The content to save (markdown supported)"),
    description: z
      .string()
      .optional()
      .describe("Brief description / title for the resource"),
    why: z
      .string()
      .optional()
      .describe("Why this is being saved — context for future retrieval"),
    url: z
      .string()
      .url()
      .optional()
      .describe("Source URL if this came from the web"),
  },
  async ({ node_id, type, content, description, why, url }) => {
    const resource = await basin.createResource({
      node_id,
      type,
      content,
      url,
      why,
    });

    return {
      content: [
        {
          type: "text",
          text: [
            `Resource saved successfully.`,
            `**ID:** ${resource.id}`,
            `**Type:** ${resource.type}`,
            `**Status:** ${resource.status}`,
            `**Node:** ${node_id}`,
            resource.tags?.length
              ? `**Tags:** ${resource.tags.join(", ")}`
              : "",
            "",
            "The resource will be automatically chunked and embedded for semantic search.",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ],
    };
  }
);

// ─── Tool: fetch_and_save ───

server.tool(
  "fetch_and_save",
  "Fetch a URL, extract its content, and save it as a resource in the knowledge graph. The Basin server handles scraping (web pages, YouTube, GitHub, arXiv, PDFs) and automatic ingestion.",
  {
    url: z.string().url().describe("URL to fetch and save"),
    node_id: z
      .string()
      .uuid()
      .describe(
        "Target node ID. Use browse_nodes first to find the right location."
      ),
    why: z
      .string()
      .optional()
      .describe("Why this URL is being saved — context for future retrieval"),
  },
  async ({ url, node_id, why }) => {
    const resource = await basin.createResource({
      node_id,
      type: "link",
      url,
      why,
    });

    return {
      content: [
        {
          type: "text",
          text: [
            `URL saved and queued for ingestion.`,
            `**ID:** ${resource.id}`,
            `**URL:** ${url}`,
            `**Status:** ${resource.status}`,
            `**Node:** ${node_id}`,
            "",
            "The Basin server will scrape, chunk, and embed the content automatically.",
          ].join("\n"),
        },
      ],
    };
  }
);

// ─── Start ───

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Server is now running on stdio — never log to stdout
  process.stderr.write("Idea Basin MCP server started\n");
}

main().catch((err) => {
  process.stderr.write(`Fatal: ${err}\n`);
  process.exit(1);
});
