/**
 * PHASE 5 GUARDS: things a unit test can't see but that broke real phones and screen readers. They read the source, so a
 * future edit that undoes one of these fixes fails here and names the file.
 *
 * 1. The main column must be allowed to shrink (min-w-0). Without it, the profile's 7 tabs (~741px) forced the page to be
 *    789px wide on a 360px phone: half the profile and the top-bar icons were off-screen.
 * 2. One <main> landmark per page.
 * 3. Every icon-only button has a name.
 * 4. Dialogs give focus back; close buttons are not 16px targets.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const code = (p: string) => strip(read(p));

/** Every opening tag `<Name ...>` in a JSX file, as written (handles `=>` and `{...}` inside attributes). */
export function openingTags(src: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${name}(?=[\\s/>])`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    let i = m.index + name.length + 1, depth = 0, quote: string | null = null;
    for (; i < src.length; i++) {
      const c = src[i];
      if (quote) { if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'" || (c === "`" && depth > 0)) { quote = c; continue; }
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    out.push(src.slice(m.index, i + 1));
  }
  return out;
}

describe("tag scanner (so the rule below can be trusted)", () => {
  it("finds a tag whose attributes contain => and nested braces", () => {
    const tags = openingTags('<div><Button size="icon" onClick={() => go({ a: 1 })} aria-label="Go"><X/></Button></div>', "Button");
    expect(tags).toEqual(['<Button size="icon" onClick={() => go({ a: 1 })} aria-label="Go">']);
  });
  it("handles multi-line tags and self-closing tags", () => {
    expect(openingTags('<Button\n  size="icon"\n  className="a"\n/>', "Button")).toHaveLength(1);
  });
  it("does not confuse Button with ButtonGroup", () => {
    expect(openingTags("<ButtonGroup><Button>Hi</Button></ButtonGroup>", "Button")).toEqual(["<Button>"]);
  });
});

describe("1. the main column can shrink to the screen", () => {
  it("SidebarInset has min-w-0", () => {
    const src = read("src/components/ui/sidebar.tsx");
    const inset = src.slice(src.indexOf("const SidebarInset"), src.indexOf('SidebarInset.displayName'));
    expect(inset).toContain("min-w-0");
  });
});

describe("2. one <main> landmark per page", () => {
  it("the dashboard layout does not nest a second <main> inside SidebarInset (which already renders one)", () => {
    const layout = code("src/components/dashboard/DashboardLayout.tsx");
    expect(layout).toContain("<SidebarInset");
    expect(layout).not.toMatch(/<main[\s>]/);
  });
  it("SidebarInset is the one that renders <main>", () => {
    expect(read("src/components/ui/sidebar.tsx")).toMatch(/const SidebarInset[\s\S]{0,300}<main/);
  });
});

describe("3. every icon-only button has a name", () => {
  const FILES = [
    "src/components/social/PostCard.tsx", "src/components/profile/ProfileHeader.tsx", "src/components/profile/ProfileTabsContent.tsx",
    "src/components/profile/AchievementsSection.tsx", "src/components/profile/SkillsSection.tsx", "src/components/profile/TalentSection.tsx",
    "src/components/dashboard/DashboardHeader.tsx", "src/components/dashboard/DashboardSidebar.tsx", "src/pages/dashboard/ProfilePage.tsx",
  ];
  it("scans a meaningful number of icon buttons (so this can't pass by finding none)", () => {
    const n = FILES.flatMap((f) => openingTags(code(f), "Button")).filter((t) => /size="icon"/.test(t)).length;
    expect(n).toBeGreaterThanOrEqual(12);
  });
  for (const f of FILES) {
    it(`${f}: every <Button size="icon"> has an aria-label`, () => {
      const bad = openingTags(code(f), "Button").filter((t) => /size="icon"/.test(t) && !/aria-label=/.test(t));
      expect(bad.map((t) => t.replace(/\s+/g, " ").slice(0, 110))).toEqual([]);
    });
  }
  it("the small-screen search button in the header is named", () => {
    const tag = openingTags(code("src/components/dashboard/DashboardHeader.tsx"), "Button").find((t) => /sm:hidden/.test(t))!;
    expect(tag).toMatch(/aria-label="Search"/);
  });
  it("the sidebar's sign-out icon button is named", () => {
    const tag = openingTags(code("src/components/dashboard/DashboardSidebar.tsx"), "Button").find((t) => /onClick=\{signOut\}/.test(t))!;
    expect(tag).toMatch(/aria-label="Sign out"/);
  });
});

