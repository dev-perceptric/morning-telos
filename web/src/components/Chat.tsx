"use client";

// Talking to Telos: the message box, a chat thread that streams replies, and how a reply looks.
// Ported from the old app's chat (app/public/app.js runChat, renderStored and the model picker), with its
// classes (.composer, .msgs, .msg, .dock). Chats are read straight from Supabase as the signed-in person, so row
// level security decides what they see. Sending goes through POST /api/chat, which streams NDJSON (src/lib/chat.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { Fragment, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { keep, recall } from "@/lib/kept";
import type { ChatEvent } from "@/lib/agentLoop";
import { ACCEPT, BUCKET, checkFile, FILE_MESSAGES, filesOnMessage, fitFiles, formatSize, pastedName, wordsFor, type FileKind, type StoredFile } from "@/lib/attachments";
import { newestPage, PAGE, readReply, repliesSince, REPLY_CHECK_MS, REPLY_WAIT_MS, ReplyDropped, waitUntil } from "@/lib/chat";
import { IDLE, LIVE_WORDS, started as startLive, step, type Live } from "@/lib/liveReply";
import { answerTheme, BRAND_COLUMNS, DEFAULT_THEME, type AnswerTheme, type BrandRow } from "@/lib/brand";
import { hideNames, storedCards, type Card } from "@/lib/cards";
import { GREETING_TITLE, isGreeting } from "@/lib/chatTitle";
import { CHECKIN_LABEL } from "@/lib/goals";
import { parseMarkdown, partialMarkdown, type Block, type Inline, type List, type Table } from "@/lib/markdown";
import { MODEL_CHOICES, type ModelChoice } from "@/lib/models";
import { canBuyCredits, effectivePlan, PLANS, type PaidPlan } from "@/lib/plans";
import { usedNote } from "@/lib/progress";
import { tabTitle, TITLE_CHECKS_MS } from "@/lib/threadList";
import { checkUpload, UPLOAD_TYPES } from "@/lib/knowledge";
import { micError, MIC_WORDS, speechLang, speechRecognition, spokenText, withSpoken, type Recognition } from "@/lib/speech";
import { attachFile, saveToKnowledge } from "@/lib/uploads";
import { insertSkill, matchSkills, skillsFor, slashQuery, type SkillRow } from "@/lib/skills";
import { agentFace, AGENTS, agentByGod, isAgentKey, LEAD, type AgentKey } from "@/lib/team";
import { can } from "@/lib/workspace";
import { useKept } from "./useKept";
import { ApprovalCard } from "./Approvals";
import { AutomationPanel, type AutomationRef } from "./AutomationPanel";
import { AnswerCards, CardsProvider, GoalPin, type CardsEnv } from "./Cards";
import { Icon, type IconName } from "./icons";
import { callApi, message, navigate } from "./nav";
import { BuyCredits, FirstCharge, PlanPicker } from "./Billing";
import type { Workspace } from "./Settings";
import { Empty, ErrorText, Notice, to } from "./ui";
import { announceThreads, RenameField, renameThread, ThreadMenu, useThreadsChanged } from "./ThreadMenu";

type Item =
  /**
   * page: what the person attached from the Chrome extension (meta.page), shown as a link under their words.
   * files: files attached from the message box (meta.files), shown above their words.
   */
  | { kind: "user"; text: string; page?: { url: string; title: string } | null; files?: StoredFile[] }
  /** stopped: the person pressed Stop while it was written. cut: the connection dropped, and only this page has these words. used: the tools it used, for the "Used: ..." note. cards: answer cards under it. */
  | { kind: "agent"; agent: AgentKey; text: string; error?: boolean; blocked?: string; stopped?: boolean; cut?: boolean; used?: string[]; cards?: Card[] }
  | { kind: "note"; agent: AgentKey; text: string; full?: boolean }
  | { kind: "tool"; agent: AgentKey; text: string }
  | { kind: "approval"; id: number; title: string };

type MessageRow = { id: number; role: "user" | "agent" | "note"; agent: string | null; content: string; meta: Record<string, unknown> | null; created_at: string };

