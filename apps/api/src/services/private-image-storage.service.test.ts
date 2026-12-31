import { describe, expect, it } from "vitest";
import { validatePrivateStorageRoot } from "./private-image-storage.service.js";

describe("private image storage root", () => {
  const publicRoot = "/workspace/apps/web/public";

  it("rejects a public directory and its descendants", () => {
    expect(() => validatePrivateStorageRoot(publicRoot, publicRoot)).toThrow(
      "Private image storage must be outside the public web directory."
    );
    expect(() => validatePrivateStorageRoot(`${publicRoot}/attachments`, publicRoot)).toThrow(
      "Private image storage must be outside the public web directory."
    );
  });

  it("allows storage outside the public directory", () => {
    expect(validatePrivateStorageRoot("/workspace/apps/api/uploads", publicRoot))
      .toBe("/workspace/apps/api/uploads");
    expect(validatePrivateStorageRoot("/workspace/uploads", publicRoot))
      .toBe("/workspace/uploads");
  });
});
