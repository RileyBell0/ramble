/**
 * The chats run: started, sent a message, paused, carried on, deleted. A chat is a process of its own (`src/run.ts`)
 * that this console starts and watches: one at a time, or, where harnesses share a chat, all of those together.
 *
 * A chat on live models spends money, so it is started or carried on only with the words that say what it will run
 * sent back exactly as this console says them now (`planOf`), which are made of the very config it runs on. One on the stand-in models is given an environment with
 * no key and no address in it but the stand-in's, so it can reach no one.
 */

import { appendFileSync, cpSync, existsSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import {
  CLAUDE_KEYS,
  CLAUDE_STEPS,
  type ClaudeStep,
  type Config,
  DEFAULTS,
  readConfig,
  SPEAKER_EFFORTS,
  THINKER_EFFORTS,
} from "../../src/config.ts";
import { removeContainers } from "../../src/container/container.ts";
import { embedderFault } from "../../src/driver/embed.ts";
import { isClaudeModel, openRouterFault } from "../../src/driver/openrouter.ts";
import { priceOf } from "../../src/driver/prices.ts";
import { stateReaderFault } from "../../src/driver/state-reader.ts";
import { isInside } from "../../src/lib/paths.ts";
import { DEEPSEEK, DEEPSEEK_BUILDS, deepSeekFor } from "../../src/models.ts";
import { nextNumber } from "../../src/shared/messages.ts";
import { storeIn } from "../../src/store/store.ts";
import type { Memories } from "./memory.ts";
import { configOf as configIn, type Note, Refused, type Runs, WRITTEN } from "./runs.ts";
import type { Choices, Plan, Settings } from "./types.ts";

const REPO = join(import.meta.dir, "..", "..");

export const CHOICES: Omit<Choices, "defaults" | "speaker"> = {
  claude: ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"],
  efforts: [...SPEAKER_EFFORTS],
  // (its reasoning has to be seen, since memory is made from it: none of OpenAI's or Claude's)
  thinkers: [...DEEPSEEK_BUILDS, "z-ai/glm-5.3", "z-ai/glm-5.3-flash", "qwen/qwen3.8-flash"],
  thinkerEfforts: [...THINKER_EFFORTS],
  notes: [...DEEPSEEK_BUILDS],
  others: ["openai/gpt-6-luna", DEEPSEEK, "z-ai/glm-5.3-flash", "qwen/qwen3.8-flash", "google/gemini-3.8-flash"],
};

/** What any chat is given of this console's environment: what Bun and Docker need, and nothing that names a service. */
const ANY = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "USER", "HARNESS_SANDBOX_IMAGE"];
const DOCKER = ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"];
/** And what one on live models is given besides. */
const LIVE = [
  "HARNESS_STATE_URL",
  "HARNESS_EMBED_URL",
  "HARNESS_CLAUDE_URL",
  "HARNESS_OPENROUTER_URL",
  "OPENROUTER_API_KEY",
];

type Going = { id: string; child: Bun.Subprocess; pausing: boolean };

