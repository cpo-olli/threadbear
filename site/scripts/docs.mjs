// The docs pages (/docs and /docs/<slug>), made at build time from the user guide every thread's
// agent reads: docs/guide.md, the index, and a plain Markdown file per section in docs/guide/.
// This makes a page of each and turns the Markdown into HTML. There's no Markdown
// dependency (the site has none), so it handles only what the guide uses: headings, paragraphs,
// lists, **bold**, `code`, code blocks and [links](...). Anything else shows as written, so a
// new kind of Markdown in the guide needs a line here. A video is a comment on a line of its own,
// `<!-- video: /video/x.mp4 poster: /video/x.webp title: What it shows -->`: invisible in the guide
// itself (on GitHub, and to agents), a player on the site. A picture is the same, with its caption:
// `<!-- picture: /docs-img/x.webp alt: What it shows -->`. An .mp4 there plays silently on a loop,
// with the .webp beside it as its first frame, like the homepage's clips; a /phone-... picture
// is drawn phone-sized, a /tall-... one (a Settings window) no taller than a phone, and the
// bear's poses (/img/bear-...) small and unframed.
//
// Each section's address is its file's name (threads.md), which the comment on the line under its
// heading repeats (`<!-- slug: threads -->`), so renaming a heading doesn't move its page. Their
// order is the index's, and a file the index doesn't list stops the build. The Mac app links to some of these pages (its tour's ⓘ), and
// app-doc-slugs.json lists those: the build stops if one of them has gone from the guide.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** "Plugins: your own buttons and panels" to "plugins-your-own-buttons-and-panels". */
export const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * The guide as { title, intro, sections }, each section { slug, title, body } with its Markdown
 * body. `required` is the slugs something outside the site links to.
 */
export function readGuide(repoRoot, required = []) {
  const read = (...path) => readFileSync(join(repoRoot, "docs", ...path), "utf8").replace(/\r\n/g, "\n");
  const index = read("guide.md");
  const title = index.match(/^# (.+)$/m)?.[1].trim() ?? "Docs";
  const list = index.match(/<!-- sections:start -->[\s\S]*?<!-- sections:end -->/)?.[0];
  if (!list) throw new Error("docs/guide.md has no list between its sections:start and sections:end markers");
  // The site lists the sections itself, so its intro is the index without them.
  const intro = index.replace(/^# .+$/m, "").replace(list, () => "");
  const seen = new Set();
  const sections = [...list.matchAll(/^- \[([^\]]+)\]\(guide\/([a-z0-9-]+)\.md\)/gm)].map(([, name, slug]) => {
    const file = `docs/guide/${slug}.md`;
    if (seen.has(slug)) throw new Error(`docs/guide.md lists ${file} twice`);
    seen.add(slug);
    const [heading, marker, ...lines] = withExperiments(repoRoot, read("guide", `${slug}.md`)).split("\n");
    if (heading !== `## ${name}`) throw new Error(`${file} starts with "${heading}", and docs/guide.md calls it "${name}"`);
    if (marker !== `<!-- slug: ${slug} -->`) throw new Error(`${file} needs <!-- slug: ${slug} --> on the line under its heading`);
    if (lines.some((l) => l.startsWith("## "))) throw new Error(`${file} has a second ## heading: a new section is a file of its own, listed in docs/guide.md`);
    return { slug, title: name, body: lines.join("\n") };
  });
  for (const f of readdirSync(join(repoRoot, "docs", "guide"))) {
    if (f.endsWith(".md") && !seen.has(f.slice(0, -3))) throw new Error(`docs/guide/${f} isn't listed in docs/guide.md`);
  }
  for (const slug of required) {
    if (!seen.has(slug)) throw new Error(`the guide has no docs/guide/${slug}.md, and the app links to /docs/${slug} (site/app-doc-slugs.json)`);
  }
  return { title, intro, sections };
}

/**
 * The guide points at docs/experiments.md for the experiments there are now (it's made from
 * runner/src/experiments/*.md, so it can't fall out of date). The site shows the list itself
 * in its place, as the guide's relative link means nothing here.
 */
function withExperiments(repoRoot, guide) {
  const region = /<!-- experiments:start -->[\s\S]*?<!-- experiments:end -->/;
  if (!region.test(guide)) return guide;
  const doc = readFileSync(join(repoRoot, "docs", "experiments.md"), "utf8").replace(/\r\n/g, "\n");
  const list = doc.match(/<!-- list:start -->\n([\s\S]*?)<!-- list:end -->/)?.[1].trim();
  if (!list) throw new Error("docs/experiments.md has no list between its list:start and list:end markers");
  return guide.replace(region, () => list);
}

/**
 * Inline Markdown: `code`, **bold** and [links](...). A link to slug.md (or slug.md#heading) is a
 * link to that section's page; any other link has to be a full https:// one, since other relative
 * paths (../protocol.md) mean nothing on the site.
 */
function inline(text, slugs) {
  return text.split(/(`{2,} .+? `{2,}|`[^`]+`)/).map((part) => {
    // Longer marks let code hold backticks of its own: ```` ```draft ````.
    const long = part.match(/^`{2,} (.+) `{2,}$/);
    if (long) return `<code>${escape(long[1])}</code>`;
    if (/^`[^`]+`$/.test(part)) return `<code>${escape(part.slice(1, -1))}</code>`;
    return escape(part)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
        const section = href.match(/^([a-z0-9-]+)\.md(#[a-z0-9-]+)?$/);
        if (section) {
          const [, slug, anchor = ""] = section;
          if (!slugs.has(slug)) throw new Error(`the guide links to ${href}, and docs/guide has no such file`);
          return `<a href="/docs/${slug}${anchor}">${label}</a>`;
        }
        if (!/^https?:\/\//.test(href)) throw new Error(`the guide links to ${href}: the docs pages only take slug.md or https:// links`);
        return `<a href="${href}">${label}</a>`;
      })
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  }).join("");
}

