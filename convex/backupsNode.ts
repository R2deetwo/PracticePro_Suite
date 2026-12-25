"use node";

import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { gzipSync } from "node:zlib";

/**
 * Node-runtime gzip compression + target upload for nightly backups.
 * Convex's V8 isolate lacks CompressionStream, so raw JSON exports grew
 * 5-10x larger and hit GitHub/Telegram size limits. Running compression in
 * Node via node:zlib produces real `.json.gz` archives.
 */
export const compressAndUploadBackup = internalAction({
  args: {
    jsonStr: v.string(),
    backupKeyBase: v.string(), // e.g. "2026-12-13/convex-backup-020000"
    github: v.optional(
      v.object({
        token: v.string(),
        owner: v.string(),
        repo: v.string(),
      })
    ),
    telegram: v.optional(
      v.object({
        botToken: v.string(),
        chatId: v.string(),
      })
    ),
  },
  handler: async (_ctx, args) => {
    const gzipped = gzipSync(Buffer.from(args.jsonStr, "utf-8"));
    const backupKey = `${args.backupKeyBase}.json.gz`;
    const compressedBytes = gzipped.byteLength;

    const results: {
      backupKey: string;
      compressedBytes: number;
      github?: { success: boolean; sha?: string; url?: string; error?: string };
      telegram?: { success: boolean; messageId?: string; error?: string };
    } = {
      backupKey,
      compressedBytes,
    };

    if (args.github) {
      try {
        const base64Content = gzipped.toString("base64");
        const url = `https://api.github.com/repos/${args.github.owner}/${args.github.repo}/contents/${backupKey}`;

        // Check if file already exists (avoid HTTP 422 missing sha on retry)
        let existingSha: string | undefined;
        try {
          const headRes = await fetch(url, {
            method: "GET",
            headers: {
              Authorization: `Bearer ${args.github.token}`,
              Accept: "application/vnd.github+json",
              "X-GitHub-Api-Version": "2022-11-28",
            },
          });
          if (headRes.ok) {
            const existing = await headRes.json();
            if (existing?.sha) existingSha = existing.sha;
          }
        } catch {
          // ignore preflight lookup failure
        }

        const response = await fetch(url, {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${args.github.token}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
            "X-GitHub-Api-Version": "2022-11-28",
          },
          body: JSON.stringify({
            message: `Nightly backup: ${backupKey}`,
            content: base64Content,
            ...(existingSha ? { sha: existingSha } : {}),
          }),
        });

        if (!response.ok) {
          const errText = await response.text();
          throw new Error(`GitHub upload failed (${response.status}): ${errText.slice(0, 300)}`);
        }

        const data = await response.json();
        results.github = {
          success: true,
          sha: data?.content?.sha || "",
          url: data?.content?.html_url || "",
        };
      } catch (err: any) {
        results.github = {
          success: false,
          error: String(err?.message || err),
        };
      }
    }

    if (args.telegram) {
      try {
        const formData = new FormData();
        formData.append("chat_id", args.telegram.chatId);
        const blob = new Blob([new Uint8Array(gzipped)], { type: "application/gzip" });
        formData.append("document", blob, backupKey);
        formData.append("caption", `PracticePro backup: ${backupKey}`);

        const response = await fetch(
          `https://api.telegram.org/bot${args.telegram.botToken}/sendDocument`,
          { method: "POST", body: formData }
        );

        if (!response.ok) {
          const errText = await response.text();
          throw new Error(`Telegram upload failed (${response.status}): ${errText.slice(0, 300)}`);
        }

        const data = await response.json();
        if (!data.ok) {
          throw new Error(`Telegram API error: ${data.description || "unknown"}`);
        }

        results.telegram = {
          success: true,
          messageId: String(data.result.message_id),
        };
      } catch (err: any) {
        results.telegram = {
          success: false,
          error: String(err?.message || err),
        };
      }
    }

    return results;
  },
});
