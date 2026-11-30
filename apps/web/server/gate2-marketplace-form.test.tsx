import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { StudyDraftForm } from "../app/(researcher)/app/study-draft-form";

it("shows five editable core questions for marketplace scoping and preserves the Gate 1 four-question form", () => {
  const marketplace = renderToStaticMarkup(
    <StudyDraftForm launchEnabled={false} checkoutEnabled />);
  expect(marketplace).toContain('for="question-5"');
  expect(marketplace).not.toContain('for="question-6"');
  expect(marketplace).toContain("Add question");
  expect(marketplace).toContain("Remove last question");
  expect(marketplace).toContain("min=\"10\"");

  const gate1 = renderToStaticMarkup(
    <StudyDraftForm launchEnabled checkoutEnabled={false} />);
  expect(gate1).toContain('for="question-4"');
  expect(gate1).not.toContain('for="question-5"');
  expect(gate1).not.toContain("Add question");
});
