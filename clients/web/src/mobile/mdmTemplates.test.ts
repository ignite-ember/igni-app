// @vitest-environment jsdom
/**
 * The files an MDM admin works from (APP-14) say what the app reads
 * (managedConfig.ts): the AppConfig specfile and the iOS and Android
 * paste-in templates in docs/mobile/mdm, and Android's restrictions, which
 * Google Play hands to every console.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULTS, KEYS, type ManagedKey, readManaged } from "./managedConfig";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const read = (...parts: string[]) => readFileSync(path.join(ROOT, ...parts), "utf8");
const xml = (text: string) => {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
  return doc;
};
const children = (el: Element | null | undefined) => (el ? Array.from(el.children) : []);
const child = (el: Element | null | undefined, name: string) => children(el).find((c) => c.tagName === name);

/** The kind each key takes, from its default. */
const kindOf = (key: ManagedKey) =>
  typeof DEFAULTS[key] === "boolean" ? "boolean" : typeof DEFAULTS[key] === "number" ? "integer" : "string";
/** What readManaged takes, for each kind: a choice key takes only its choices. */
const accepted = (key: ManagedKey, value: string) => readManaged({ [key]: value }).ignored.length === 0;

/** A plist `<dict>` as a plain object, as iOS hands it to the app. */
function plistDict(dict: Element): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const items = children(dict);
  for (let i = 0; i < items.length; i += 2) {
    const [k, v] = [items[i], items[i + 1]];
    expect(k.tagName).toBe("key");
    out[k.textContent ?? ""] =
      v.tagName === "true" ? true : v.tagName === "false" ? false : v.tagName === "integer" ? Number(v.textContent) : v.textContent;
  }
  return out;
}

describe("the AppConfig specfile", () => {
  const doc = xml(read("docs/mobile/mdm/specfile.xml"));
  const root = doc.documentElement;
  const dict = child(root, "dict");
  const entries = children(dict);

  it("is for igni's bundle, schema version 1, in the XSD's order", () => {
    expect(root.tagName).toBe("managedAppConfiguration");
    expect(children(root).map((c) => c.tagName)).toEqual(["version", "bundleId", "dict", "presentation"]);
    expect(child(root, "version")?.textContent).toBe("1");
    expect(child(root, "bundleId")?.textContent).toBe("sh.igni.mobile");
  });

  it("lists every key once, with the kind the app reads", () => {
    const keys = entries.map((e) => e.getAttribute("keyName"));
    expect([...keys].sort()).toEqual([...KEYS].sort());
    for (const e of entries) {
      const key = e.getAttribute("keyName") as ManagedKey;
      expect(e.tagName, key).toBe(kindOf(key));
      // The XSD's order: an optional defaultValue, then an optional constraint.
      expect(children(e).map((c) => c.tagName).filter((t) => t !== "defaultValue" && t !== "constraint"), key).toEqual([]);
      if (children(e).length === 2) expect(children(e)[0].tagName, key).toBe("defaultValue");
    }
  });

  it("defaults only to the app's own defaults, and offers only values the app takes", () => {
    for (const e of entries) {
      const key = e.getAttribute("keyName") as ManagedKey;
      const given = child(child(e, "defaultValue"), "value")?.textContent;
      if (given !== undefined) expect(given, key).toBe(String(DEFAULTS[key]));
      for (const v of children(child(child(e, "constraint"), "values"))) expect(accepted(key, v.textContent ?? ""), `${key}=${v.textContent}`).toBe(true);
    }
    // A checkbox is always sent, so every boolean defaults to the app's own value.
    for (const e of entries.filter((x) => x.tagName === "boolean")) expect(child(e, "defaultValue"), e.getAttribute("keyName") ?? "").toBeTruthy();
  });

  it("shows each key in one field, with a select's options matching its values", () => {
    const fields = Array.from(doc.getElementsByTagName("field"));
    expect(fields.map((f) => f.getAttribute("keyName")).sort()).toEqual([...KEYS].sort());
    for (const f of fields) {
      const key = f.getAttribute("keyName") as ManagedKey;
      const entry = entries.find((e) => e.getAttribute("keyName") === key);
      expect(f.getAttribute("type"), key).toBe(entry?.tagName === "boolean" ? "checkbox" : child(child(entry, "constraint"), "values") ? "select" : "input");
      expect(child(child(f, "label"), "language")?.textContent?.trim(), key).toBeTruthy();
      const options = children(child(f, "options")).map((o) => o.getAttribute("value"));
      const values = children(child(child(entry, "constraint"), "values")).map((v) => v.textContent);
      expect(options, key).toEqual(values);
    }
  });
});

