import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { TopBar } from "@/components/workspace/TopBar";
import { DEFAULT_PREFERENCES, type Preferences } from "@/lib/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
afterEach(() => vi.unstubAllGlobals());

const nothing = () => {};
/** What a server on this kind of computer sends. */
function sentFrom(platform: string, shortcuts: Preferences["shortcuts"] = DEFAULT_PREFERENCES.shortcuts) {
  vi.stubGlobal("navigator", { platform });
  return renderToStaticMarkup(
    <TopBar
      projectId="p" title="A book" status={null} chaptersShown tool={null} outlineShown={false} reading={false} shortcuts={shortcuts}
      onChapters={nothing} onTool={nothing} onFocusMode={nothing} onDetails={nothing} onReadAloud={nothing}
    />,
  );
}

it("sends the same keys whatever computer the server is, so that the browser finds what it expects", () => {
  const mac = sentFrom("MacIntel");
  expect(mac).toBe(sentFrom("Linux x86_64"));
  expect(mac).toContain("Ctrl+Alt+O");
  expect(mac).toContain("Ctrl+F");
});

it("adds nothing to the tip of an action without keys", () => {
  const described = (html: string) => html.match(/aria-describedby/g)?.length ?? 0;
  const all = described(sentFrom("Linux"));
  expect(described(sentFrom("Linux", { ...DEFAULT_PREFERENCES.shortcuts, search: "", focusMode: "" }))).toBe(all - 2);
});
