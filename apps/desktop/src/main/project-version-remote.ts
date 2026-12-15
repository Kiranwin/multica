import { createReadStream, createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseWithFallback } from "@multica/core/api/schema";
import {
  CreateProjectVersionResponseSchema,
  ListProjectVersionsResponseSchema,
  MissingProjectObjectsSchema,
  ProjectManifestSchema,
  type ProjectManifest,
  type ProjectVersion,
} from "@multica/core/api/schemas";

export class ProjectVersionRemote {
  constructor(
    private base: string,
    private project: string,
    private workspace: string,
    private token: string,
  ) {}

  private async request(route: string, init?: RequestInit & { duplex?: "half" }) {
    const response = await fetch(`${this.base}/api/projects/${this.project}/versions${route}`, {
      ...init,
      redirect: "error",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Workspace-Slug": this.workspace,
        ...init?.headers,
      },
    });
    if (!response.ok) throw new Error(`Project version request failed (${response.status})`);
    return response;
  }

  async latest() {
    const raw: unknown = await (await this.request("")).json();
    const list = parseWithFallback<{ versions: ProjectVersion[] } | null>(
      raw,
      ListProjectVersionsResponseSchema,
      null,
      { endpoint: "GET project versions" },
    );
    if (!list) throw new Error("Invalid project history");
    return list.versions[0]?.commit;
  }

  async prepare(manifest: ProjectManifest) {
    const response = await this.request("/prepare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(manifest),
    });
    const parsed = parseWithFallback<{ missing: string[] } | null>(
      await response.json(),
      MissingProjectObjectsSchema,
      null,
      { endpoint: "POST project version prepare" },
    );
    if (!parsed) throw new Error("Invalid upload request");
    return parsed.missing;
  }

  async upload(object: string, path: string, size: number) {
    const stream = createReadStream(path);
    try {
      await this.request(`/objects/${object}`, {
        method: "PUT",
        headers: { "Content-Length": String(size) },
        body: Readable.toWeb(stream) as ReadableStream<Uint8Array<ArrayBuffer>>,
        duplex: "half",
      });
    } finally {
      stream.destroy();
    }
  }

  async submit(manifest: ProjectManifest, base: string, operation: string, message: string) {
    const response = await this.request("", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...manifest, base, operation, message }),
    });
    const result = parseWithFallback(
      await response.json(),
      CreateProjectVersionResponseSchema,
      { commit: "" },
      { endpoint: "POST project version" },
    );
    if (!/^[a-f0-9]{40}$/.test(result.commit)) throw new Error("Missing commit confirmation");
    return result.commit;
  }

  async manifest(commit: string) {
    if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error("Invalid project version");
    const response = await this.request(`/${commit}`);
    const manifest = parseWithFallback<ProjectManifest | null>(
      await response.json(),
      ProjectManifestSchema,
      null,
      { endpoint: "GET project version manifest" },
    );
    if (!manifest) throw new Error("Invalid project manifest");
    return manifest;
  }

  async download(commit: string, entry: string, destination: string) {
    const response = await this.request(`/${commit}/files/${entry}`);
    if (!response.body) throw new Error("Missing project file");
    await pipeline(
      Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
      createWriteStream(destination, { flags: "wx", mode: 0o600 }),
    );
  }
}
