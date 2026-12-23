// v0.14.9 — dependency-free, XSS-safe SKILL.md → frosted UI renderer.
// Never injects raw HTML; every string lands as a React text node.
// Removes YAML frontmatter, #/## headings, ** bold markers and `code` ticks
// from every skill detail view and renders:
//   • translated section titles (Purpose → 作用, Workflow → 使用步骤 …)
//   • numbered items as styled step rows with rounded step badges
//   • bullets as clean bullet rows
//   • **bold** as <strong> and `code` as subtle inline pill chips
//   • fenced code blocks as clean copyable formula cards with a 复制 button
//   • simple markdown tables as clean frosted rows (no raw pipes)
import { Fragment, useState, type ReactNode } from "react";

const HEADING_MAP: Record<string, string> = {
  purpose: "作用",
  workflow: "使用步骤",
  steps: "使用步骤",
  process: "使用步骤",
  input: "需要输入",
  inputs: "需要输入",
  output: "输出结果",
  outputs: "输出结果",
  rules: "注意事项",
  rule: "注意事项",
  constraints: "注意事项",
  constraint: "注意事项",
  notes: "注意事项",
  note: "注意事项",
  examples: "示例",
  example: "示例",
  prompt: "模板公式",
  prompts: "模板公式",
  template: "模板公式",
  "prompt template": "模板公式",
  overview: "概述",
  description: "说明",
  usage: "使用方法",
  "how to use": "使用方法",
  references: "参考资料",
  reference: "参考资料",
};

/** Strip inline Markdown syntax into clean plain text (cards / copy / labels). */
export function plainSkillText(text: string): string {
  return String(text ?? "")
    .replace(/```[a-zA-Z0-9_-]*\n?/g, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/[*`]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

function translateHeading(raw: string): string {
  const clean = plainSkillText(raw).replace(/[:：]+$/g, "").trim();
  return HEADING_MAP[clean.toLowerCase()] ?? clean;
}

/** Parse inline Markdown into safe React nodes: bold, italic, code chips, links. */
function renderInline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\[[^\]\n]+\]\([^)\s]+\)|\*[^*\n]+\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(cleanPlain(text.slice(last, m.index)));
    const tok = m[0];
    const key = `${keyBase}-${i++}`;
    if (tok.startsWith("`")) {
      out.push(
        <code key={key} className="smd-inline-code">
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith("**") || tok.startsWith("__")) {
      out.push(
        <strong key={key} className="smd-strong">
          {renderInline(tok.slice(2, -2), key)}
        </strong>,
      );
    } else if (tok.startsWith("[")) {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
      const label = cleanPlain(link?.[1] ?? tok);
      const href = link?.[2] ?? "";
      if (/^https?:\/\//i.test(href)) {
        out.push(
          <a
            key={key}
            className="smd-link"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {label}
          </a>,
        );
      } else {
        out.push(<span key={key}>{label}</span>);
      }
    } else if (tok.startsWith("*")) {
      out.push(
        <em key={key}>{renderInline(tok.slice(1, -1), key)}</em>,
      );
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(cleanPlain(text.slice(last)));
  return out;
}

/** Final guard: never let stray raw markdown tokens reach the screen. */
function cleanPlain(text: string): string {
  return text.replace(/`/g, "").replace(/\*\*/g, "");
}

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "steps"; items: Array<{ n: number; text: string }> }
  | { kind: "bullets"; items: string[] }
  | { kind: "code"; text: string }
  | { kind: "quote"; text: string }
  | { kind: "table"; rows: string[][] };

function stripFrontmatter(src: string): string {
  const lines = src.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length && !lines[i]!.trim()) i += 1;
  if (lines[i]?.trim() === "---") {
    let j = i + 1;
    while (j < lines.length && lines[j]!.trim() !== "---" && lines[j]!.trim() !== "...") {
      j += 1;
    }
    if (j < lines.length) {
      return lines.slice(j + 1).join("\n");
    }
  }
  return lines.join("\n");
}

function cleanCodeBlock(lines: string[]): string {
  return lines
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, "")
        .replace(/\*\*/g, "")
        .replace(/`/g, ""),
    )
    .join("\n")
    .trim();
}