describe("4. dialogs and sheets", () => {
  const dialog = code("src/components/ui/dialog.tsx");
  it("a dialog remembers what opened it and gives focus back", () => {
    expect(dialog).toContain("OpenerCapture");
    expect(dialog).toContain("onCloseAutoFocus");
    expect(dialog).toMatch(/document\.contains\(el\)/);
  });
  it("the opener is captured when the dialog OPENS (inside the content), not when the page renders", () => {
    const content = dialog.slice(dialog.indexOf("const DialogContent"));
    expect(content.indexOf("<OpenerCapture")).toBeGreaterThan(content.indexOf("<DialogPrimitive.Content"));
  });
  it("the close button on dialogs and sheets has a real hit area (not a 16px icon), with the icon where it was", () => {
    for (const f of ["src/components/ui/dialog.tsx", "src/components/ui/sheet.tsx"]) {
      const close = code(f).match(/<(?:Dialog|Sheet)Primitive\.Close[\s\S]*?>/)![0];
      expect(close, f).toContain("p-1.5");
      expect(close, f).toContain("-m-1.5");
    }
  });
});

describe("5. small targets on the profile", () => {
  it('"Show more" has vertical padding so it is at least 24px tall', () => {
    const tag = openingTags(code("src/components/profile/ProfileTabsContent.tsx"), "button").find((t) => /setExpanded/.test(t))!;
    expect(tag).toBeTruthy();
    expect(tag).toMatch(/\bpy-1\.5\b/);
  });
  it('"View link" has vertical padding so it is at least 24px tall', () => {
    const tag = openingTags(code("src/components/profile/AchievementsSection.tsx"), "a").find((t) => /target="_blank"/.test(t))!;
    expect(tag).toBeTruthy();
    expect(tag).toMatch(/\bpy-1\b/);
  });
  it("the likes-count button is at least 24px", () => {
    expect(code("src/components/social/PostCard.tsx")).toMatch(/min-h-6 min-w-6/);
  });
});

describe("6. long lists of tabs and single-column grids can't push the page wider than the screen (found by the Phase 6 sweep)", () => {
  const tabs = code("src/components/ui/tabs.tsx");
  const list = tabs.slice(tabs.indexOf("const TabsList"), tabs.indexOf("TabsList.displayName"));
  it("the shared TabsList stays within its container and scrolls (HackRadar's tab bar was 489px on a 360px phone)", () => {
    expect(list).toContain("max-w-full");
    expect(list).toContain("overflow-x-auto");
  });
  it("...and it still centres a short list (auto margins), instead of left-aligning every tab bar in the app", () => {
    expect(list).toContain("[&>:first-child]:ml-auto");
    expect(list).toContain("[&>:last-child]:mr-auto");
    expect(list).not.toMatch(/justify-center/);
  });
  it("the Home page no longer has Trending Startups / Hot Jobs, and the hackathon grid has an explicit single column", () => {
    expect(read("src/pages/dashboard/UserDashboard.tsx")).not.toMatch(/Trending Startups|Hot Jobs/);
    const card = read("src/components/dashboard/UpcomingHackathonsCard.tsx");
    expect(card.split("\n").filter((l) => l.includes("sm:grid-cols-2") && !l.includes("grid-cols-1")), "every responsive grid in the hackathon card starts from grid-cols-1").toEqual([]);
  });
  it("the profile's own tab bar scrolls sideways inside the screen", () => {
    expect(read("src/pages/dashboard/ProfilePage.tsx")).toMatch(/role="tablist"[^>]*className="[^"]*overflow-x-auto/);
  });
  it("no grid in the profile feature relies on an automatic column (every responsive grid starts from grid-cols-1)", () => {
    const bad: string[] = [];
    for (const f of ["src/components/profile/ProfileActivityTabs.tsx", "src/components/profile/ProfileDialogs.tsx", "src/components/profile/ProfileTabsContent.tsx", "src/components/profile/ProfileHeader.tsx", "src/pages/dashboard/ProfilePage.tsx"]) {
      code(f).split("\n").forEach((line, i) => {
        for (const m of line.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
          const toks = (m[1] ?? m[2] ?? "").split(/\s+/);
          if (toks.includes("grid") && toks.some((t) => /^(sm|md|lg|xl):grid-cols-\d/.test(t)) && !toks.some((t) => /^grid-cols-\d/.test(t))) bad.push(`${f}:${i + 1}`);
        }
      });
    }
    expect(bad).toEqual([]);
  });
});

