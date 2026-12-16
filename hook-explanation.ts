// SessionStart matchers use the Codex start source: https://learn.chatgpt.com/docs/hooks
const triggers = new Map([
  ["startup", "session အသစ် စချိန်"],
  ["resume", "session အဟောင်းကို ပြန်ဆက်ချိန်"],
  ["clear", "context ရှင်းပြီး ပြန်စချိန်"],
  ["compact", "စကားဝိုင်းကို အတိုချုံ့ပြီး ဆက်ချိန်"],
  ["fork", "လက်ရှိ session ကနေ session အသစ် ခွဲထွက်ချိန်"],
]);

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

function describeMatcher(matcher: unknown) {
  if (matcher === undefined || matcher === "" || matcher === "*") {
    return "SessionStart ဖြစ်တိုင်း ဒီအုပ်စုကို သုံးဖို့ သတ်မှတ်ထားပါတယ်။";
  }
  if (typeof matcher !== "string") return;
  const names = matcher.split("|");
  if (names.every(name => triggers.has(name))) {
    return "matcher " + matcher + "\n" + names.map(name => "• " + name + " — " + triggers.get(name)).join("\n");
  }
  return "matcher " + matcher + "\nSessionStart ရဲ့ start source က ဒီ pattern နဲ့ ကိုက်တဲ့အခါ ဒီအုပ်စုကို သုံးပါတယ်။";
}

export function explainSessionStart(source: string): string | undefined {
  let parsed: unknown;
  try { parsed = JSON.parse(source); }
  catch { return; }

  const hooks = record(record(parsed)?.hooks);
  const groups = hooks?.SessionStart;
  if (!Array.isArray(groups) || groups.length === 0) return;
  const sections = [
    "ဘာလုပ်ဖို့လဲ\nဒီ JSON က Codex ရဲ့ SessionStart အချိန်မှာ command ခေါ်ဖို့ သတ်မှတ်ထားတဲ့ hook configuration ပါ။",
  ];
  for (const [index, raw] of groups.entries()) {
    const group = record(raw);
    const timing = describeMatcher(group?.matcher);
    if (!timing || !Array.isArray(group?.hooks) || group.hooks.length === 0) return;
    const lines = ["ဘယ်အချိန်မှာလဲ" + (groups.length > 1 ? " · အုပ်စု " + (index + 1) : ""), timing];
    for (const rawHandler of group.hooks) {
      const handler = record(rawHandler);
      if (handler?.type !== "command" || typeof handler.command !== "string") return;
      lines.push("", "ဘာကို ခေါ်မလဲ", "command: " + handler.command);
      if (handler.async === true) lines.push("async: true — command ကို background မှာ run ဖို့ သတ်မှတ်ထားပါတယ်။");
      if (typeof handler.timeout === "number") {
        lines.push("timeout: " + handler.timeout + " — command အတွက် " + handler.timeout + " စက္ကန့် အချိန်ကန့်သတ်ထားပါတယ်။");
      }
      if (typeof handler.statusMessage === "string") {
        lines.push("statusMessage: " + handler.statusMessage + " — command run နေချိန် ပြမယ့်စာသားပါ။");
      }
    }
    sections.push(lines.join("\n"));
  }
  if (Object.keys(hooks ?? {}).some(event => event !== "SessionStart")) {
    sections.push("ဒီရှင်းလင်းချက်က SessionStart အပိုင်းကို အဓိက ဖော်ပြထားပါတယ်။");
  }
  sections.push("ဒီ JSON က ဘယ် command ကို ခေါ်မလဲဆိုတာ ပြပါတယ်။ Command ထဲမှာ ဘာတွေလုပ်သလဲ သိဖို့ ခေါ်ထားတဲ့ script ကို ဖတ်ရပါမယ်။");
  return sections.join("\n\n");
}
