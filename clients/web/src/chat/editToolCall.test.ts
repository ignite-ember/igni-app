import { describe, expect, it } from "vitest";

import type { ToolItem } from "./chatItem";
import { EditToolCall, projectRelative } from "./editToolCall";

const call = (name: string, args: string, result = ""): ToolItem => ({
  kind: "tool",
  id: 1,
  runId: "r",
  name,
  args,
  status: "done",
  result,
  isError: false,
  diffRows: null,
});
const pathOf = (name: string, args: string, result = "") => new EditToolCall(call(name, args, result)).path();

describe("EditToolCall.path", () => {
  // Each summary is what igni-core sends: live (``, ``-joined, values cut
  // at 30) and from history (space-joined, values cut at 80).
  it("reads edit_file's file_path, live and from history", () => {
    expect(pathOf("Edit", "file_path=src/a.ts, old_string=const x = 1, new_string=const x = 2")).toBe("src/a.ts");
    expect(pathOf("Edit", "file_path=src/a.ts old_string=const x = 1 new_string=const x = 2")).toBe("src/a.ts");
  });

  it("reads edit_file_replace_all's and create_file's file_path", () => {
    expect(pathOf("Edit", "file_path=lib/util.py, old_string=foo, new_string=bar")).toBe("lib/util.py");
    expect(pathOf("Write", "file_path=docs/new.md, content=# Title\nSome text")).toBe("docs/new.md");
  });

  it("reads save_file's file_name, which follows its contents", () => {
    expect(pathOf("Write", "contents=import os\nimport sys\nprint(..., file_name=tools/run.py, overwrite=True")).toBe(
      "tools/run.py",
    );
    expect(pathOf("Write", "contents=import os import sys file_name=tools/run.py overwrite=True")).toBe("tools/run.py");
  });

  it("reads a notebook's notebook_path and a plain path", () => {
    expect(pathOf("Edit", "notebook_path=nb/an.ipynb, new_source=x = 1")).toBe("nb/an.ipynb");
    expect(pathOf("Edit", "path=a/b.txt, text=hello")).toBe("a/b.txt");
    // A longer name ending in one of them is another argument.
    expect(pathOf("Edit", "target_path=old/x.txt, path=a/b.txt")).toBe("a/b.txt");
  });

  it("keeps a path with spaces whole", () => {
    expect(pathOf("Edit", "file_path=my docs/a b.ts old_string=x new_string=y")).toBe("my docs/a b.ts");
  });

  it("completes a path cut short from the result that names it", () => {
    const cut = "file_path=clients/web/src/chat/activ..., old_string=a, new_string=b";
    expect(pathOf("Edit", cut, "Successfully edited /home/me/p/clients/web/src/chat/activitySteps.ts")).toBe(
      "/home/me/p/clients/web/src/chat/activitySteps.ts",
    );
    expect(
      pathOf("Edit", cut, "Successfully replaced 3 occurrence(s) in /home/me/p/clients/web/src/chat/activitySteps.ts"),
    ).toBe("/home/me/p/clients/web/src/chat/activitySteps.ts");
    expect(pathOf("Write", "file_path=clients/web/src/chat/brand-..., content=x", "Successfully created /p/clients/web/src/chat/brand-new.ts")).toBe(
      "/p/clients/web/src/chat/brand-new.ts",
    );
    // save_file answers with the name it was given.
    expect(pathOf("Write", "contents=x, file_name=clients/web/src/chat/activ..., overwrite=True", "clients/web/src/chat/activitySteps.ts")).toBe(
      "clients/web/src/chat/activitySteps.ts",
    );
  });

  it("names no file for a cut path the result does not complete", () => {
    expect(pathOf("Edit", "file_path=clients/web/src/chat/activ..., old_string=a", "Successfully edited /p/other/file.ts")).toBe("");
    expect(pathOf("Edit", "file_path=clients/web/src/chat/activ..., old_string=a", "")).toBe("");
    expect(pathOf("Write", "contents=x, file_name=clients/web/src/chat/activ...", "Error saving file")).toBe("");
    expect(pathOf("Write", "contents=x, file_name=clients/web/src/chat/activ...", "line one\nclients/web/src/chat/activ.ts")).toBe("");
  });

  it("takes the result's path when the summary names none", () => {
    expect(pathOf("Edit", "", "Successfully edited /p/a.ts")).toBe("/p/a.ts");
    // A lone line is not taken for a path without a name to check it by.
    expect(pathOf("Edit", "", "Done.")).toBe("");
  });

  it("falls back to the summary's first word only when it is not an argument", () => {
    expect(pathOf("Edit", "a.ts")).toBe("a.ts");
    expect(pathOf("Edit", "b.ts (2 replacements)")).toBe("b.ts");
    expect(pathOf("Write", "contents=import")).toBe("");
    expect(pathOf("Edit", "   ")).toBe("");
  });
});

describe("projectRelative", () => {
  it("gives a path inside the project relative to it", () => {
    expect(projectRelative("/home/me/p/src/a.ts", "/home/me/p")).toBe("src/a.ts");
    expect(projectRelative("/home/me/p/src/a.ts", "/home/me/p/")).toBe("src/a.ts");
    expect(projectRelative("C:\\work\\p\\src\\a.ts", "C:\\work\\p")).toBe("src\\a.ts");
  });

  it("leaves a path outside the project, a relative path, and no project as they are", () => {
    expect(projectRelative("/home/me/pp/a.ts", "/home/me/p")).toBe("/home/me/pp/a.ts");
    expect(projectRelative("/home/me/p", "/home/me/p")).toBe("/home/me/p");
    expect(projectRelative("/home/me/p/", "/home/me/p")).toBe("/home/me/p/");
    expect(projectRelative("src/a.ts", "/home/me/p")).toBe("src/a.ts");
    expect(projectRelative("/home/me/p/a.ts", "")).toBe("/home/me/p/a.ts");
  });
});