function parseBlocks(src: string): Block[] {
  const body = stripFrontmatter(src);
  const lines = body.split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  let i = 0;

  const flushPara = () => {
    if (para.length) {
      const text = para.join(" ").trim();
      if (text) blocks.push({ kind: "paragraph", text });
      para = [];
    }
  };

  while (i < lines.length) {
    const raw = lines[i] ?? "";
    const line = raw.trimEnd();
    const trim = line.trim();

    // fenced code block
    const fence = /^\s*(```+|~~~+)/.exec(line);
    if (fence) {
      flushPara();
      const mark = fence[1] ?? "```";
      const collected: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith(mark.slice(0, 3))) {
        collected.push(lines[i] ?? "");
        i += 1;
      }
      i += 1;
      const text = cleanCodeBlock(collected);
      if (text) blocks.push({ kind: "code", text });
      continue;
    }

    if (!trim) {
      flushPara();
      i += 1;
      continue;
    }

    // horizontal rule
    if (/^(\-{3,}|\*{3,}|_{3,})$/.test(trim)) {
      flushPara();
      i += 1;
      continue;
    }

    // heading
    const heading = /^(#{1,6})\s+(.*)$/.exec(trim);
    if (heading) {
      flushPara();
      const level = (heading[1] ?? "#").length;
      blocks.push({ kind: "heading", level, text: translateHeading(heading[2] ?? "") });
      i += 1;
      continue;
    }

    // table
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushPara();
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i] ?? "")) {
        const cells = (lines[i] ?? "")
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => plainSkillText(c.trim()));
        const isSep = cells.every((c) => /^:?-{2,}:?$/.test(c.replace(/\s/g, "")) || c === "");
        if (!isSep) rows.push(cells);
        i += 1;
      }
      if (rows.length) blocks.push({ kind: "table", rows });
      continue;
    }

    // numbered step
    const step = /^(\d+)[.)、]\s*(.*)$/.exec(trim);
    if (step) {
      flushPara();
      const items: Array<{ n: number; text: string }> = [];
      let j = i;
      while (j < lines.length) {
        const cur = (lines[j] ?? "").trim();
        const m = /^(\d+)[.)、]\s*(.*)$/.exec(cur);
        if (!m) break;
        items.push({ n: Number(m[1]), text: m[2] ?? "" });
        j += 1;
        // continuation lines (indented) belong to this step
        while (
          j < lines.length &&
          /^\s{2,}\S/.test(lines[j] ?? "") &&
          !/^(\d+)[.)、]\s/.test((lines[j] ?? "").trim())
        ) {
          const cont = (lines[j] ?? "").trim();
          const last = items[items.length - 1];
          if (last) last.text = `${last.text} ${cont}`;
          j += 1;
        }
      }
      if (items.length) blocks.push({ kind: "steps", items });
      i = j;
      continue;
    }

    // bullet
    if (/^[-*+•]\s+/.test(trim)) {
      flushPara();
      const items: string[] = [];
      let j = i;
      while (j < lines.length) {
        const cur = (lines[j] ?? "").trim();
        const b = /^[-*+•]\s+(.*)$/.exec(cur);
        if (!b) break;
        const content = (b[1] ?? "").replace(/^\[( |x|X)\]\s*/, "");
        items.push(content);
        j += 1;
        while (
          j < lines.length &&
          /^\s{2,}\S/.test(lines[j] ?? "") &&
          !/^[-*+•]\s+/.test((lines[j] ?? "").trim()) &&
          !/^\d+[.)、]\s/.test((lines[j] ?? "").trim())
        ) {
          const cont = (lines[j] ?? "").trim();
          if (items.length) items[items.length - 1] = `${items[items.length - 1]} ${cont}`;
          j += 1;
        }
      }
      if (items.length) blocks.push({ kind: "bullets", items });
      i = j;
      continue;
    }

    // blockquote
    const quote = /^>\s?(.*)$/.exec(trim);
    if (quote) {
      flushPara();
      const parts: string[] = [quote[1] ?? ""];
      i += 1;
      while (i < lines.length && /^>\s?/.test((lines[i] ?? "").trim())) {
        parts.push((lines[i] ?? "").trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ kind: "quote", text: parts.join(" ") });
      continue;
    }

    para.push(trim);
    i += 1;
  }
  flushPara();
  return blocks;
}

