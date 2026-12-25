import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("Messages composer layout and Vox flow", () => {
  it("hides the floating ALOA FAB on the Messages route", () => {
    expect(read("src/components/aloa/AloaFAB.tsx")).toMatch(/if\s*\(view\s*===\s*['"]messaging['"]\)\s*return null/);
  });

  it("uses Vox as the sole message dictation mic and keeps text cleanup available", () => {
    const messages = read("src/components/MessagesView.tsx");
    const teamComposer = messages.slice(messages.indexOf("<AutoExpandingChatInput", messages.indexOf("teamVox")));
    const inboxComposer = messages.slice(messages.indexOf("<AutoExpandingChatInput", messages.indexOf("inboxVox")));

    expect(messages.match(/<VoxTrigger/g)).toHaveLength(2);
    expect(messages).not.toContain("showVoiceButton={true}");
    expect(messages).not.toContain("onVoiceRecorded=");
    expect(teamComposer).toContain("iconOnly");
    expect(inboxComposer).toContain("iconOnly");
    expect(messages).toContain("reformatAvailable={!!teamReplyText.trim()}");
    expect(messages).toContain("reformatAvailable={!!inboxReply.trim()}");
  });

  it("keeps attachments, text input, and send controls in a shrink-safe responsive row", () => {
    const input = read("src/components/ui/AutoExpandingChatInput.tsx");
    const messages = read("src/components/MessagesView.tsx");

    expect(input).toContain("flex items-end gap-2");
    expect(input).toContain("flex-1 min-w-0");
    expect(messages).toContain('textareaClassName="text-sm px-3 py-2"');
    expect(messages).toContain("p-2 sm:p-3 chat-input-dock");
  });
});