/** Whether a line opens a fenced code block. One that starts with inline code in backticks of its own (```` ```draft ````) doesn't. */
const opensFence = (line) => /^```[^`]*$/.test(line);

/** Block Markdown to HTML, for the subset the guide uses. `### ` headings become <h2>s with ids. */
export function markdown(md, slugs) {
  const VIDEO = "\u0000video ";
  const PICTURE = "\u0000picture ";
  const lines = md
    .replace(/^<!--\s*video:\s*(\S+)\s+poster:\s*(\S+)\s+title:\s*(.+?)\s*-->$/gm, (_, src, poster, title) => `${VIDEO}${JSON.stringify({ src, poster, title })}`)
    .replace(/^<!--\s*picture:\s*(\S+)\s+alt:\s*(.+?)\s*-->$/gm, (_, src, alt) => `${PICTURE}${JSON.stringify({ src, alt })}`)
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n");
  const out = [];
  let i = 0;
  const blank = (l) => l === undefined || l.trim() === "";
  const item = (l) => l.match(/^(-|\d+\.) (.*)$/);
  while (i < lines.length) {
    const line = lines[i];
    if (blank(line)) { i++; continue; }
    if (line.startsWith(PICTURE)) {
      const p = JSON.parse(line.slice(PICTURE.length));
      // A phone screen is drawn phone-sized, and one of the bear's poses (img/bear-*) small, with no frame.
      const phone = /\/phone-[^/]*$/.test(p.src) ? " phone" : /\/tall-[^/]*$/.test(p.src) ? " tall" : /\/bear-[^/]*$/.test(p.src) ? " bear" : "";
      const media = p.src.endsWith(".mp4")
        ? `<video autoplay muted loop playsinline preload="metadata" src="${escape(p.src)}" poster="${escape(p.src.replace(/\.mp4$/, ".webp"))}" aria-label="${escape(p.alt)}"></video>`
        : `<img src="${escape(p.src)}" alt="${escape(p.alt)}" loading="lazy" decoding="async">`;
      out.push(`<figure class="docs-shot${phone}">${media}<figcaption>${inline(p.alt, slugs)}</figcaption></figure>`);
      i++;
      continue;
    }
    if (line.startsWith(VIDEO)) {
      const v = JSON.parse(line.slice(VIDEO.length));
      out.push(`<figure class="docs-video"><video controls playsinline preload="none" src="${escape(v.src)}" poster="${escape(v.poster)}" width="1920" height="1080" aria-label="${escape(v.title)}"></video></figure>`);
      i++;
      continue;
    }
    // A heading inside a section (### or deeper; ## starts a new page).
    const heading = line.match(/^(#{3,6}) (.+)$/);
    if (heading) {
      // A step up, as the page's own title is its <h1>: ### is an <h2> on the page.
      const level = heading[1].length - 1;
      out.push(`<h${level} id="${slugify(heading[2])}">${inline(heading[2].trim(), slugs)}</h${level}>`);
      i++;
      continue;
    }
    // A fenced code block.
    if (opensFence(line)) {
      const code = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
      i++;
      out.push(`<pre><code>${escape(code.join("\n"))}</code></pre>`);
      continue;
    }
    // An indented code block (four spaces, like the pairing command).
    if (line.startsWith("    ")) {
      const code = [];
      while (i < lines.length && (lines[i].startsWith("    ") || (blank(lines[i]) && lines[i + 1]?.startsWith("    ")))) {
        code.push(lines[i++].slice(4));
      }
      out.push(`<pre><code>${escape(code.join("\n"))}</code></pre>`);
      continue;
    }
    // A list: items start with "- " or "1. ", and carry on over indented lines.
    const first = item(line);
    if (first) {
      const ordered = first[1] !== "-";
      const items = [];
      while (i < lines.length && !blank(lines[i])) {
        const next = item(lines[i]);
        if (next && (next[1] !== "-") === ordered) items.push(next[2]);
        else if (/^\s+/.test(lines[i]) && items.length) items[items.length - 1] += ` ${lines[i].trim()}`;
        else break;
        i++;
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>\n${items.map((t) => `  <li>${inline(t, slugs)}</li>`).join("\n")}\n</${tag}>`);
      continue;
    }
    // A paragraph: everything up to a blank line or the next block.
    const para = [];
    while (i < lines.length && !blank(lines[i]) && !(para.length && (item(lines[i]) || /^#{3,6} /.test(lines[i]) || opensFence(lines[i])))) {
      para.push(lines[i++].trim());
    }
    out.push(`<p>${inline(para.join(" "), slugs)}</p>`);
  }
  return out.join("\n");
}

/** The first sentence of a section, as plain text, for its page's description. Empty when it starts with a list. */
export function summary(md) {
  const para = md.replace(/<!--[\s\S]*?-->/g, "").split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !/^(#|-|\d+\.|```| {4})/.test(p)) ?? "";
  const text = para.replace(/\s+/g, " ").replace(/`([^`]+)`/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  // A sentence ends at a full stop before a capital or the end, so "the ... menu" doesn't.
  const sentence = text.match(/^.+?[.?!](?=\s+[A-Z"]|$)/)?.[0] ?? text;
  return sentence.length > 160 ? `${sentence.slice(0, 159).trimEnd()}…` : sentence;
}

/** Inline Markdown as the words a reader sees: `code`, **bold** and [label](url) lose their marks. */
const plainInline = (s) => s.replace(/`([^`]+)`/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1");

/**
 * The docs search's index (src/docs-search.js), built with the pages so there's no server and no
 * search service: the guide cut at every heading, each piece { path, page, heading, anchor, text }
 * with its text as plain words. `heading` and `anchor` are empty for the part of a page above its
 * first ### heading. The anchor is the id markdown() gives that heading, so a result opens there.
 */
export function searchEntries(guide) {
  const pieces = [{ path: "/docs", page: guide.title, body: guide.intro }, ...guide.sections.map((s) => ({ path: `/docs/${s.slug}`, page: s.title, body: s.body }))];
  const out = [];
  for (const { path, page, body } of pieces) {
    let current = { path, page, heading: "", anchor: "", lines: [] };
    const flush = () => {
      // Inline marks are undone once the lines are joined, as **bold** can run over a line break.
      const text = plainInline(current.lines.join(" ")).replace(/\s+/g, " ").trim();
      if (text || current.heading) out.push({ path, page, heading: current.heading, anchor: current.anchor, text });
    };
    let fenced = false;
    // Pictures keep their caption, which the page shows; videos and other comments show nothing.
    const lines = body.replace(/^<!--\s*picture:\s*\S+\s+alt:\s*(.+?)\s*-->$/gm, "$1").replace(/<!--[\s\S]*?-->/g, "").split("\n");
    for (const line of lines) {
      if (fenced ? line.startsWith("```") : opensFence(line)) { fenced = !fenced; continue; }
      const heading = !fenced && line.match(/^#{3,6} (.+)$/);
      if (heading) {
        flush();
        current = { path, page, heading: plainInline(heading[1].trim()), anchor: slugify(heading[1]), lines: [] };
        continue;
      }
      current.lines.push(line.replace(/^\s*(-|\d+\.) /, ""));
    }
    flush();
  }
  return out;
}
