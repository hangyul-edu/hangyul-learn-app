/**
 * Reads an XML property list (Info.plist, the entitlements) without macOS's
 * `plutil`, so the native checks also run on the Linux CI. Throws on anything
 * it does not know rather than returning part of the file.
 */
export function parsePlist(xml) {
  const tokens = xml
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\?xml[^>]*\?>|<!DOCTYPE[^>]*>/g, "")
    .match(/<[^>]+>|[^<]+/g);
  let i = 0;
  const peek = () => {
    while (i < tokens.length && !tokens[i].trim()) i++;
    return tokens[i];
  };
  const take = (expected) => {
    const token = peek();
    if (token === undefined || (expected && token !== expected)) {
      throw new Error(`plist: expected ${expected ?? "a value"}, found ${token ?? "the end"}`);
    }
    i++;
    return token;
  };
  const text = (tag) => {
    const content = tokens[i].startsWith("<") ? "" : tokens[i++];
    take(`</${tag}>`);
    return content
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&");
  };
  const value = () => {
    const tag = take();
    if (tag === "<true/>") return true;
    if (tag === "<false/>") return false;
    if (tag === "<string/>") return "";
    if (tag === "<string>" || tag === "<date>" || tag === "<data>") return text(tag.slice(1, -1));
    if (tag === "<integer>" || tag === "<real>") return Number(text(tag.slice(1, -1)));
    if (tag === "<array/>") return [];
    if (tag === "<dict/>") return {};
    if (tag === "<array>") {
      const list = [];
      while (peek() !== "</array>") list.push(value());
      take("</array>");
      return list;
    }
    if (tag === "<dict>") {
      const dict = {};
      while (peek() !== "</dict>") {
        take("<key>");
        const key = text("key");
        dict[key] = value();
      }
      take("</dict>");
      return dict;
    }
    throw new Error(`plist: unsupported ${tag}`);
  };
  if (!/^<plist\b/.test(take())) throw new Error("plist: no <plist>");
  const result = value();
  take("</plist>");
  return result;
}