export function createDrive(folder: string) {
  const going = new Map<string, Going>();
  const driving = (id: string): Going | null => going.get(id) ?? null;

  /** the rest needs the chats read, which need `driving` */
  const over = (runs: Runs, memories: Memories) => {
    /** the config a chat runs on, as it is written */
    const configOf = (id: string): Promise<Config> =>
      readConfig(runs.folderOf(id)).catch((error: unknown) => {
        throw new Refused(error instanceof Error ? error.message : String(error));
      });
    const settingsOf = async (id: string): Promise<Settings> => {
      const { folder, folders, withSpeaker, speaker, thinker, claude, others } = await configOf(id);
      return {
        ...{ folder, thinker, claude },
        folders: [...folders],
        speaker: withSpeaker ? speaker : null,
        others: others.model,
        standIn: runs.noteOf(id).standIn === true,
      };
    };
    /** the config as the settings have it: `had` with them in it, or a new chat's */
    const configFor = (
      { folder, folders, speaker, thinker, claude, others }: Settings,
      had: ConfigKept = NEW,
    ): ConfigKept => ({
      ...had,
      folder,
      folders,
      withSpeaker: speaker !== null,
      speaker: (speaker ?? had.speaker) as Config["speaker"], // cast: checked against the lists
      thinker: thinker as Config["thinker"], // cast: the same
      claude: claude as Config["claude"], // cast: the same
      others: { model: others },
    });

    /** a folder as typed -> its real place */
    const checked = (typed: string): string => {
      const given = typed.trim().replace(/^~(?=\/|$)/, homedir());
      const no = (why: string): never => {
        throw new Refused(`the folder ${given || "(none)"} ${why}`);
      };
      if (!isAbsolute(given) || !existsSync(given) || !statSync(given).isDirectory()) {
        return no("is not a folder on this machine: give its whole path");
      }
      const path = realpathSync(given);
      // (Docker reads a comma or a quote as part of how the folder is mounted, and a line break hides what is confirmed)
      if (/[,"\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(path)) {
        return no("has a character in its path that Docker would misread");
      }
      return isInside(path, folder) || isInside(folder, path)
        ? no("holds the chats' own records, or is among them")
        : path;
    };
    const checkedSettings = (given: Settings): Settings => {
      const folders = [given.folder, ...given.folders.filter((one) => one.trim() !== "")].map(checked);
      if (new Set(folders).size < folders.length) {
        throw new Refused("a folder is named twice");
      }
      if (new Set(folders.map((one) => basename(one))).size < folders.length) {
        throw new Refused("two folders have the same name, and the thinker is given each by its name");
      }
      const { speaker, thinker, claude } = given;
      for (const model of [given.others, thinker.model]) {
        if (!/^[\w.-]+\/[\w.:-]+$/.test(model) || isClaudeModel(model)) {
          throw new Refused(`${model} is not a model asked through OpenRouter`);
        }
      }
      if (thinker.model.startsWith("openai/") || !CHOICES.thinkerEfforts.includes(thinker.effort)) {
        throw new Refused("the thinker's model has to show its reasoning, and its effort is chosen from the list");
      }
      for (const [name, on] of [
        ["speaker", speaker] as const,
        ...CLAUDE_STEPS.map((one) => [one, claude[one]] as const),
      ]) {
        if (on !== null && !(priceOf(on.model) !== undefined && CHOICES.efforts.includes(on.effort))) {
          // (a chat may be on one no longer offered)
          throw new Refused(`the ${name}'s model and effort are chosen from the lists`);
        }
      }
      return { ...given, folder: folders[0] ?? "", folders: folders.slice(1) };
    };

    /** a new chat's config, and whether its models are stand-ins. One begun from a copy of another's memory works in the
     * folder that chat did, which its memory is of, and on the same kind of models, which made it. */
    async function newConfig(given: Settings, from: string | null): Promise<{ config: ConfigKept; standIn: boolean }> {
      if (from === null) {
        return { config: configFor(checkedSettings(given)), standIn: given.standIn };
      }
      const had = await configOf(from);
      const settings = checkedSettings({ ...given, folder: had.folder });
      return { config: configFor(settings, { ...had, shared: null }), standIn: runs.noteOf(from).standIn === true };
    }

    /** what a chat would run on, in words. `from`: the chat whose memory a new one begins with a copy of */
    async function planned(
      config: ConfigKept,
      standIn: boolean,
      chat: string | null,
      from: string | null = null,
    ): Promise<Plan> {
      const reach = [config.folder, ...config.folders].join(", ");
      const memory = from === null ? "" : `, with a copy of the memory of “${runs.nameOf(from)}”,`;
      const what = chat === null ? `Start a new chat${memory}` : "Carry on this chat";
      if (standIn) {
        return { words: `${what} on the stand-in models, in ${reach}. Nothing is spent.`, fault: null };
      }
      const on = (name: string, { model, effort }: { model: string; effort: string }) =>
        `${name} on ${model} at ${effort}`;
      const claude = Object.entries(config.claude).flatMap(([step, one]) => (one === null ? [] : [on(step, one)]));
      const parts = [
        on("the thinker", config.thinker),
        config.withSpeaker
          ? `${on("the speaker", config.speaker)}${config.speaker.onPlan ? " through Claude Code, on your plan's limits" : ""}`
          : "no speaker",
        ...claude,
        `learning's note-taking and filing on ${deepSeekFor(config.thinker.model)}`,
        `everything else on ${config.others.model}`,
      ];
      const spent = chat === null ? "" : ` It has spent $${runs.chat(chat).usd.toFixed(2)} on OpenRouter so far.`;
      const words = `${what} on live models: ${parts.join(", ")}. The thinker can read and change ${reach}. It spends money, with no limit.${spent}`;
      const onKey = claude.length > 0 || (config.withSpeaker && !config.speaker.onPlan);
      const noKey = onKey && !process.env.ANTHROPIC_API_KEY?.trim();
      const faults = await Promise.all([embedderFault(), stateReaderFault(), openRouterFault()]);
      const fault = [noKey ? "ANTHROPIC_API_KEY is not set where this console was started" : null, ...faults]
        .filter((one) => one !== null)
        .join("; ");
      return { words, fault: fault || null };
    }
    /** the chat and every one whose harness it is shared with: they are carried on and paused together */
    const together = (id: string): string[] => [id, ...(runs.sharedOf(id)?.with ?? []).map((one) => one.id)];
    const stopped = (id: string): string[] => together(id).filter((one) => runs.chat(one).state !== "going");

    /** what carrying a chat on would run: it, and each it is shared with that is not going */
    const plannedOn = async (chat: string): Promise<Plan> => {
      const plans = await Promise.all(
        stopped(chat).map(async (id) => {
          const plan = await planned(await configOf(id), runs.noteOf(id).standIn === true, id);
          const { shared } = runs.chat(id);
          return shared === null ? plan : { ...plan, words: `${shared.name}: ${plan.words}` };
        }),
      );
      return {
        words: plans.map((one) => one.words).join("\n\n"),
        fault: plans.find((one) => one.fault !== null)?.fault ?? null,
      };
    };
    const planOf = async (given: Settings, chat: string | null, from: string | null): Promise<Plan> => {
      if (chat !== null) {
        return plannedOn(chat);
      }
      const { config, standIn } = await newConfig(given, from);
      return planned(config, standIn, null, from);
    };

    /** `beside`: the chats that may be going as it starts, being shared with it */
    const refuseWhileGoing = (beside: readonly string[] = []): void => {
      const other = [...going.keys()].find((one) => !beside.includes(one));
      if (other !== undefined) {
        throw new Refused(`another chat is going (${runs.chat(other).name}): pause it first`);
      }
    };
    const refuseUnlessConfirmed = (plan: Plan, confirmed: string): void => {
      if (plan.fault !== null) {
        throw new Refused(plan.fault);
      }
      if (plan.words !== confirmed) {
        throw new Refused("what it would run has changed since it was confirmed: read it again");
      }
    };

    /** one chat started, carried on, changed or deleted at a time: each looks first, and then does */
    let busy = false;
    const alone = async <T>(work: () => Promise<T>): Promise<T> => {
      if (busy) {
        throw new Refused("a chat is being started, changed or deleted: try again in a moment");
      }
      busy = true;
      try {
        return await work();
      } finally {
        busy = false;
      }
    };

    async function launch(id: string, standIn: boolean): Promise<void> {
      const run = runs.folderOf(id);
      const services = standIn ? await standInEnv() : pick(LIVE);
      refuseWhileGoing(together(id));
      const log = Bun.file(join(run, "process.log")).writer();
      // (no `.env` file is read: it could name a real service to a chat on the stand-ins)
      const child = Bun.spawn([process.execPath, "--no-env-file", join(REPO, "src", "run.ts"), run], {
        cwd: REPO,
        env: { ...pick([...ANY, ...DOCKER]), ...services, HARNESS_RUN_STARTER: String(process.pid) },
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
      });
      const it: Going = { id, child, pausing: false };
      going.set(id, it);
      const keep = async (): Promise<void> => {
        for await (const chunk of child.stderr) {
          log.write(chunk);
          log.flush();
        }
        log.end();
      };
      void keep();
      void child.exited.then(() => {
        going.delete(id);
      });
    }

    /** a person's message, a line added to the chat's own file: a chat going takes it, another when it is carried on.
     * `to`: the message of the chat it replies to */
    const say = (id: string, from: string, text: string, to: string | null = null): void => {
      const name = from.trim();
      const shared = runs.sharedOf(id);
      const harnesses = [shared?.name, ...(shared?.with ?? []).map((one) => one.name)];
      if (harnesses.some((one) => one?.toLowerCase() === name.toLowerCase())) {
        throw new Refused(`${name} is a harness in this chat: choose another name to send under`);
      }
      if (name === "" || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name) || ["speaker", "thinker"].includes(name.toLowerCase())) {
        throw new Refused("choose another name to send under");
      }
      if (text.trim() === "") {
        throw new Refused("the message is empty");
      }
      const on = to === null ? null : runs.messages(id).find((one) => one.id === to && one.in === "chat");
      if (on === undefined || (on !== null && !on.cid)) {
        throw new Refused("the message replied to is not one the chat has taken yet");
      }
      // (in a shared chat the numbers of what people say are this console's to give, so each harness has the same)
      const numbers = configIn(runs.folderOf(id)).shared?.numbers;
      const highest = Math.max(...together(id).map(runs.highest));
      const line = {
        ...(numbers === undefined ? {} : { cid: `C${nextNumber(highest, { ...numbers, place: 0 })}` }),
        ...{ id: crypto.randomUUID(), from: name, at: Date.now() / 1000, kind: "message", text },
        ...(on === null ? {} : { to: on.id }),
      };
      // (each harness in the chat finds the number it has for what this replies to)
      for (const one of together(id)) {
        appendFileSync(join(runs.folderOf(one), "chat.jsonl"), `${JSON.stringify(line)}\n`);
      }
    };
    const note = (id: string, change: Note): void =>
      writeFileSync(join(folder, id, "chat.json"), `${JSON.stringify({ ...runs.noteOf(id), ...change })}\n`);
    /** waits until its process can be signalled: one that has not opened its log yet would end at the signal */
    async function listening(it: Going): Promise<void> {
      while (it.child.exitCode === null && !runs.opened(it.id, it.child.pid)) {
        await Bun.sleep(50);
      }
    }
    async function pauseOne(it: Going): Promise<void> {
      it.pausing = true;
      try {
        await listening(it);
        it.child.kill("SIGTERM");
      } catch (error) {
        it.pausing = false;
        throw error;
      }
    }

    /** these harnesses, and no others, share a chat: written in the config of each */
    async function shareAmong(all: readonly { id: string; name: string }[]): Promise<void> {
      // (a share of the numbers each, and one for what people say, past all that any has used)
      const from = Math.max(...all.map((one) => runs.highest(one.id))) + 1;
      for (const [n, { id, name }] of all.entries()) {
        const numbers = { from, step: all.length + 1, place: n + 1 };
        const others = all.filter((one) => one.id !== id);
        const shared =
          others.length === 0
            ? null
            : { name, numbers, with: others.map((one) => ({ name: one.name, run: runs.folderOf(one.id) })) };
        writeFileSync(join(runs.folderOf(id), "config.toml"), configText({ ...(await configOf(id)), shared }));
      }
    }
    async function leave(id: string): Promise<void> {
      const { with: others = [] } = runs.sharedOf(id) ?? {};
      for (const one of together(id)) {
        notGoing(one, "changing who shares its chat");
      }
      const [first, ...rest] = others;
      await shareAmong([{ id, name: "" }]);
      if (first !== undefined) {
        await shareAmong([first, ...rest]);
      }
    }
    const notGoing = (id: string, what: string): void => {
      if (runs.chat(id).state === "going") {
        throw new Refused(`it is going: pause it before ${what}`);
      }
    };

    return {
      driving,
      settingsOf,
      planOf,
      say,
      rename: (id: string, name: string): void => note(id, { name: name.trim() || undefined } as Note), // cast: undefined takes the name out

      pin: (id: string, pinned: boolean): void => note(id, { pinned }),

      /** `memory`: the chat whose memory it begins with a copy of (null: none) */
      start: (given: Settings, memory: string | null, from: string, text: string, confirmed: string): Promise<string> =>
        alone(async () => {
          const { config, standIn } = await newConfig(given, memory);
          refuseWhileGoing();
          refuseUnlessConfirmed(await planned(config, standIn, null, memory), confirmed);
          const id = new Date().toISOString().replace(/[:.]/g, "-");
          const run = join(folder, id, "run");
          mkdirSync(run, { recursive: true });
          try {
            writeFileSync(join(run, "config.toml"), configText(config));
            note(id, memory === null ? { standIn } : { standIn, from: memory });
            if (memory !== null) {
              mkdirSync(join(run, "memory"));
              memories.copyTo(memory, storeIn(run));
              writeFileSync(join(folder, id, WRITTEN), JSON.stringify([...runs.written(memory)]));
              // (its notes come with it, since the memory is of them by where they are)
              for (const notes of ["thinker/notes", "speaker/notes", "collab"]) {
                if (existsSync(join(runs.folderOf(memory), notes))) {
                  cpSync(join(runs.folderOf(memory), notes), join(run, notes), { recursive: true });
                }
              }
            }
            say(id, from, text);
            await launch(id, standIn);
          } catch (error) {
            rmSync(join(folder, id), { recursive: true });
            throw error;
          }
          return id;
        }),

      carryOn: (id: string, confirmed: string): Promise<void> =>
        alone(async () => {
          notGoing(id, "carrying it on");
          refuseWhileGoing(together(id));
          refuseUnlessConfirmed(await plannedOn(id), confirmed);
          for (const one of stopped(id)) {
            // (written out whole, so that it runs on just what was confirmed, whatever a default has become since)
            writeFileSync(join(runs.folderOf(one), "config.toml"), configText(await configOf(one)));
            await launch(one, runs.noteOf(one).standIn === true);
          }
        }),

      /** the settings it is carried on with. Its folder, and whether its models are live, stay as they were: its memory
       * is of the one, and was made by the other. */
      change: (id: string, given: Settings): Promise<void> =>
        alone(async () => {
          notGoing(id, "changing its settings");
          const had = await configOf(id);
          const settings = checkedSettings({ ...given, folder: had.folder });
          writeFileSync(join(runs.folderOf(id), "config.toml"), configText(configFor(settings, had)));
        }),

      /** The chat shared with another's harness, which is alone in its own: from here on what is said in either is said in
       * both. `name`, `theirName`: what each harness is called there. */
      share: (id: string, name: string, other: string, theirName: string): Promise<void> =>
        alone(async () => {
          const had = runs.sharedOf(id);
          const names = [had?.name ?? name.trim(), theirName.trim()];
          for (const one of [...together(id), other]) {
            notGoing(one, "sharing its chat");
          }
          if (together(id).includes(other)) {
            throw new Refused("it is in this chat already");
          }
          if (runs.sharedOf(other) !== null) {
            throw new Refused("that harness shares a chat already: take it out of that one first");
          }
          if ((runs.noteOf(id).standIn === true) !== (runs.noteOf(other).standIn === true)) {
            throw new Refused("one is on live models and the other on the stand-ins");
          }
          const all = [...names, ...(had?.with ?? []).map((one) => one.name)].map((one) => one.toLowerCase());
          if (
            all.some(
              (one) => one === "" || /["\\\p{Cc}\p{Zl}\p{Zp}]/u.test(one) || ["speaker", "thinker"].includes(one),
            )
          ) {
            throw new Refused("give each harness a name, in plain letters, that is not speaker or thinker");
          }
          if (new Set(all).size < all.length) {
            throw new Refused("two in the chat would have the same name");
          }
          const [mine = "", theirs = ""] = names;
          await shareAmong([{ id, name: mine }, ...(had?.with ?? []), { id: other, name: theirs }]);
        }),

      /** its harness taken out of the chat it shares: each goes on by itself */
      unshare: (id: string): Promise<void> => alone(() => leave(id)),

      async pause(id: string): Promise<void> {
        const ours = together(id).flatMap((one) => driving(one) ?? []);
        if (ours.length === 0) {
          throw new Refused("it is not going from here");
        }
        await Promise.all(ours.map(pauseOne));
      },

      /** its thinker is to be given a new view of memory, at its next step */
      async newView(id: string): Promise<void> {
        const it = driving(id);
        if (it === null || it.pausing) {
          throw new Refused("it is not going from here");
        }
        await listening(it);
        it.child.kill("SIGUSR2");
      },

      /** the chat deleted, whole: its folder, its memory and its containers */
      remove: (id: string): Promise<void> =>
        alone(async () => {
          notGoing(id, "deleting it");
          await leave(id);
          const { failed } = await removeContainers(runs.folderOf(id));
          if (failed !== null) {
            throw new Refused(`its containers could not be removed, so nothing was deleted: ${failed}`);
          }
          rmSync(join(folder, id), { recursive: true });
        }),

      /** the console stopping: each chat going is paused, and waited for */
      async stop(): Promise<void> {
        await Promise.all(
          [...going.values()].map(async (it) => {
            await pauseOne(it);
            await it.child.exited;
          }),
        );
      },
    };
  };
  return { driving, over };
}

export type Drive = ReturnType<ReturnType<typeof createDrive>["over"]>;

/** The Mac's own dialog for choosing a folder, brought to the front -> the folder's path (null: none was chosen). */
export async function chooseFolder(): Promise<string | null> {
  const script = `const app = Application.currentApplication();
    app.includeStandardAdditions = true;
    app.activate();
    try { app.chooseFolder({ withPrompt: "Choose a folder" }).toString(); }
    catch (e) { if (e.errorNumber !== -128) throw e; ""; }`;
  const child = Bun.spawn(["/usr/bin/osascript", "-l", "JavaScript", "-e", script], { stdout: "pipe", stderr: "pipe" });
  const [path, fault, code] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  if (code !== 0) {
    throw new Refused(`the folder dialog could not be opened, so type the path: ${fault.trim()}`);
  }
  // (osascript ends what it says with one line break; a folder's name may have others)
  return path.replace(/\n$/, "").replace(/(.)\/$/, "$1") || null;
}

const pick = (names: readonly string[]): Record<string, string> =>
  Object.fromEntries(names.flatMap((name) => (process.env[name]?.trim() ? [[name, process.env[name] ?? ""]] : [])));

/** What a chat's `config.toml` is written from: all that a run reads of it. */
type ConfigKept = Config;
const NEW: ConfigKept = {
  ...DEFAULTS,
  folder: "",
  folders: [],
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  withSpeaker: false,
  memory: { smallLooks: true },
  shared: null,
};

/** A chat's `config.toml`, with nothing left to a default (`src/config.ts` reads it). */
function configText(config: ConfigKept): string {
  const line = (key: string, value: unknown): string => `${key} = ${JSON.stringify(value)}`;
  const model = (table: string, { model, effort }: { model: string; effort: string }): string[] => [
    `[${table}]`,
    line("model", model),
    line("effort", effort),
  ];
  const steps = Object.entries(config.claude) as [ClaudeStep, Config["claude"][ClaudeStep]][]; // cast: its own keys
  return [
    line("folder", config.folder),
    line("folders", config.folders),
    line("time_zone", config.timeZone),
    ...(config.withSpeaker
      ? [...model("speaker", config.speaker), line("on_plan", config.speaker.onPlan)]
      : [line("speaker", false)]),
    ...model("thinker", config.thinker),
    "[others]",
    line("model", config.others.model),
    "[memory]",
    line("small_looks", config.memory.smallLooks),
    ...(config.shared === null
      ? []
      : [
          "[shared]",
          line("name", config.shared.name),
          `numbers = { from = ${config.shared.numbers.from}, step = ${config.shared.numbers.step}, place = ${config.shared.numbers.place} }`,
          `with = [${config.shared.with.map((one) => `{ name = ${JSON.stringify(one.name)}, run = ${JSON.stringify(one.run)} }`).join(", ")}]`,
        ]),
    "[claude]",
    ...steps.flatMap(([step, one]) => (one === null ? [line(CLAUDE_KEYS[step], false)] : [])),
    ...steps.flatMap(([step, one]) => (one === null ? [] : model(`claude.${CLAUDE_KEYS[step]}`, one))),
    "",
  ].join("\n");
}

// -- the stand-in models ---------------------------------------------------------------------------------------------

let standIn: Promise<string> | null = null;

/** The rehearsal's stand-in for every provider, started the first time it is needed; it ends with this console. */
async function standInEnv(): Promise<Record<string, string>> {
  standIn ??= (async () => {
    const server = join(REPO, "tools", "rehearsal", "standin.ts");
    const child = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        server,
        "--port",
        "0",
        "--log",
        "/dev/null",
        "--starter",
        String(process.pid),
      ],
      { cwd: REPO, env: pick(ANY), stdin: "ignore", stdout: "pipe", stderr: "ignore" },
    );
    process.on("exit", () => child.kill());
    void child.exited.then(() => {
      standIn = null;
    });
    let said = "";
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      said += chunk;
      const at = /(http:\/\/127\.0\.0\.1:\d+)/.exec(said)?.[1];
      if (at !== undefined) {
        return at;
      }
    }
    throw new Refused("the stand-in models could not be started");
  })();
  const at = await standIn;
  return {
    HARNESS_OPENROUTER_URL: `${at}/api/v1/chat/completions`,
    HARNESS_CLAUDE_URL: at,
    HARNESS_CLAUDE_CODE_URL: at,
    HARNESS_EMBED_URL: at,
    HARNESS_STATE_URL: at,
    OPENROUTER_API_KEY: "stand-in-no-key",
  };
}
