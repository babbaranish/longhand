import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CompareView } from "@/components/drafts/CompareView";
import { DraftsPanel } from "@/components/drafts/DraftsPanel";
import { DraftSwitcher } from "@/components/drafts/DraftSwitcher";
import { groups } from "@/components/editor/Toolbar";
import { ToastProvider } from "@/components/ui";
import { DEFAULT_PREFERENCES, type TreeNode } from "@/lib/types";

const node = { id: "n", projectId: "p", title: "Rain", documentId: "a" } as TreeNode;
const nothing = () => {};

it("draws the comparison and the panel before anything has loaded", () => {
  const view = (right: string) =>
    renderToStaticMarkup(
      <ToastProvider>
        <CompareView node={node} left="a" right={right} preferences={DEFAULT_PREFERENCES} onSwap={nothing} onOpen={nothing} onClose={nothing} onChange={nothing} />
      </ToastProvider>,
    );
  expect(view("b")).toContain("Comparing");
  expect(view("b")).not.toContain("These drafts are the same");
  expect(view("a")).toContain("Choose another draft to compare with.");
  const rest = renderToStaticMarkup(
    <ToastProvider>
      <DraftSwitcher node={node} documentId="a" onOpen={nothing} onCompare={nothing} />
      <DraftsPanel node={node} documentId="a" onOpen={nothing} onCompare={nothing} onChange={nothing} />
    </ToastProvider>,
  );
  expect(rest).toContain("Loading drafts");
});

it("keeps the toolbar's groups together, in the writer's order", () => {
  expect(groups(["bold", "undo", "redo", "link", "image", "italic"])).toEqual([["bold"], ["undo", "redo"], ["link", "image"], ["italic"]]);
});
