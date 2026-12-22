import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { Markdown, safeUrl } from "../app/components/markdown";
import { QuickFacts } from "../app/components/quick-facts";
import { SectionArticle } from "../app/components/section-article";
import { WifiCard } from "../app/components/wifi-card";
import { iconFor } from "../app/components/section-icon";
import { defaultCaregiverGuide } from "../app/content/caregiver.server";
import { defaultGuestGuide } from "../app/content/guest.server";
import { mapsHref, telHref } from "../app/lib/format";
import { DISTINCTIVE_CAREGIVER_STRINGS, DISTINCTIVE_GUEST_STRINGS, allCaregiverStrings, allGuestStrings } from "./helpers";

describe("telHref / mapsHref", () => {
  test("telHref only ever yields tel: + digits (and a leading +)", () => {
    expect(telHref("(305) 555-0100")).toBe("tel:3055550100");
    expect(telHref("+1 305 555 0100")).toBe("tel:+13055550100");
    expect(telHref("911")).toBe("tel:911");
    expect(telHref(`javascript:alert(1)//"><x>`)).toBe("tel:1");
  });

  test("mapsHref URL-encodes the address", () => {
    expect(mapsHref(`1 A St & "B"`)).toBe("https://www.google.com/maps/search/?api=1&query=1%20A%20St%20%26%20%22B%22");
  });
});

const render = (md: string) => renderToStaticMarkup(<Markdown>{md}</Markdown>);

