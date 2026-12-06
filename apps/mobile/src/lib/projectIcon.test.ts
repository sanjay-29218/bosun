import type { ProjectIconOverride } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveProjectChipIcon } from "./projectIcon";

const project = (title: string, projectIcon?: ProjectIconOverride) => ({
  title,
  workspaceRoot: `/work/${title}`,
  projectIcon,
});

describe("resolveProjectChipIcon", () => {
  const favicon = () => "https://env.example/favicon.png";
  it("shows the chat bubble for unknown threads, the no-project folder and bots' homes", () => {
    expect(resolveProjectChipIcon(null, { scratchWorkspaceRoot: "/scratch" }, favicon)).toBeNull();
    expect(
      resolveProjectChipIcon(
        project("scratch"),
        { scratchWorkspaceRoot: "/work/scratch" },
        favicon,
      ),
    ).toBeNull();
    expect(
      resolveProjectChipIcon(project("bot-ops"), { botHomesRoot: "/work" }, favicon),
    ).toBeNull();
  });

  it("prefers a custom icon over the favicon", () => {
    expect(
      resolveProjectChipIcon(
        project("t3code", { kind: "monogram", text: "Q7", color: "violet" }),
        null,
        favicon,
      ),
    ).toEqual({ kind: "monogram", text: "Q7", color: "violet" });
    expect(
      resolveProjectChipIcon(project("t3code", { kind: "emoji", emoji: "🚀" }), null, favicon),
    ).toEqual({ kind: "emoji", emoji: "🚀" });
    expect(
      resolveProjectChipIcon(
        project("lucide proj", { kind: "lucide", name: "rocket", color: "emerald" }),
        null,
        favicon,
      ),
    ).toEqual({ kind: "monogram", text: "LP", color: "emerald" });
  });
});
