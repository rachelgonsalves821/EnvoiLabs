import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ScopingPreview } from "../../app/(researcher)/app/scoping-preview";

describe("fictional signed-in scoping preview", () => {
  it("starts with one decision question and an explicitly unsaved brief", () => {
    const html = renderToStaticMarkup(<ScopingPreview />);
    expect(html).toContain("What decision are you trying to make?");
    expect(html).toContain("Draft brief · version 0");
    expect(html).toContain("It is not saved, priced or launched.");
    expect(html).toContain("To be discussed");
    expect(html).not.toContain("Approve and pay");
  });
});