/** Plain-text version for clipboard / search: no markdown syntax. */
export function markdownToPlainText(src: string): string {
  const blocks = parseBlocks(src);
  const lines: string[] = [];
  for (const b of blocks) {
    if (b.kind === "heading") lines.push(b.text);
    else if (b.kind === "paragraph") lines.push(plainSkillText(b.text));
    else if (b.kind === "quote") lines.push(plainSkillText(b.text));
    else if (b.kind === "steps") {
      for (const it of b.items) lines.push(`${it.n}. ${plainSkillText(it.text)}`);
    } else if (b.kind === "bullets") {
      for (const it of b.items) lines.push(`• ${plainSkillText(it)}`);
    } else if (b.kind === "code") lines.push(b.text);
    else if (b.kind === "table") {
      for (const row of b.rows) lines.push(row.join(" · "));
    }
  }
  return lines.join("\n").trim();
}

function CodeCard({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="smd-code-card">
      <div className="smd-code-head">
        <span>模板公式</span>
        <button
          type="button"
          className="smd-copy-btn"
          aria-label="复制公式内容"
          onClick={() => {
            void (async () => {
              try {
                await navigator.clipboard.writeText(text);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              } catch {
                /* clipboard unavailable */
              }
            })();
          }}
        >
          {copied ? "已复制" : "复制"}
        </button>
      </div>
      <pre className="smd-code-body">{text}</pre>
    </div>
  );
}

export function SkillMarkdown({
  source,
  className,
}: {
  source: string;
  className?: string;
}) {
  const blocks = parseBlocks(source ?? "");
  if (!blocks.length) {
    return (
      <p className={`smd-root smd-empty${className ? ` ${className}` : ""}`}>
        暂无说明
      </p>
    );
  }
  return (
    <div className={`smd-root${className ? ` ${className}` : ""}`} data-skill-markdown="true">
      {blocks.map((b, idx) => {
        const key = `smd-b-${idx}`;
        if (b.kind === "heading") {
          const Tag = b.level <= 2 ? "h3" : "h4";
          return (
            <Tag key={key} className={`smd-heading${b.level <= 2 ? "" : " is-sub"}`}>
              {renderInline(b.text, key)}
            </Tag>
          );
        }
        if (b.kind === "paragraph") {
          return (
            <p key={key} className="smd-p">
              {renderInline(b.text, key)}
            </p>
          );
        }
        if (b.kind === "steps") {
          return (
            <ol key={key} className="smd-steps">
              {b.items.map((it, j) => (
                <li key={`${key}-${j}`} className="smd-step">
                  <span className="smd-step-badge" aria-hidden="true">
                    {it.n}
                  </span>
                  <span className="smd-step-text">{renderInline(it.text, `${key}-${j}`)}</span>
                </li>
              ))}
            </ol>
          );
        }
        if (b.kind === "bullets") {
          return (
            <ul key={key} className="smd-list">
              {b.items.map((it, j) => (
                <li key={`${key}-${j}`} className="smd-li">
                  <span className="smd-bullet" aria-hidden="true" />
                  <span>{renderInline(it, `${key}-${j}`)}</span>
                </li>
              ))}
            </ul>
          );
        }
        if (b.kind === "code") return <CodeCard key={key} text={b.text} />;
        if (b.kind === "quote") {
          return (
            <blockquote key={key} className="smd-quote">
              {renderInline(b.text, key)}
            </blockquote>
          );
        }
        // table
        return (
          <div key={key} className="smd-table" role="table">
            {b.rows.map((row, r) => (
              <div key={`${key}-r${r}`} className={`smd-table-row${r === 0 ? " is-head" : ""}`} role="row">
                {row.map((cell, c) => (
                  <Fragment key={`${key}-r${r}c${c}`}>
                    <span className="smd-table-cell" role={r === 0 ? "columnheader" : "cell"}>
                      {renderInline(cell, `${key}-r${r}c${c}`)}
                    </span>
                  </Fragment>
                ))}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