/** Telos's round face. */
export function Face({ size = 32, className = "" }: { size?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={agentFace()} alt="" width={size} height={size} className={`av ${className}`} style={{ width: size, height: size }} />;
}

/** The person's words, with @Telos marked. Older chats tagged teammates by name, and those read as Telos too. */
export function WithTags({ text }: { text: string }) {
  return (
    <>
      {text.split(/(@\w+)/g).map((part, i) =>
        part.startsWith("@") && agentByGod(part.slice(1)) ? (
          <span key={i} className="mention">
            @{AGENTS[agentByGod(part.slice(1))!].god}
          </span>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

function Inlines({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.kind === "bold" ? (
          // A bold number ("**1,240**", "**+18%**") takes the accent color.
          <b key={i} className={/\d/.test(p.text) ? "n" : undefined}>
            {p.text}
          </b>
        ) : p.kind === "italic" ? (
          <em key={i}>{p.text}</em>
        ) : p.kind === "code" ? (
          <code key={i}>{p.text}</code>
        ) : p.kind === "link" ? (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">
            {p.text}
          </a>
        ) : (
          <Fragment key={i}>{p.text}</Fragment>
        ),
      )}
    </>
  );
}

function ListView({ list }: { list: List }) {
  const items = list.items.map((it, j) => (
    <li key={j}>
      <Inlines parts={it.parts} />
      {it.sub ? <ListView list={it.sub} /> : null}
    </li>
  ));
  return list.kind === "ul" ? <ul>{items}</ul> : <ol start={list.start}>{items}</ol>;
}

const ALIGN = { left: undefined, center: "al-c", right: "al-r" } as const;

/** A table in its own box, which scrolls sideways on a phone instead of making the page wider. */
function TableView({ t }: { t: Table }) {
  const cls = (i: number) => [ALIGN[t.align[i]], t.numeric[i] ? "num" : ""].filter(Boolean).join(" ") || undefined;
  return (
    // A table wider than the chat scrolls, so it takes focus to scroll with the keyboard.
    <div className="md-table" role="region" aria-label="Table" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {t.head.map((h, i) => (
              <th key={i} scope="col" className={cls(i)}>
                <Inlines parts={h} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {t.rows.map((r, j) => (
            <tr key={j}>
              {r.map((c, i) => (
                <td key={i} className={cls(i)}>
                  <Inlines parts={c} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BlockView({ b }: { b: Block }) {
  switch (b.kind) {
    case "p":
      return (
        <p>
          {b.lines.map((l, j) => (
            <Fragment key={j}>
              {j ? <br /> : null}
              <Inlines parts={l} />
            </Fragment>
          ))}
        </p>
      );
    case "h": {
      const H = (`h${b.level}` as "h2" | "h3" | "h4");
      return (
        <H>
          <Inlines parts={b.parts} />
        </H>
      );
    }
    case "ul":
    case "ol":
      return <ListView list={b} />;
    case "quote":
      return (
        <blockquote>
          {b.blocks.map((x, i) => (
            <BlockView key={i} b={x} />
          ))}
        </blockquote>
      );
    case "hr":
      return <hr />;
    case "code":
      return (
        <pre>
          <code>{b.text}</code>
        </pre>
      );
    case "table":
      return <TableView t={b} />;
  }
}

/**
 * A reply: paragraphs, headings, lists, quotes, rules, code and tables, with bold, italic, code and links. Built from
 * data (src/lib/markdown.ts), never HTML. Its colors and heading font come from the CSS variables around it
 * (useAnswerTheme), or the Morning Telos look. `writing`: the reply is still coming, so a soft cursor follows it
 * (pass the text through partialMarkdown first).
 */
export function Markdown({ text, writing }: { text: string; writing?: boolean }) {
  return (
    <div className={writing ? "md writing" : "md"}>
      {parseMarkdown(text).map((b, i) => (
        <BlockView key={i} b={b} />
      ))}
    </div>
  );
}

/**
 * How answers look in this workspace: its brand (supabase/021_brand.sql) when "Use my brand in answers" is on, or
 * the Morning Telos look. Read as the signed-in person, so row level security decides. No brand, or a table that
 * isn't there yet, is the default.
 */
export function useAnswerTheme(sb: SupabaseClient, workspaceId: string): AnswerTheme {
  const [theme, setTheme] = useState<AnswerTheme>(DEFAULT_THEME);
  useEffect(() => {
    let live = true;
    sb.from("brand_kits")
      .select(BRAND_COLUMNS)
      .eq("workspace_id", workspaceId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (live) setTheme(error ? DEFAULT_THEME : answerTheme(data as BrandRow | null));
      });
    return () => {
      live = false;
    };
  }, [sb, workspaceId]);
  return theme;
}

/** The brand's heading font, from Google Fonts only (answerTheme checks the name). React puts the link in the head once. */
export function ThemeFont({ theme }: { theme: AnswerTheme }) {
  return theme.fontHref ? <link rel="stylesheet" href={theme.fontHref} precedence="brand" /> : null;
}

// ─────────────── the message box ───────────────

const MODEL_INFO: Record<ModelChoice, [string, string, string]> = {
  auto: ["Auto", "Sonnet 5.5 for everything", "Fast"],
  opus: ["Opus 5.5", "Smartest, for plans and research", "Slower"],
  sonnet: ["Sonnet 5.5", "Great writing, quicker", "Fast"],
  haiku: ["Haiku 5.5", "Short tasks and quick answers", "Fastest"],
};

/** The model chip under the Home box, and its menu. */
function ModelPicker({ value, onChange }: { value: ModelChoice; onChange: (m: ModelChoice) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  return (
    <span ref={box} className="mp-wrap">
      <button type="button" className="tool-b" aria-haspopup="listbox" aria-expanded={open} aria-label={`AI model: ${MODEL_INFO[value][0]}`} onClick={() => setOpen(!open)}>
        <span>{MODEL_INFO[value][0]}</span>
        <Icon name="down" small />
      </button>
      <div className={`mp${open ? " on" : ""}`} role="listbox" aria-label="Choose your AI model">
        <h5>Choose your AI model</h5>
        {MODEL_CHOICES.map((m, i) => (
          <Fragment key={m}>
            {i === 1 ? <h6>Claude</h6> : null}
            <button
              type="button"
              role="option"
              aria-selected={value === m}
              onClick={() => {
                onChange(m);
                setOpen(false);
              }}
            >
              <span className="mi">{i ? "✳" : "✦"}</span>
              <span>
                <b>{MODEL_INFO[m][0]}</b>
                <br />
                <small>{MODEL_INFO[m][1]}</small>
              </span>
              <span className="rt">
                {MODEL_INFO[m][2]}
                {value === m ? " ✓" : ""}
              </span>
            </button>
          </Fragment>
        ))}
      </div>
    </span>
  );
}

/** The + menu at the left of the message box: attach files to the message, or save a file to Knowledge. */
function PlusMenu({ disabled, onAttach, onKnowledge }: { disabled?: boolean; onAttach: () => void; onKnowledge: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    if (!open) return;
    items.current[0]?.focus();
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  const close = (focus = true) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };
  const pick = (run: () => void) => {
    close(false);
    run();
  };
  const choices: [string, IconName, () => void][] = [
    ["Attach files", "clip", onAttach],
    ["Save a file to Knowledge", "book", onKnowledge],
  ];
  return (
    <span
      ref={box}
      className="plus-wrap"
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const at = items.current.findIndex((b) => b === document.activeElement);
          const next = (at + (e.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length;
          items.current[next < 0 ? 0 : next]?.focus();
        }
      }}
      onBlur={(e) => {
        if (open && !box.current?.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button ref={button} type="button" className="tool-b plus" aria-label="Add files" title="Add files" aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>
        <Icon name="plus" />
      </button>
      {open ? (
        <div className="plus-menu" role="menu" aria-label="Add files">
          {choices.map(([text, icon, run], i) => (
            <button
              key={text}
              ref={(b) => {
                items.current[i] = b;
              }}
              type="button"
              role="menuitem"
              onClick={() => pick(run)}
            >
              <Icon name={icon} small />
              {text}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}

/** A file being attached to the message: uploading until `file` is set. `preview`: a local picture of an image. */
type Pending = { key: string; name: string; size: number; kind: FileKind; preview: string | null; file: StoredFile | null };
/** One short line under the box: an error, or what is happening. */
type Line = { text: string; error?: boolean };

const KNOWLEDGE_ACCEPT = UPLOAD_TYPES.join(",");

/** The files attached to a message the box is about to send, as chips: a picture for images, the name and size, and an x. */
function PendingFiles({ files, onRemove }: { files: Pending[]; onRemove: (key: string) => void }) {
  return (
    <ul className="c-files" aria-label="Attached files">
      {files.map((p) => (
        <li key={p.key} className={`fchip${p.file ? "" : " up"}`}>
          {p.preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.preview} alt="" />
          ) : (
            <span className="fi" aria-hidden>
              <Icon name="file" small />
            </span>
          )}
          <span className="fn">
            <b>{p.name}</b>
            <small>{p.file ? formatSize(p.size) : "Uploading..."}</small>
          </span>
          <button type="button" className="fx" aria-label={`Remove ${p.name}`} title="Remove" onClick={() => onRemove(p.key)}>
            <Icon name="close" small />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * A message box like the current app's: one rounded box, + (attach files or save one to Knowledge) and the
 * model (on Home) at the bottom left, and the mic and a round send button at the right. Typing / opens a menu of
 * Telos's skills. Enter
 * sends and Shift+Enter starts a new line. Files can also be dropped on the box or pasted (images). The mic types
 * what the person says (src/lib/speech.ts) and stands where Send is while the box is empty, like Lindy.
 */
export function Composer({
  id = "composer",
  value,
  onChange,
  onSend,
  disabled,
  busy,
  placeholder,
  autoFocus,
  skills = [],
  down,
  rows = 1,
  model,
  onModel,
  onStop,
  attach,
  putBack,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  /** The words, and the files already uploaded for this message. */
  onSend: (text: string, files: StoredFile[]) => void;
  disabled?: boolean;
  busy?: boolean;
  placeholder: string;
  autoFocus?: boolean;
  /** The workspace's own skills. The System skills are always there. */
  skills?: SkillRow[];
  /** Menus open below the box (Home), not above it. */
  down?: boolean;
  rows?: number;
  model?: ModelChoice;
  onModel?: (m: ModelChoice) => void;
  /** While busy, Stop takes Send's place and calls this. */
  onStop?: () => void;
  /** Where files go. Without it there is no + button. */
  attach?: { sb: SupabaseClient; workspaceId: string };
  /** Attaches files already uploaded again, when the message they were on didn't go out. */
  putBack?: React.Ref<(files: StoredFile[]) => void>;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const knowRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [pick, setPick] = useState(0);
  const [pending, setPendingState] = useState<Pending[]>([]);
  // The files as of the last change, for uploads that finish later.
  const pendingRef = useRef<Pending[]>([]);
  const [line, setLine] = useState<Line | null>(null);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  // Voice typing: the browser's own recognition, or null (no mic).
  const [Recognizer] = useState(() => (typeof window === "undefined" ? null : speechRecognition(window)));
  const listener = useRef<Recognition | null>(null);
  const [listening, setListening] = useState(false);
  const found = query === null ? [] : matchSkills(skillsFor(skills), query).slice(0, 8);
  const open = found.length > 0;
  const uploading = pending.filter((p) => !p.file).length;
  const canAttach = Boolean(attach) && !disabled;

  const setPending = useCallback((next: (xs: Pending[]) => Pending[]) => {
    pendingRef.current = next(pendingRef.current);
    setPendingState(pendingRef.current);
  }, []);

  useImperativeHandle(putBack, () => (files: StoredFile[]) => setPending((xs) => [...files.map((f) => ({ key: f.path, name: f.name, size: f.size, kind: f.kind, preview: null, file: f })), ...xs]), [setPending]);

  // Grow with the text, up to a limit, like the current app.
  useEffect(() => {
    const ta = ref.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 220)}px`;
  }, [value]);

  // Leaving the page stops listening and lets go of the image previews.
  useEffect(
    () => () => {
      listener.current?.abort();
      pendingRef.current.forEach((p) => p.preview && URL.revokeObjectURL(p.preview));
    },
    [],
  );

  const look = (ta: HTMLTextAreaElement) => {
    setQuery(slashQuery(ta.value.slice(0, ta.selectionStart)));
    setPick(0);
  };
  const place = (next: { text: string; cursor: number }) => {
    const ta = ref.current;
    onChange(next.text);
    setQuery(null);
    requestAnimationFrame(() => {
      ta?.focus();
      ta?.setSelectionRange(next.cursor, next.cursor);
    });
  };
  const chooseSkill = (name: string) => {
    const ta = ref.current;
    if (ta) place(insertSkill(ta.value, ta.selectionStart, name));
  };
  const chooseAt = (i: number) => {
    if (found.length) chooseSkill(found[Math.min(i, found.length - 1)].name);
  };

  const token = async () => (attach ? ((await attach.sb.auth.getSession()).data.session?.access_token ?? null) : null);

  /** Check new files, show them as chips and upload each one. Too many, too big or the wrong kind is one short line. */
  const addFiles = (list: File[]) => {
    if (!attach || disabled || !list.length) return;
    const checked = list.map((f) => ({ f, c: checkFile(f.name, f.size) }));
    const bad = checked.find((x) => !x.c.ok);
    const fit = fitFiles(pendingRef.current, checked.filter((x) => x.c.ok).map((x) => x.f));
    setLine(bad && !bad.c.ok ? { text: bad.c.error, error: true } : fit.error ? { text: fit.error, error: true } : null);
    for (const f of fit.take) {
      const kind = checkFile(f.name, f.size);
      if (!kind.ok) continue;
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const preview = kind.kind === "image" ? URL.createObjectURL(f) : null;
      setPending((xs) => [...xs, { key, name: f.name, size: f.size, kind: kind.kind, preview, file: null }]);
      token()
        .then((t) => attachFile(t, attach.workspaceId, f))
        .then(
          (file) => setPending((xs) => xs.map((p) => (p.key === key ? { ...p, file, name: file.name } : p))),
          (e) => {
            if (preview) URL.revokeObjectURL(preview);
            setPending((xs) => xs.filter((p) => p.key !== key));
            setLine({ text: message(e), error: true });
          },
        );
    }
  };
  const remove = (key: string) => {
    const p = pendingRef.current.find((x) => x.key === key);
    if (p?.preview) URL.revokeObjectURL(p.preview);
    setPending((xs) => xs.filter((x) => x.key !== key));
    ref.current?.focus();
  };
  const toKnowledge = async (f: File) => {
    if (!attach) return;
    const check = checkUpload(f.name, f.size);
    if (!check.ok) return setLine({ text: check.error, error: true });
    setSaving(true);
    setLine({ text: "Saving to Knowledge..." });
    try {
      setLine({ text: await saveToKnowledge(await token(), attach.workspaceId, f) });
    } catch (e) {
      setLine({ text: message(e), error: true });
    }
    setSaving(false);
  };

  const stopListening = () => listener.current?.stop();
  const listen = () => {
    if (listener.current) return stopListening();
    if (!Recognizer || disabled) return;
    const r = new Recognizer();
    r.lang = speechLang(navigator);
    r.continuous = true;
    r.interimResults = true;
    // What was typed before the mic went on stays, and the spoken words follow it.
    const before = value;
    r.onresult = (e) => onChange(withSpoken(before, spokenText(e.results)));
    r.onerror = (e) => {
      const m = micError(e.error);
      if (m) setLine({ text: m, error: true });
    };
    r.onend = () => {
      listener.current = null;
      setListening(false);
      ref.current?.focus();
    };
    try {
      r.start();
      listener.current = r;
      setListening(true);
      setLine(null);
    } catch {
      setLine({ text: micError("") ?? "", error: true });
    }
  };

  const send = () => {
    const t = value.trim();
    const files = pending.flatMap((p) => (p.file ? [p.file] : []));
    if ((!t && !pending.length) || disabled || busy) return;
    if (uploading) return setLine({ text: FILE_MESSAGES.uploading, error: true });
    stopListening();
    onSend(t, files);
    pending.forEach((p) => p.preview && URL.revokeObjectURL(p.preview));
    setPending(() => []);
    setLine(null);
    setQuery(null);
  };
  const empty = !value.trim() && !pending.length;
  const mic = Boolean(Recognizer) && !disabled;
  // With nothing to send, the mic stands where Send is.
  const showSend = !(mic && empty && !busy) || listening;
  const shown: Line | null = line ?? (uploading ? { text: uploading === 1 ? "Uploading 1 file..." : `Uploading ${uploading} files...` } : listening ? { text: MIC_WORDS.listening } : null);

  return (
    <form
      className={`composer${down ? " down" : ""}${disabled ? " off" : ""}${dragging ? " drop" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      onDragOver={(e) => {
        if (!canAttach || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!dragging) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!canAttach || !e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        addFiles([...e.dataTransfer.files]);
      }}
    >
      {open && found.length ? (
        <div role="listbox" aria-label="Skills" className="mpop on wide">
          <h5>Skills</h5>
          {found.map((x, i) => (
            <button
              key={x.key}
              type="button"
              role="option"
              aria-selected={i === pick}
              className={i === pick ? "on" : ""}
              onMouseDown={(e) => {
                e.preventDefault();
                chooseSkill(x.name);
              }}
            >
              <span className="min-w-0">
                <b>/{x.name}</b>
                <small className="wrap">{x.description.split(". ")[0].replace(/\.$/, "")}.</small>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {pending.length ? <PendingFiles files={pending} onRemove={remove} /> : null}
      <label className="sr" htmlFor={id}>
        Message Telos
      </label>
      <textarea
        id={id}
        ref={ref}
        rows={rows}
        value={value}
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          look(e.target);
        }}
        onClick={(e) => look(e.currentTarget)}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
        onPaste={(e) => {
          if (!canAttach) return;
          const images = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
          if (!images.length) return;
          // A picture alone is attached. Pasted words still go in the box.
          if (!e.clipboardData.getData("text/plain")) e.preventDefault();
          addFiles(images.map((f) => new File([f], pastedName(f.type, f.name), { type: f.type })));
        }}
        onKeyDown={(e) => {
          // Enter that confirms Japanese, Chinese or Korean characters. Safari only marks it with key code 229.
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (open) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setPick((p) => (p + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              chooseAt(pick);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setQuery(null);
              return;
            }
          }
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
      />
      <div className="ctools">
        {attach ? (
          <>
            <PlusMenu disabled={disabled || saving} onAttach={() => pickRef.current?.click()} onKnowledge={() => knowRef.current?.click()} />
            <input
              ref={pickRef}
              type="file"
              multiple
              accept={ACCEPT}
              hidden
              tabIndex={-1}
              onChange={(e) => {
                addFiles([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            <input
              ref={knowRef}
              type="file"
              accept={KNOWLEDGE_ACCEPT}
              hidden
              tabIndex={-1}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) toKnowledge(f);
              }}
            />
          </>
        ) : null}
        {model && onModel ? <ModelPicker value={model} onChange={onModel} /> : null}
        <span className="c-end">
          {mic ? (
            <button
              type="button"
              className={`mic${listening ? " on" : ""}${showSend ? "" : " solo"}`}
              aria-pressed={listening}
              aria-label={listening ? MIC_WORDS.stop : MIC_WORDS.start}
              title={listening ? MIC_WORDS.stop : MIC_WORDS.start}
              onClick={listen}
            >
              <Icon name="mic" />
            </button>
          ) : null}
          {busy && onStop ? (
            <button type="button" className="send stop" aria-label="Stop" title="Stop" onClick={onStop}>
              <Icon name="stop" className="fill" />
            </button>
          ) : showSend ? (
            <button type="submit" className="send" aria-label={busy ? "Working" : "Send"} disabled={disabled || busy}>
              {busy ? <span className="spin" aria-hidden /> : <Icon name="up" />}
            </button>
          ) : null}
        </span>
      </div>
      {shown ? (
        <p className={`c-line${shown.error ? " err" : ""}`} role={shown.error ? "alert" : "status"}>
          {shown.text}
        </p>
      ) : null}
    </form>
  );
}

/** The workspace's own skills, for the / menu. Empty until 014_routines_skills_memory.sql runs. */
export function useSkillRows(sb: SupabaseClient, workspaceId: string): SkillRow[] {
  const [rows, setRows] = useState<SkillRow[]>(() => recall<SkillRow[]>(`skills:${workspaceId}`) ?? []);
  useKept(`skills:${workspaceId}`, rows);
  useEffect(() => {
    let live = true;
    sb.from("skills")
      .select("id, agent, name, description, body")
      .eq("workspace_id", workspaceId)
      .then(({ data, error }) => {
        if (live && !error) setRows((data ?? []) as SkillRow[]);
      });
    return () => {
      live = false;
    };
  }, [sb, workspaceId]);
  return rows;
}

/** The first message of a new chat: typed on Home, or a routine started with Run now. */
export type StartChat = { text: string; routineId?: string; title?: string; files?: StoredFile[] };

// ─────────────── a thread ───────────────

/** The approvals an agent's reply prepared (meta.approvals, saved by the agent loop), as cards under it. */
const approvalsIn = (meta: Record<string, unknown> | null): Item[] =>
  (Array.isArray(meta?.approvals) ? (meta.approvals as { id?: unknown; title?: unknown }[]) : [])
    .filter((a) => typeof a?.id === "number")
    .map((a) => ({ kind: "approval" as const, id: a.id as number, title: typeof a.title === "string" ? a.title : "A change" }));

const toItems = (m: MessageRow): Item[] => {
  const agent = isAgentKey(m.agent) ? m.agent : "chief";
  if (m.role === "user") {
    const p = m.meta?.page as { url?: unknown; title?: unknown } | undefined;
    const page = p && typeof p.url === "string" && /^https?:\/\//.test(p.url) ? { url: p.url, title: typeof p.title === "string" && p.title ? p.title : p.url } : null;
    return [{ kind: "user", text: m.content, page, files: filesOnMessage(m.meta) }];
  }
  // A note about an approval ("Approved and done: ...") is shown whole. A handoff note shows who handed it to whom.
  // A goal's Monday check-in shows one short line.
  if (m.role === "note" && m.meta?.checkin) return [{ kind: "note", agent, text: CHECKIN_LABEL, full: true }];
  if (m.role === "note") return [{ kind: "note", agent, text: m.content, full: m.meta?.approval !== undefined }];
  const used = Array.isArray(m.meta?.used) ? (m.meta.used as unknown[]).filter((u): u is string => typeof u === "string") : undefined;
  return [{ kind: "agent", agent, text: m.content, error: Boolean(m.meta?.error), blocked: typeof m.meta?.blocked === "string" ? m.meta.blocked : undefined, stopped: m.meta?.stopped === true, used, cards: storedCards(m.meta) }, ...approvalsIn(m.meta)];
};

/**
 * POST /api/chat and read its NDJSON stream. Calls onEvent for each line. Throws the route's error message when the
 * message didn't go out, and ReplyDropped when it did but the reply was cut off.
 * Aborting `signal` (Stop) cancels the request; the server then stops the reply and saves what was written.
 */
async function streamChat(sb: SupabaseClient, body: Record<string, unknown>, onEvent: (e: ChatEvent) => void, signal: AbortSignal) {
  const token = (await sb.auth.getSession()).data.session?.access_token;
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    signal,
  }).catch((e) => {
    if (signal.aborted) throw e;
    return null;
  });
  if (!res) throw new Error("Couldn't reach the server. Check your connection and try again.");
  if (!res.ok || !res.body) {
    const out = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(out.error || "Something went wrong. Try again.");
  }
  await readReply(res.body, onEvent);
}

/** One page of a chat's messages, the newest ones or those before `under`. */
async function readMessages(sb: SupabaseClient, ws: string, id: string, under?: number) {
  let q = sb.from("messages").select("id, role, agent, content, meta, created_at").eq("thread_id", id).eq("workspace_id", ws);
  if (under !== undefined) q = q.lt("id", under);
  const { data, error } = await q.order("id", { ascending: false }).limit(PAGE + 1);
  return { ...newestPage((data ?? []) as MessageRow[]), error };
}

/** The thread on screen as the router reads it, for the line shown before the server answers. */
/** Close enough to the bottom to count as reading the newest message. */
const NEAR_BOTTOM = 80;
const atBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - NEAR_BOTTOM;

/** What send() can be told: a schedule to run now, or to answer the last message again. */
/** Where an opened chat is kept between visits. */
const chatKey = (ws: string, id: string) => `chat:${ws}:${id}`;
/** Kept as true once the person stops a reply, so opening the chat again doesn't wait for it. */
const stoppedKey = (ws: string, id: string) => `stopped:${ws}:${id}`;

type SendOpts = { routine?: { id: string; title: string }; again?: boolean; files?: StoredFile[] };

/** One chat. Loads its messages, sends new ones and shows replies as they are written. `start` is the first message of a new chat. */
export function ThreadPage({
  sb,
  ws,
  id,
  start,
  model,
  onStarted,
  onThread,
  onRun,
}: {
  sb: SupabaseClient;
  ws: Workspace;
  id: string | null;
  start: StartChat | null;
  /** The model picked on Home. */
  model?: ModelChoice;
  onStarted: () => void;
  /** Tells the app which thread this page started, so the address can change to it without a new page. */
  onThread: (id: string) => void;
  /** Runs a schedule now, in a new chat. */
  onRun: (r: { id: string; title: string; instruction: string }) => void;
}) {
  const editor = can(ws.role, "chat");
  // A chat opened before shows what it had then, while the page looks for anything newer.
  const [before] = useState(() => (id ? recall<{ title: string; items: Item[] }>(chatKey(ws.id, id)) : null));
  const [items, setItems] = useState<Item[]>(before?.items ?? []);
  // The items as of the last render, for send() to read without waiting for a render.
  const itemsRef = useRef<Item[]>(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  const [title, setTitle] = useState(before?.title ?? "");
  const [renaming, setRenaming] = useState(false);
  const [pinnedHere, setPinnedHere] = useState(false);
  const [pinTick, setPinTick] = useState(0);
  // The reply being written (src/lib/liveReply.ts). Deltas land in the ref and reach the screen once a frame.
  const [live, setLive] = useState<Live>(IDLE);
  const liveRef = useRef<Live>(IDLE);
  const frame = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  // The last message is saved and has no whole answer: Retry shows under the error.
  const [canRetry, setCanRetry] = useState(false);
  // Looking for a reply written out of this page's sight, until then. `had`: answers the message already had.
  // `cut`: the reply was cut off here, so the error shows in the meantime, and not that Telos is working.
  const [wait, setWait] = useState<{ until: number; had: number; cut: boolean } | null>(null);
  const [loading, setLoading] = useState(Boolean(id) && !before);
  // The oldest message read, when there are earlier ones to show, and how many items were added above the first ones.
  const [earlier, setEarlier] = useState<number | null>(null);
  const [above, setAbove] = useState(0);
  const putBack = useRef<(files: StoredFile[]) => void>(null);
  // False once the person leaves this page. A reply still being written can't bring them back.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const [jump, setJump] = useState(false);
  // The thread this page is showing. A new chat learns its id from the stream, and the address changes without a reload.
  const thread = useRef<string | null>(id);
  // The same, for drawing: the goal pinned at the top and the cards read it.
  const [threadId, setThreadId] = useState<string | null>(id);
  // Showing the copy from last time, so the messages still have to be read again.
  const stale = useRef(Boolean(before));
  const sent = useRef(false);
  const stopper = useRef<AbortController | null>(null);
  const running = useRef<Promise<void> | null>(null);
  // Stay at the newest message while a reply is written, unless the person scrolls up to read.
  const pinned = useRef(true);
  const skills = useSkillRows(sb, ws.id);
  const theme = useAnswerTheme(sb, ws.id);
  // Answer cards that came on the stream for the reply being written, steps moved live, and goal changes.
  const [liveCards, setLiveCards] = useState<Card[]>([]);
  // The automation on the screen beside the chat, and how often it was opened, so a change Telos makes loads again.
  const [screen, setScreen] = useState<(AutomationRef & { n: number }) | null>(null);
  const openScreen = useCallback((a: AutomationRef) => setScreen((x) => ({ ...a, n: (x?.n ?? 0) + 1 })), []);
  const closeScreen = useCallback(() => setScreen(null), []);
  const [stepMoves, setStepMoves] = useState<CardsEnv["steps"]>({});
  const [goalTick, setGoalTick] = useState(0);
  const lastUserItem = [...items].reverse().find((x): x is Extract<Item, { kind: "user" }> => x.kind === "user");
  const lastUser = lastUserItem?.text ?? "";

  // The browser tab shows the chat's name.
  useEffect(() => {
    document.title = `${tabTitle(title)} · Morning Telos`;
  }, [title]);
  // Whether the person pinned this chat, read again when a pin changes anywhere on the page.
  useEffect(() => {
    if (!threadId) return;
    let live = true;
    const load = async () => {
      const r = await sb.from("thread_pins").select("thread_id").eq("thread_id", threadId).eq("workspace_id", ws.id).maybeSingle();
      if (live) setPinnedHere(Boolean(r.data));
    };
    void load();
    return () => {
      live = false;
    };
  }, [sb, ws.id, threadId, pinTick]);
  // A rename in the sidebar shows here too.
  useThreadsChanged((c) => {
    if (c.id !== thread.current) return;
    if (c.title) setTitle(c.title);
    setPinTick((n) => n + 1);
  });
  // A new chat gets a short name from the server once the first reply is sent (src/lib/chatTitleServer.ts). The page
  // looks for it a few times, then shows it here and in the sidebar.
  // One that opened with only a hello is named after a later reply, so the page keeps looking until it has a name.
  const unnamed = useRef<string | null>(null);
  const watchTitle = useCallback(
    (id: string) => {
      unnamed.current = id;
      const check = async (attempt: number): Promise<void> => {
        await new Promise((done) => setTimeout(done, TITLE_CHECKS_MS[attempt]));
        if (thread.current !== id) return;
        const r = await sb.from("threads").select("title, title_smart_at").eq("id", id).eq("workspace_id", ws.id).maybeSingle();
        const row = r.data as { title: string; title_smart_at: string | null } | null;
        if (row?.title_smart_at) {
          unnamed.current = null;
          setTitle(row.title);
          announceThreads({ id, title: row.title });
          return;
        }
        if (attempt + 1 < TITLE_CHECKS_MS.length) return check(attempt + 1);
      };
      return check(0);
    },
    [sb, ws.id],
  );

  const show = useCallback((next: Live, now = false) => {
    liveRef.current = next;
    if (now) {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      setLive(next);
      return;
    }
    if (frame.current === null)
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        setLive(liveRef.current);
      });
  }, []);
  useEffect(() => () => void (frame.current !== null && cancelAnimationFrame(frame.current)), []);

  useEffect(() => {
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (atBottom()) pinned.current = true;
      else if (y < lastY) pinned.current = false;
      lastY = y;
      setJump(!pinned.current && !atBottom());
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Opening a chat lands on the newest message at once, before it is drawn. After that, new messages scroll into view.
  const landed = useRef(false);
  // The page's height and place before earlier messages were added above, so the one being read stays put.
  const held = useRef<{ height: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (held.current) {
      window.scrollTo({ top: held.current.y + document.documentElement.scrollHeight - held.current.height, behavior: "instant" });
      held.current = null;
      return;
    }
    if (pinned.current) window.scrollTo({ top: document.documentElement.scrollHeight, behavior: busy || !landed.current ? "auto" : "smooth" });
    else setJump(true);
    if (items.length) landed.current = true;
  }, [items, live, busy]);

  const toLatest = () => {
    pinned.current = true;
    setJump(false);
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
  };

  useEffect(() => {
    if (threadId && !busy && items.length) keep(chatKey(ws.id, threadId), { title, items });
  }, [ws.id, threadId, busy, title, items]);

  /** Puts the newest saved messages on screen. */
  const showSaved = useCallback((page: { rows: MessageRow[]; more: boolean }) => {
    setItems(page.rows.flatMap(toItems));
    setEarlier(page.more ? page.rows[0].id : null);
    setAbove(0);
  }, []);

  /** Shows the saved chat if it has an answer this page is missing. "part": the server stopped partway, and that's all there is. */
  const findReply = useCallback(
    async (had: number, live: () => boolean): Promise<"whole" | "part" | null> => {
      if (!thread.current) return null;
      const page = await readMessages(sb, ws.id, thread.current);
      const replies = repliesSince(page.rows);
      if (!live() || running.current || page.error || replies.length <= had) return null;
      showSaved(page);
      if (replies.at(-1)!.meta?.stopped === true) return "part";
      setError("");
      setCanRetry(false);
      return "whole";
    },
    [sb, ws.id, showSaved],
  );
  useEffect(() => {
    if (!wait) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      const found = await findReply(wait.had, () => live);
      if (!live) return;
      if (found) return setWait(null);
      if (Date.now() < wait.until) return void (timer = setTimeout(look, REPLY_CHECK_MS));
      setWait(null);
      if (wait.cut) return;
      setError(LIVE_WORDS.noAnswer);
      setCanRetry(true);
    };
    timer = setTimeout(look, REPLY_CHECK_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [wait, findReply]);

  const showEarlier = async () => {
    if (earlier === null || !threadId) return;
    setEarlier(null);
    const page = await readMessages(sb, ws.id, threadId, earlier);
    if (page.error) {
      setEarlier(earlier);
      return setError(page.error.message);
    }
    const more = page.rows.flatMap(toItems);
    pinned.current = false;
    held.current = { height: document.documentElement.scrollHeight, y: window.scrollY };
    setAbove((n) => n + more.length);
    setItems((xs) => [...more, ...xs]);
    setEarlier(page.more ? page.rows[0].id : null);
  };

  // Load a thread opened from a link. Not one this page just started: its messages are already on screen.
  useEffect(() => {
    if (!id || (thread.current === id && items.length && !stale.current)) return;
    thread.current = id;
    let live = true;
    Promise.all([
      sb.from("threads").select("title").eq("id", id).eq("workspace_id", ws.id).maybeSingle(),
      readMessages(sb, ws.id, id),
    ]).then(([t, m]) => {
      if (!live) return;
      setLoading(false);
      if (t.error || m.error) return setError((t.error ?? m.error)!.message);
      if (!t.data) {
        setItems([]);
        return setError("That chat was not found.");
      }
      stale.current = false;
      const name = (t.data as { title: string }).title;
      const list = m.rows.flatMap(toItems);
      keep(chatKey(ws.id, id), { title: name, items: list });
      setTitle(name);
      // A message sent while this was loading is already on screen, and this list doesn't have it.
      if (!sent.current) {
        showSaved(m);
        // Left while Telos was answering, or asked from somewhere else.
        const until = recall(stoppedKey(ws.id, id)) ? null : waitUntil(m.rows, Date.now());
        if (until) setWait({ until, had: 0, cut: false });
      } else if (!before) setItems((now) => [...list, ...now]);
    });
    return () => {
      live = false;
    };
    // Only a new address loads the thread again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sb, ws.id, id]);

  const send = useCallback(
    async (text: string, opts: SendOpts = {}) => {
      const { routine, again } = opts;
      const files = again || routine ? [] : (opts.files ?? []);
      const fresh = !thread.current && !routine;
      const ctrl = new AbortController();
      stopper.current = ctrl;
      sent.current = true;
      setBusy(true);
      setError("");
      setCanRetry(false);
      setWait(null);
      pinned.current = true;
      const mine: Item = { kind: "user", text, files };
      // Answers the message already has, when it is answered again.
      const had = again ? itemsRef.current.slice(itemsRef.current.findLastIndex((x) => x.kind === "user")).filter((x) => x.kind === "agent" && !x.cut).length : 0;
      if (!again) {
        setDraft("");
        setItems((xs) => [...xs, mine]);
      }
      if (thread.current) keep(stoppedKey(ws.id, thread.current), false);
      if (!thread.current) setTitle(routine ? `Routine: ${routine.title}` : isGreeting(text) ? GREETING_TITLE : wordsFor(text, files).replace(/\s+/g, " ").trim());
      // The first feedback comes at once.
      show(startLive(), true);
      // Approval cards wait for the reply that prepared them, so they show under it, as they do after a reload.
      let waiting: Item[] = [];
      let answered = false;
      // Answer cards show under the reply being written, then move to the finished reply.
      let cardsNow: Card[] = [];
      setLiveCards([]);
      const body = {
        workspaceId: ws.id,
        threadId: thread.current,
        text,
        ...(model && model !== "auto" ? { model } : {}),
        ...(routine ? { routineId: routine.id } : {}),
        ...(again ? { again: true } : {}),
        ...(files.length ? { files: files.map((f) => f.path) } : {}),
      };
      const work = (async () => {
        try {
          await streamChat(
            sb,
            body,
            (e) => {
              if (e.type === "thread") {
                if (thread.current !== e.id) {
                  thread.current = e.id;
                  // The person left: the chat shows in the sidebar, and they stay where they are.
                  if (!here.current) return announceThreads({ id: e.id });
                  setThreadId(e.id);
                  onThread(e.id);
                  navigate(`/chat/${e.id}`, true);
                }
                return;
              }
              if (e.type === "approval") return void waiting.push({ kind: "approval", id: e.id, title: e.title });
              if (e.type === "card") {
                cardsNow = [...cardsNow, e.card];
                // An automation Telos just built or changed opens its screen beside the chat.
                if (e.card.kind === "automation") openScreen({ ref: e.card.ref, id: e.card.item });
                return setLiveCards(cardsNow);
              }
              if (e.type === "step") return setStepMoves((m) => ({ ...m, [e.plan]: { ...m[e.plan], [e.position]: e.status } }));
              if (e.type === "goal") return setGoalTick((n) => n + 1);
              if (e.type === "message") {
                const used = e.used ?? liveRef.current.used;
                const cards = waiting;
                const answerCards = cardsNow;
                answered = true;
                waiting = [];
                cardsNow = [];
                setLiveCards([]);
                setItems((xs) => [...xs, { kind: "agent", agent: e.agent, text: e.text, error: e.error, blocked: e.blocked, stopped: e.stopped, used, cards: answerCards }, ...cards]);
              }
              const next = step(liveRef.current, e);
              // A finished reply leaves the screen in the same frame its message arrives, so nothing shows twice.
              show(next, e.type === "message");
            },
            ctrl.signal,
          );
        } catch (err) {
          const stopped = ctrl.signal.aborted;
          if (stopped || (err instanceof ReplyDropped && thread.current)) {
            // Stopped: what was written stays on screen, marked Stopped, as the server saves it. Cut off: it stays too.
            const now = liveRef.current;
            const answerCards = cardsNow;
            const written = Boolean(now.answering && (now.text.trim() || answerCards.length));
            if (written) setItems((xs) => [...xs, { kind: "agent", agent: now.answering!, text: hideNames(now.text.trim()), stopped, cut: !stopped, used: now.used, cards: answerCards }]);
            if (stopped && thread.current) keep(stoppedKey(ws.id, thread.current), true);
            // A whole answer that only lost the end of the stream needs nothing more.
            if (!stopped && (written || !answered)) {
              setError(LIVE_WORDS.dropped);
              setCanRetry(true);
              setWait({ until: Date.now() + REPLY_WAIT_MS, had, cut: true });
            }
          } else {
            // It didn't go out, so the words and files go back in the box.
            setError(err instanceof ReplyDropped ? LIVE_WORDS.notSent : message(err));
            if (again) setCanRetry(true);
            else {
              setItems((xs) => xs.filter((x) => x !== mine));
              setDraft((d) => [text, d].filter((t) => t.trim()).join("\n\n"));
              if (files.length) putBack.current?.(files);
              if (!thread.current) setTitle("");
            }
          }
        }
        if (waiting.length) setItems((xs) => [...xs, ...waiting]);
        setLiveCards([]);
        show(IDLE, true);
        if (stopper.current === ctrl) stopper.current = null;
        running.current = null;
        setBusy(false);
      })();
      running.current = work;
      await work;
      if (thread.current && (fresh || unnamed.current === thread.current)) void watchTitle(thread.current);
    },
    [sb, ws.id, onThread, model, show, watchTitle, openScreen],
  );

  const stop = useCallback(() => stopper.current?.abort(), []);
  /** Answer the last message again. */
  const askAgain = useCallback(
    async () => {
      if (!lastUserItem) return;
      stopper.current?.abort();
      await running.current;
      send(lastUser, { again: true });
    },
    [lastUserItem, lastUser, send],
  );
  /** Retry after a cut-off reply: the whole answer may have been saved since, and then it's shown. */
  const retry = async () => {
    setCanRetry(false);
    if (wait && (await findReply(wait.had, () => here.current)) === "whole") return setWait(null);
    await askAgain();
  };

  // A new chat from Home: send its first message once.
  const sentStart = useRef(false);
  useEffect(() => {
    if (id || !start || sentStart.current) return;
    sentStart.current = true;
    onStarted();
    send(start.text, start.routineId ? { routine: { id: start.routineId, title: start.title ?? "" } } : { files: start.files });
  }, [id, start, onStarted, send]);

  const lastAnswer = busy ? -1 : items.reduce((at, x, i) => (x.kind === "agent" && !x.blocked ? i : at), -1);
  const canAgain = editor && Boolean(lastUserItem);
  // A card's answer is the person's next message after its reply. The last reply's cards are open until then.
  const answers = items.map((_, i) => {
    const next = items.slice(i + 1).find((x): x is Extract<Item, { kind: "user" }> => x.kind === "user");
    return next ? next.text : null;
  });
  // A card can answer while a reply is being written. Its message goes out after that one.
  const reply = useCallback(
    async (text: string) => {
      while (running.current) await running.current;
      await send(text);
    },
    [send],
  );
  const onGoal = useCallback(() => setGoalTick((n) => n + 1), []);
  const cardsEnv: CardsEnv = { sb, ws, threadId, reply, busy, steps: stepMoves, goalTick, onGoal, openAutomation: openScreen };

  return (
    <div className={`thread${screen ? " with-screen" : ""}`}>
      <div className="th-h">
        <a
          className="icon-btn"
          href={to("/")}
          aria-label="Back to Home"
          onClick={(e) => {
            e.preventDefault();
            navigate("/");
          }}
        >
          <Icon name="back" />
        </a>
        {renaming && threadId ? (
          <RenameField
            className="th-rename-h"
            value={title}
            onDone={async (next) => {
              setRenaming(false);
              if (!next) return;
              const before = title;
              setTitle(next);
              try {
                await renameThread(sb, ws.id, threadId, next);
              } catch (e) {
                setTitle(before);
                setError(message(e));
              }
            }}
          />
        ) : (
          <h1 onDoubleClick={() => editor && threadId && setRenaming(true)}>{title || (loading ? "" : "New chat")}</h1>
        )}
        {threadId ? <ThreadMenu sb={sb} ws={ws.id} thread={{ id: threadId, title }} pinned={pinnedHere} editor={editor} onRename={() => setRenaming(true)} /> : null}
      </div>
      <ThemeFont theme={theme} />
      <GoalPin sb={sb} ws={ws.id} threadId={threadId} tick={goalTick + items.length} style={theme.vars as React.CSSProperties} />
      <CardsProvider value={cardsEnv}>
      <div className="msgs" aria-live="polite" aria-busy={busy} style={theme.vars as React.CSSProperties}>
        {loading ? <div className="step loading">Opening the chat...</div> : null}
        {!loading && !items.length && !busy && !error ? (
          <Empty art="bubbles" title="Start the conversation">
            Ask for anything, or describe a job you want automated.
          </Empty>
        ) : null}
        {earlier !== null ? (
          <button type="button" className="btn sm self-center" onClick={showEarlier}>
            {LIVE_WORDS.earlier}
          </button>
        ) : null}
        {items.map((it, i) => (
          <ItemView key={i - above} item={it} sb={sb} ws={ws} last={i === lastAnswer} canAgain={canAgain && !canRetry} onAgain={askAgain} answer={answers[i]} />
        ))}
        {live.answering && (live.text || liveCards.length) ? (
          <div className="msg">
            <Face />
            <div className="body">
              <div className="who">
                {AGENTS[LEAD].god}
              </div>
              {live.text ? <Markdown text={partialMarkdown(hideNames(live.text))} writing /> : null}
              <AnswerCards cards={liveCards} answer={null} />
            </div>
          </div>
        ) : null}
        {busy && live.line ? (
          <div className="step live-line" role="status">
            <span className="spin" />
            <span className="wrap">{live.line}</span>
          </div>
        ) : null}
        {wait && !wait.cut ? (
          <div className="step live-line" role="status">
            <span className="spin" />
            <span className="wrap">{LIVE_WORDS.working}</span>
          </div>
        ) : null}
        {error ? <ErrorText>{error}</ErrorText> : null}
        {canRetry && canAgain ? (
          <div className="acts">
            <button type="button" className="act" onClick={retry}>
              <Icon name="refresh" small />
              {LIVE_WORDS.retry}
            </button>
          </div>
        ) : null}
      </div>
      </CardsProvider>
      <div className="dock">
        {jump ? (
          <button type="button" className="jump" onClick={toLatest}>
            <Icon name="down" small />
            {LIVE_WORDS.jump}
          </button>
        ) : null}
        <Composer
          value={draft}
          onChange={setDraft}
          onSend={(t, files) => send(t, { files })}
          putBack={putBack}
          onStop={stop}
          attach={editor ? { sb, workspaceId: ws.id } : undefined}
          busy={busy}
          disabled={!editor}
          placeholder={editor ? "Reply to Telos, or type / for a skill" : "Viewers can read chats but can't send messages."}
          skills={skills}
        />
      </div>
      {screen ? <AutomationPanel key={`${screen.ref}:${screen.id}`} sb={sb} ws={ws} item={screen} version={screen.n} busy={busy} onRun={onRun} onClose={closeScreen} onAsk={editor ? (text) => void reply(text) : undefined} /> : null}
    </div>
  );
}

/** Copy an answer's words. Says Copied for a moment. */
function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      className="act"
      aria-label={done ? LIVE_WORDS.copied : LIVE_WORDS.copy}
      title={done ? LIVE_WORDS.copied : LIVE_WORDS.copy}
      onClick={() => {
        navigator.clipboard?.writeText(text).then(
          () => setDone(true),
          () => {},
        );
      }}
    >
      <Icon name={done ? "tick" : "copy"} small />
    </button>
  );
}

/** A short-lived link to a chat file, made as the signed-in person: storage's row level security decides. */
function useFileLink(sb: SupabaseClient, path: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    sb.storage
      .from(BUCKET)
      .createSignedUrl(path, 60 * 60)
      .then(({ data }) => {
        if (live && data?.signedUrl) setUrl(data.signedUrl);
      });
    return () => {
      live = false;
    };
  }, [sb, path]);
  return url;
}

function SentFile({ sb, file }: { sb: SupabaseClient; file: StoredFile }) {
  const url = useFileLink(sb, file.path);
  if (file.kind === "image")
    return url ? (
      <a className="sthumb" href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${file.name}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={file.name} />
      </a>
    ) : (
      <span className="sthumb wait" aria-label={file.name} role="img" />
    );
  const body = (
    <>
      <span className="fi" aria-hidden>
        <Icon name="file" small />
      </span>
      <span className="fn">
        <b>{file.name}</b>
        <small>{[file.kind === "pdf" ? "PDF" : "Text", formatSize(file.size)].filter(Boolean).join(", ")}</small>
      </span>
    </>
  );
  return url ? (
    <a className="fchip sent" href={url} target="_blank" rel="noopener noreferrer">
      {body}
    </a>
  ) : (
    <span className="fchip sent">{body}</span>
  );
}

/** The files the person sent with a message, above their words. */
function SentFiles({ sb, files }: { sb: SupabaseClient; files: StoredFile[] }) {
  return (
    <div className="s-files">
      {files.map((f) => (
        <SentFile key={f.path} sb={sb} file={f} />
      ))}
    </div>
  );
}

function ItemView({ item, sb, ws, last, canAgain, onAgain, answer = null }: { item: Item; sb: SupabaseClient; ws: Workspace; last?: boolean; canAgain?: boolean; onAgain?: () => void; answer?: string | null }) {
  if (item.kind === "approval") return <ApprovalCard sb={sb} ws={ws} id={item.id} title={item.title} />;
  if (item.kind === "user")
    return (
      <div className="msg me">
        <div className="bubble">
          {item.files?.length ? <SentFiles sb={sb} files={item.files} /> : null}
          {item.text ? <WithTags text={item.text} /> : null}
          {item.page ? (
            <small className="mt-1 block text-[12px] text-ink-4 wrap">
              From a page:{" "}
              <a className="link" href={item.page.url} target="_blank" rel="noopener noreferrer nofollow">
                {item.page.title}
              </a>
            </small>
          ) : null}
        </div>
      </div>
    );
  if (item.kind === "note" && !item.full)
    return (
      <div className="handoff">
        <Face size={18} />
        <span>{item.text.split(":")[0]}</span>
      </div>
    );
  if (item.kind === "note" || item.kind === "tool")
    return (
      <div className="step">
        <span className="dot2" />
        <span className="wrap">{item.text}</span>
      </div>
    );
  const used = usedNote(item.used ?? []);
  return (
    <div className={`msg${item.error ? " err" : ""}`}>
      <Face />
      <div className="body">
        <div className="who">
          {AGENTS[LEAD].god}
        </div>
        {item.text ? <Markdown text={item.text} /> : null}
        {item.cards?.length ? <AnswerCards cards={item.cards} answer={answer} /> : null}
        {item.stopped || used ? (
          <div className="used">
            {item.stopped ? <span>{LIVE_WORDS.stopped}</span> : null}
            {used ? <span>{used}</span> : null}
          </div>
        ) : null}
        {item.blocked ? <LimitActions blocked={item.blocked} sb={sb} ws={ws} /> : null}
        {!item.blocked && !item.error ? (
          <div className="acts">
            <CopyButton text={item.text} />
            {last && canAgain && onAgain ? (
              <>
                <button type="button" className="act" aria-label={LIVE_WORDS.retry} title={LIVE_WORDS.retry} onClick={onAgain}>
                  <Icon name="refresh" small />
                </button>
              </>
            ) : null}
          </div>
        ) : null}
        {item.error && last && canAgain && onAgain ? (
          <div className="acts">
            <button type="button" className="act" onClick={onAgain}>
              <Icon name="refresh" small />
              {LIVE_WORDS.retry}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Under a limit message. Out of credits on a paid plan: buy more credits (a top-up). Out of the trial's credits, or
 * with no plan: pick a plan.
 */
export function LimitActions({ blocked, sb, ws }: { blocked: string; sb: SupabaseClient; ws: Workspace }) {
  if (blocked === "allowance" && canBuyCredits(effectivePlan(ws).plan)) {
    return (
      <div className="mt-2">
        <p className="mb-2 text-[13.5px] font-medium">Buy more credits</p>
        <BuyCredits sb={sb} ws={ws} small />
      </div>
    );
  }
  if (blocked === "expired" || blocked === "allowance") return <PickPlan sb={sb} ws={ws} />;
  return null;
}

/** Under a limit message: the owner picks a plan (Stripe Checkout); everyone else is told who can. */
export function PickPlan({ sb, ws }: { sb: SupabaseClient; ws: Workspace }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  if (ws.role !== "owner") return <p className="mt-2 text-[13.5px] text-ink-3">Ask the workspace owner to pick a plan.</p>;
  const choose = async (plan: PaidPlan) => {
    setBusy(true);
    setError("");
    try {
      const out = await callApi<{ url?: string; changed?: boolean }>(sb, "/api/billing/checkout", { workspaceId: ws.id, plan });
      if (out.url) return window.location.assign(out.url);
      if (out.changed) setDone(`You have ${PLANS[plan].name} now. Send your message again.`);
    } catch (err) {
      setError(message(err));
    }
    setBusy(false);
  };
  return (
    <div className="mt-2 flex flex-col gap-2">
      <FirstCharge ws={ws} />
      <PlanPicker current={null} busy={busy} onChoose={choose} small />
      {error ? <ErrorText>{error}</ErrorText> : null}
      {done ? <Notice>{done}</Notice> : null}
    </div>
  );
}
