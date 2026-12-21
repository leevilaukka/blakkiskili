// The Telegram "/" menus (publishCommandMenus): Finnish by default, so the bot's existing users see
// no change, English for English Telegram, and the Finnish-only list of an earlier version removed.

import { describe, expect, test } from "bun:test";
import { publishCommandMenus } from "../src/bot/index.ts";
import { commandMenus } from "../src/bot/commands.ts";
import { menuLocaleFor, PersonalMenus } from "../src/bot/personalmenus.ts";
import { testConfig } from "./helpers.ts";

describe("Telegram command menus", () => {
  test("Finnish by default, English and Swedish for their Telegram, the old Finnish-only list removed", async () => {
    const config = testConfig();
    const set: { commands: { command: string; description: string }[]; options: any }[] = [];
    const deleted: any[] = [];
    const api = {
      setMyCommands: async (commands: { command: string; description: string }[], options: any) => void set.push({ commands, options }),
      deleteMyCommands: async (options: any) => void deleted.push(options),
    };
    await publishCommandMenus({ api } as any, config);

    const fi = commandMenus(config, "fi");
    const en = commandMenus(config, "en");
    const sv = commandMenus(config, "sv");
    expect(set).toEqual([
      { commands: fi.private, options: { scope: { type: "all_private_chats" } } },
      { commands: fi.group, options: { scope: { type: "all_group_chats" } } },
      { commands: en.private, options: { scope: { type: "all_private_chats" }, language_code: "en" } },
      { commands: en.group, options: { scope: { type: "all_group_chats" }, language_code: "en" } },
      { commands: sv.private, options: { scope: { type: "all_private_chats" }, language_code: "sv" } },
      { commands: sv.group, options: { scope: { type: "all_group_chats" }, language_code: "sv" } },
    ]);
    expect(fi.private[0]!.description).not.toBe(en.private[0]!.description);
    expect(sv.private[0]!.description).not.toBe(en.private[0]!.description);
    expect(sv.private[0]!.description).not.toBe(fi.private[0]!.description);
    expect(deleted).toEqual([
      { scope: { type: "all_private_chats" }, language_code: "fi" },
      { scope: { type: "all_group_chats" }, language_code: "fi" },
    ]);
  });
});

describe("a person's own command menu", () => {
  function fake() {
    const calls: { method: string; options: any; locale?: string }[] = [];
    let failing = false;
    const config = testConfig();
    const fi = JSON.stringify(commandMenus(config, "fi").private);
    const api = {
      setMyCommands: async (commands: unknown, options: any) => {
        if (failing) throw new Error("Bad Gateway");
        calls.push({ method: "set", options, locale: JSON.stringify(commands) === fi ? "fi" : "en" });
        return true as const;
      },
      deleteMyCommands: async (options: any) => {
        if (failing) throw new Error("Bad Gateway");
        calls.push({ method: "delete", options });
        return true as const;
      },
    };
    const menus = new PersonalMenus(() => api as any, config);
    return { menus, calls, fail: (on: boolean) => (failing = on) };
  }
  const chat = { scope: { type: "chat", chat_id: 7 } };

  test("which language list Telegram shows by itself", () => {
    expect(menuLocaleFor("en")).toBe("en");
    expect(menuLocaleFor("en-GB")).toBe("en");
    expect(menuLocaleFor("fi")).toBe("fi");
    expect(menuLocaleFor("sv")).toBe("sv");
    expect(menuLocaleFor("sv-FI")).toBe("sv");
    expect(menuLocaleFor("de")).toBe("fi"); // Finnish is the default list
    expect(menuLocaleFor(undefined)).toBe("fi");
  });

  test("English chosen on Swedish Telegram gets the English list; nothing again until it changes", async () => {
    const { menus, calls } = fake();
    await menus.follow(7, "en", "sv");
    await menus.follow(7, "en", "sv");
    expect(calls).toEqual([{ method: "set", options: chat, locale: "en" }]);
  });

  test("a language chosen on the website is set at once and checked at the next update", async () => {
    const { menus, calls } = fake();
    await menus.follow(7, "fi", "fi"); // matches: the chat's own list removed once
    await menus.chosen(7, "en"); // on the site; Telegram is Finnish, so it stays
    await menus.follow(7, "en", "fi");
    await menus.chosen(7, "en"); // again, but Telegram turns out to be English: removed at the next update
    await menus.follow(7, "en", "en");
    expect(calls).toEqual([
      { method: "delete", options: chat },
      { method: "set", options: chat, locale: "en" },
      { method: "set", options: chat, locale: "en" },
      { method: "set", options: chat, locale: "en" },
      { method: "delete", options: chat },
    ]);
  });

  test("a call Telegram refused is tried again at the next update", async () => {
    const { menus, calls, fail } = fake();
    fail(true);
    await menus.follow(7, "fi", "en");
    fail(false);
    await menus.follow(7, "fi", "en");
    expect(calls).toEqual([{ method: "set", options: chat, locale: "fi" }]);
  });
});