describe("7. landmarks and the profile grid (Phase 5 completion)", () => {
  it("the desktop sidebar is a labelled navigation landmark (axe 'region': all content must sit inside a landmark)", () => {
    expect(code("src/components/ui/sidebar.tsx")).toMatch(/data-sidebar="sidebar"\s+role="navigation"\s+aria-label="Main navigation"/);
  });
  it("the profile page is a grid with an explicit single column that becomes two columns only from xl", () => {
    const page = code("src/pages/dashboard/ProfilePage.tsx");
    expect(page).toMatch(/className="[^"]*\bgrid\b[^"]*\bgrid-cols-1\b[^"]*xl:grid-cols-\[minmax\(0,56rem\)_auto\][^"]*"/);
  });
  it("every direct block of that grid can shrink (min-w-0 or its own scroll), so one wide child can't stretch the page", () => {
    const page = code("src/pages/dashboard/ProfilePage.tsx");
    expect(page).toContain('<div className="min-w-0 xl:col-start-1">');
    expect(page).toMatch(/role="tabpanel"[^>]*className="[^"]*\bmin-w-0\b/);
  });
  it("the side column is a labelled complementary landmark that exists only for the owner, and only while open", () => {
    const cards = code("src/components/profile/ProfileSideCards.tsx");
    expect(cards).toContain('<aside id={STRENGTH_PANEL_ID} aria-label="Profile strength panel"');
    expect(cards).toMatch(/if \(!isOwner \|\| !open\) return null;/);
  });

  it("the profile strength panel has no inner Mutual connections card (that lives in the header; one place only)", () => {
    expect(code("src/components/profile/ProfileSideCards.tsx")).not.toMatch(/Mutual|useMutual/);
  });
});

describe("8. mutual connections stay correct when connections change", () => {
  it("accepting and removing a connection both refresh the cached mutual counts", () => {
    const src = code("src/hooks/useConnections.ts");
    for (const mutation of ["const acceptRequest = useMutation", "const removeConnection = useMutation"]) {
      const start = src.indexOf(mutation);
      const next = src.indexOf("\n  const ", start + 10);
      const block = src.slice(start, next === -1 ? src.length : next);
      expect(block, mutation).toContain('queryKey: ["mutual"]');
    }
  });
  it("answering a request from My Network refreshes them too", () => {
    expect(code("src/hooks/useNetwork.ts")).toMatch(/for \(const k of \[[^\]]*"mutual"[^\]]*\]\)/);
  });
  it("the mutual lookups use the database function, not a download of connection lists", () => {
    const hook = code("src/hooks/useMutualConnections.ts");
    expect(hook).toContain('rpc("list_mutual_connections"');
    expect(hook).not.toMatch(/list_connections|from\("connections"\)/);
  });
  it("the header toggle is an icon button with a name, an expanded state and a target", () => {
    const tag = openingTags(code("src/components/profile/ProfileHeader.tsx"), "Button").find((t) => /onToggleStrength/.test(t))!;
    expect(tag).toMatch(/aria-label=\{strengthOpen/); expect(tag).toMatch(/aria-expanded=/); expect(tag).toMatch(/aria-controls=\{STRENGTH_PANEL_ID\}/); expect(tag).toMatch(/size="icon"/);
  });
  it("the mutual indicator is only offered to visitors", () => {
    expect(code("src/components/profile/ProfileHeader.tsx")).toMatch(/!isOwner && onOpenMutual && <MutualConnectionsIndicator/);
  });
});