describe("Android's restrictions", () => {
  const doc = xml(read("clients/mobile/android/app/src/main/res/xml/app_restrictions.xml"));
  const strings = xml(read("clients/mobile/android/app/src/main/res/values/managed_strings.xml"));
  const array = (ref: string | null) =>
    Array.from(strings.getElementsByTagName("string-array"))
      .find((a) => a.getAttribute("name") === ref?.replace("@array/", ""))
      ?.textContent?.trim()
      .split(/\s+/) ?? [];
  const restrictions = Array.from(doc.getElementsByTagName("restriction"));
  const attr = (el: Element, name: string) => el.getAttribute(`android:${name}`);

  it("lists every key once, with the kind and default the app reads", () => {
    expect(restrictions.map((r) => attr(r, "key")).sort()).toEqual([...KEYS].sort());
    const types = { boolean: "bool", integer: "integer", string: ["string", "choice"] };
    for (const r of restrictions) {
      const key = attr(r, "key") as ManagedKey;
      expect([types[kindOf(key)]].flat(), key).toContain(attr(r, "restrictionType"));
      const given = attr(r, "defaultValue");
      if (given !== null) expect(given, key).toBe(String(DEFAULTS[key]));
      if (attr(r, "restrictionType") === "choice") {
        const values = array(attr(r, "entryValues"));
        expect(values.length, key).toBeGreaterThan(1);
        expect(array(attr(r, "entries")).length, key).toBe(values.length);
        for (const v of values) expect(accepted(key, v), `${key}=${v}`).toBe(true);
      }
    }
  });
});

describe("the paste-in templates", () => {
  it("iOS: a plist dict the app reads in full", () => {
    const doc = xml(read("docs/mobile/mdm/ios-app-config.xml"));
    expect(doc.documentElement.tagName).toBe("dict");
    const state = readManaged(plistDict(doc.documentElement));
    expect(state.ignored).toEqual([]);
    expect([...state.managed].sort()).toEqual(["allowNotificationApprovals", "configVersion", "oidcIssuer", "supportUrl"]);
  });

  it("Android: Intune's managed configuration JSON, the same settings", () => {
    const json = JSON.parse(read("docs/mobile/mdm/android-app-config.json")) as {
      kind: string;
      productId: string;
      managedProperty: Array<{ key: ManagedKey; valueString?: string; valueBool?: boolean; valueInteger?: number }>;
    };
    expect(json.kind).toBe("androidenterprise#managedConfiguration");
    expect(json.productId).toBe("app:sh.igni.mobile");
    const given: Record<string, unknown> = {};
    for (const p of json.managedProperty) {
      const field = { boolean: "valueBool", integer: "valueInteger", string: "valueString" }[kindOf(p.key)] as keyof typeof p;
      expect(Object.keys(p).filter((k) => k !== "key"), p.key).toEqual([field]);
      given[p.key] = p[field];
    }
    const ios = plistDict(xml(read("docs/mobile/mdm/ios-app-config.xml")).documentElement);
    expect(given).toEqual(ios);
    expect(readManaged(given).ignored).toEqual([]);
  });
});