describe("Markdown rendering", () => {

  test("renders GFM: headings, bold, lists, task lists, tables", () => {
    const html = render("### Title\n\n**bold** text\n\n- a\n- b\n\nThen:\n\n- [ ] todo\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(html).toContain("<h3>Title</h3>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<li>a</li>");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("<table>");
  });

  test("never emits raw HTML or scripts", () => {
    const html = render(
      [
        "<script>alert(1)</script>",
        "",
        '<img src=x onerror="alert(1)">',
        "",
        '<a href="javascript:alert(1)">x</a>',
        "",
        "<iframe src=https://evil.example></iframe>",
        "",
        "Inline <b onclick=alert(1)>bold</b> and <style>body{}</style>",
        "",
        "![img](https://evil.example/x.png)",
      ].join("\n"),
    );
    for (const bad of ["<script", "<img", "<iframe", "<style", "onerror", "onclick", "<b ", "javascript:"]) {
      expect(html.toLowerCase()).not.toContain(bad);
    }
  });

  test("sanitizes link hrefs (no javascript:, data:, vbscript:, obfuscated schemes)", () => {
    const html = render(
      [
        "[a](javascript:alert(1))",
        "[b](JaVaScRiPt:alert(1))",
        "[c](data:text/html,<script>alert(1)</script>)",
        "[d](vbscript:msgbox)",
        "[e](java&#x09;script:alert(1))",
        "[f](<java\tscript:alert(1)>)",
      ].join(" "),
    );
    expect(html.toLowerCase()).not.toMatch(/href="[^"]*(script|data:)/);
    expect(html).not.toContain("<script");
  });

  test("keeps safe links; external ones open in a new tab with rel=noopener", () => {
    const html = render("[site](https://example.com) [mail](mailto:a@b.c) [call](tel:+15550100) [page](/section/kitchen-coffee) [anchor](#top)");
    expect(html).toContain('href="https://example.com" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('href="mailto:a@b.c"');
    expect(html).toContain('href="tel:+15550100"');
    expect(html).toContain('href="/section/kitchen-coffee"');
    expect(html).toContain('href="#top"');
  });

  test("safeUrl", () => {
    expect(safeUrl("javascript:alert(1)", "href", {} as never)).toBe("");
    expect(safeUrl(" javascript:alert(1)", "href", {} as never)).toBe("");
    expect(safeUrl("//evil.example", "href", {} as never)).toBe("");
    expect(safeUrl("https://ok.example", "href", {} as never)).toBe("https://ok.example");
    expect(safeUrl("relative-page", "href", {} as never)).toBe("relative-page");
    expect(safeUrl("java%09script:alert(1)", "href", {} as never)).toBe("");
    expect(safeUrl("%6a%61vascript:alert(1)", "href", {} as never)).toBe("");
  });
});

describe("quick facts, sections, Wi-Fi", () => {
  test("tel facts get digits-only tap-to-call links; copyable facts get a copy button", () => {
    const html = renderToStaticMarkup(
      <QuickFacts
        facts={[
          { label: "Mom", value: "(305) 555-0101", tel: true },
          { label: "Evil", value: `555-0100"><script>`, tel: true },
          { label: "Gate code", value: "1234#", copyable: true },
          { label: "Plain", value: "Just text" },
        ]}
      />,
    );
    expect(html).toContain('href="tel:3055550101"');
    expect(html).toContain('href="tel:5550100"');
    expect(html).not.toContain("<script>");
    expect(html).toContain('aria-label="Copy Gate code"');
    expect(html.match(/href="tel:/g)?.length).toBe(2);
    expect(html.match(/aria-label="Copy /g)?.length).toBe(1);
  });

  test("a section page renders title, summary, facts, Markdown body and prev/next", () => {
    const section = defaultCaregiverGuide.sections[0]!;
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <SectionArticle
          eyebrow="Caregiver"
          section={section}
          prev={null}
          next={{ id: "kids", title: "Kids" }}
          hrefFor={(id) => `/caregiver/section/${id}`}
          mediaBase="/caregiver/media"
          reloadDocument
        />
      </MemoryRouter>,
    );
    expect(html).toContain(">Emergency Contacts</h1>");
    expect(html).toContain('href="tel:5550142"');
    expect(html).toContain('href="tel:18002221222"');
    expect(html).toContain("<strong>Maya</strong>");
    expect(html).toContain('href="/caregiver/section/kids"');
  });

  test("Wi-Fi card shows network + password with a copy button", () => {
    const html = renderToStaticMarkup(<WifiCard wifi={defaultGuestGuide.wifi} />);
    expect(html).toContain(defaultGuestGuide.wifi.network);
    expect(html).toContain(defaultGuestGuide.wifi.password);
    expect(html).toContain('aria-label="Copy Wi-Fi password"');
  });

  test("unknown icon names fall back to the default icon", () => {
    expect(iconFor("nope")).toBe(iconFor(undefined));
    expect(iconFor("wifi")).not.toBe(iconFor(undefined));
  });
});

/** Guards the "caregiver content never reaches client JS" guarantee. Runs after `bun run build`. */
describe.skipIf(!existsSync("build/client"))("client bundle (build/client)", () => {
  test("contains no caregiver or guest content strings (off-network /assets/* + /favicon* rely on this)", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else files.push(p);
      }
    };
    walk("build/client");
    const needles = [
      ...new Set([
        ...DISTINCTIVE_CAREGIVER_STRINGS,
        ...allCaregiverStrings(),
        ...DISTINCTIVE_GUEST_STRINGS,
        ...allGuestStrings(),
      ]),
    ];
    const leaks = files.flatMap((f) => {
      const text = readFileSync(f, "latin1");
      return needles.filter((n) => text.includes(n)).map((n) => `${f}: ${n}`);
    });
    expect(leaks).toEqual([]);
  });

  test("ships a non-empty Tailwind/shadcn stylesheet", () => {
    const css = readdirSync("build/client/assets").filter((f) => f.endsWith(".css"));
    expect(css.length).toBeGreaterThan(0);
    const text = css.map((f) => readFileSync(join("build/client/assets", f), "utf8")).join("\n");
    expect(text.length).toBeGreaterThan(20_000);
    for (const marker of ["--sidebar", ".prose-guide", "Archivo Variable", "JetBrains Mono Variable", "bg-sidebar"]) {
      expect(text).toContain(marker);
    }
  });
});
