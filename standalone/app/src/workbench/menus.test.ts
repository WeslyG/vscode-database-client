import { describe, expect, it } from "vitest";
import { isWhenExpressionEnabled, visibleMenuItems } from "./menus";

describe("workbench menus", () => {
  it("filters view and tree item menu contributions with VS Code-style when expressions", () => {
    expect(isWhenExpressionEnabled("view =~ /activitybar\\.dbclient\\..+?ql/ && viewItem =~ /connection/", {
      view: "activitybar.dbclient.sql",
      viewItem: "connection"
    })).toBe(true);

    expect(isWhenExpressionEnabled("view == activitybar.dbclient.nosql && viewItem == s3Object", {
      view: "activitybar.dbclient.sql",
      viewItem: "s3Object"
    })).toBe(false);
  });

  it("returns labeled visible menu items", () => {
    expect(visibleMenuItems({
      "view/title": [
        { command: "dbclient.connection.add", title: "%command.connection.add%", when: "view == activitybar.dbclient.sql" },
        { command: "dbclient.util.github", title: "GitHub", when: "view == activitybar.dbclient.nosql" }
      ]
    }, "view/title", { view: "activitybar.dbclient.sql" })).toEqual([
      {
        command: "dbclient.connection.add",
        title: "%command.connection.add%",
        when: "view == activitybar.dbclient.sql",
        label: "Connection Add"
      }
    ]);
  });
});
