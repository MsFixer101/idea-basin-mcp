/**
 * HTTP client for the Idea Basin API.
 * Talks to a running Idea Basin server (default localhost:3500).
 */

const DEFAULT_URL = "http://localhost:3500";

function getBaseUrl(): string {
  return process.env.IDEA_BASIN_URL || DEFAULT_URL;
}

async function request(path: string, options?: RequestInit): Promise<unknown> {
  const url = `${getBaseUrl()}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options?.headers,
    },
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Basin API ${res.status}: ${body || res.statusText}`);
  }

  return res.json();
}

// --- Nodes ---

export interface BasinNode {
  id: string;
  parent_id: string | null;
  label: string;
  description: string | null;
  color: string | null;
  children?: BasinNode[];
  resource_count?: number;
}

export interface BasinResource {
  id: string;
  node_id: string;
  url: string | null;
  type: string;
  description: string | null;
  why: string | null;
  content: string | null;
  status: string;
  tags: string[];
  created_at: string;
}

export interface SearchResult {
  content: string;
  similarity: number;
  node_label: string;
  node_id: string;
  type: string;
  url: string | null;
  description: string | null;
  resource_id: string;
}

export async function getRootTree(): Promise<BasinNode> {
  return request("/api/nodes/root") as Promise<BasinNode>;
}

export async function getNode(id: string): Promise<BasinNode & { resources?: BasinResource[] }> {
  const node = (await request(`/api/nodes/${id}`)) as BasinNode;
  const resources = (await request(`/api/nodes/${id}/resources`)) as BasinResource[];
  return { ...node, resources };
}

export async function getNodeDeep(id: string): Promise<BasinNode> {
  return request(`/api/nodes/${id}/deep`) as Promise<BasinNode>;
}

export async function getNodeTree(id: string): Promise<BasinNode[]> {
  return request(`/api/nodes/${id}/tree`) as Promise<BasinNode[]>;
}

export async function createNode(params: {
  parent_id: string;
  label: string;
  description?: string;
}): Promise<BasinNode> {
  return request("/api/nodes", {
    method: "POST",
    body: JSON.stringify(params),
  }) as Promise<BasinNode>;
}

// --- Resources ---

export async function createResource(params: {
  node_id: string;
  type: string;
  content?: string;
  url?: string;
  why?: string;
}): Promise<BasinResource> {
  return request("/api/resources", {
    method: "POST",
    body: JSON.stringify(params),
  }) as Promise<BasinResource>;
}

export async function getResource(id: string): Promise<BasinResource> {
  return request(`/api/resources/${id}`) as Promise<BasinResource>;
}

// --- Search ---

export async function searchKnowledge(
  query: string,
  nodeId?: string,
  limit: number = 10
): Promise<SearchResult[]> {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  if (nodeId) params.set("node", nodeId);
  return request(`/api/search?${params}`) as Promise<SearchResult[]>;
}

// --- Health ---

export async function checkHealth(): Promise<{ status: string }> {
  return request("/api/health") as Promise<{ status: string }>;
}
